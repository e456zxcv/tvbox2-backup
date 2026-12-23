'use strict';
/**
 * guoapp 模块兼容层
 *
 * 目标：让 guoapp（Flutter 版）那套 userdata\modules\<id>\{manifest.json,main.js}
 * 插件能在 TVBox 2 里直接跑，每个模块单独成一个大类。
 *
 * 难点只有一个：模块里的网络请求是「同步」的（get() 里直接 return host.fetchText(...).body），
 * Node 没有同步 HTTP，所以这里用系统自带的 curl.exe 同步拉取，再按模块需要的形状返回。
 * 其余 host.* 用 Node 的 zlib / crypto / linkedom 补齐。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

let parseHTML = null;
const __parseErr = [];
try { ({ parseHTML } = require('linkedom')); } catch (e) {
  __parseErr.push('linkedom: ' + ((e && e.code) || '') + ' ' + String((e && e.message) || e).split('\n')[0]);
  // 打包版只带 src，不带 node_modules：随包塞了一份在 src\vendor\node_modules 里
  // （Electron 的 Node 20 不认 ESM 的 css-select@7，所以用的是 linkedom 0.16 + css-select 5）
  try { ({ parseHTML } = require('../vendor/node_modules/linkedom')); } catch (e2) {
    __parseErr.push('vendor: ' + ((e2 && e2.code) || '') + ' ' + String((e2 && e2.message) || e2).split('\n')[0]);
    parseHTML = null;
  }
}
// 解析器起不来时把原因留一份在旁边，否则界面只会说「缺少解析器」，查不出是缺包还是包坏了
try { if (!parseHTML) fs.writeFileSync(path.join(__dirname, 'parse-err.txt'), __parseErr.join('\n'), 'utf8'); } catch (e) { /* ignore */ }

const CURL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
const META = '@@TVB2META@@';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_BODY = 32 * 1024 * 1024;

// 有些模块的站被墙，走不走代理由配置决定（data\config.json 的 modules.proxy）
let PROXY = '';

// 域名 → 是否必须走代理（true）还是必须直连（false）。第一次撞墙后记下来，后续请求直接走对的那条
const ROUTE = new Map();
function hostOf(u) {
  try { return new URL(u).host.toLowerCase(); } catch (e) { return ''; }
}

/* ---------------- 同步 HTTP（curl） ---------------- */

function curlRequest(opt) {
  const o = opt || {};
  const timeoutMs = Math.max(3000, Math.min(60000, Number(o.timeoutMs) || 15000));
  const args = [
    '-s', '-S', '--compressed',
    '--max-time', String(Math.ceil(timeoutMs / 1000)),
    '-w', '\n' + META + '%{http_code} %{url_effective}\n',
  ];
  if (o.follow !== false) args.push('-L', '--max-redirs', '6');
  // 每个域名记住上次走通的那条路（直连 / 代理），下次直接用对的那条，不再先撞一次墙
  const host = hostOf(String(o.url));
  let useProxy;
  if (o.proxy !== undefined) useProxy = o.proxy;
  else if (host && ROUTE.has(host)) useProxy = ROUTE.get(host) ? PROXY : '';
  else useProxy = '';                       // 模块默认直连，国内站占多数；撞墙了再翻到代理
  if (useProxy) args.push('-x', useProxy);
  const method = String(o.method || 'GET').toUpperCase();
  if (method !== 'GET') args.push('-X', method);
  const headers = o.headers || {};
  for (const k of Object.keys(headers)) {
    const v = headers[k];
    if (v == null || v === '') continue;
    args.push('-H', k + ': ' + String(v).replace(/[\r\n]+/g, ' '));
  }
  const limit = Math.min(Number(o.limit) || MAX_BODY, MAX_BODY);
  args.push('--max-filesize', String(limit));
  const body = o.body == null ? '' : String(o.body);
  if (method !== 'GET' || body !== '') args.push('--data-binary', '@-');
  args.push(String(o.url));

  let out;
  try {
    out = execFileSync(CURL, args, {
      input: body,
      maxBuffer: MAX_BODY,
      windowsHide: true,
      timeout: timeoutMs + 8000,
      encoding: 'utf8',
    });
  } catch (e) {
    if (e && e.status === 63) { const err = new Error('响应超出上限'); err.oversized = true; throw err; }
    const msg = (e && e.stderr ? String(e.stderr) : String((e && e.message) || e)).trim();
    // 连接被对方掐断（curl 56 / schannel missing close_notify / reset）十有八九是绕错了路：
    // 国内站被境外节点掐、境外站直连掐。第一次失败就换另一条路重试一次，并把这条活路记到域名上
    if (!o.__retry && /closed abruptly|Empty reply|Connection reset|Recv failure|SSL connect|timed out|Failed to connect|Could not resolve/i.test(msg)) {
      const flip = useProxy ? '' : PROXY;
      if (flip !== (useProxy || '')) {
        const r = curlRequest(Object.assign({}, o, { proxy: flip, __retry: 1 }));
        if (r) { if (host) ROUTE.set(host, !!flip); return r; }
      }
    }
    throw new Error(msg.replace(/\s+/g, ' ').slice(0, 160) || '网络请求失败');
  }

  const idx = out.lastIndexOf(META);
  let text = out;
  let meta = '';
  if (idx >= 0) {
    text = out.slice(0, idx);
    meta = out.slice(idx + META.length).trim();
  }
  if (text.endsWith('\n')) text = text.slice(0, -1);
  const m = meta.match(/^(\d{3})\s*(.*)$/);
  return {
    status: m ? parseInt(m[1], 10) : 0,
    url: m && m[2] ? m[2].trim() : String(o.url),
    body: text,
  };
}

/* ---------------- 字节工具 ---------------- */
const toBuf = (x) => {
  if (x == null) return Buffer.alloc(0);
  if (Buffer.isBuffer(x)) return x;
  if (typeof x === 'string') return Buffer.from(x, 'utf8');
  if (x instanceof Uint8Array) return Buffer.from(x);
  if (x instanceof ArrayBuffer) return Buffer.from(new Uint8Array(x));
  if (Array.isArray(x)) return Buffer.from(x);
  return Buffer.from(String(x), 'utf8');
};
const toU8 = (buf) => new Uint8Array(buf);

/* ---------------- 单个模块 ---------------- */
class ModuleBox {
  constructor(runtime, dir) {
    this.rt = runtime;
    this.dir = dir;
    this.id = path.basename(dir);
    this.manifest = {};
    this.exportsObj = null;
    this.cache = new Map();      // key -> {v, exp}
    this.states = null;
    this.logBuf = [];
  }

  ensureLoaded() {
    if (this.exportsObj) return this.exportsObj;
    const mf = path.join(this.dir, 'manifest.json');
    try { this.manifest = JSON.parse(fs.readFileSync(mf, 'utf8')) || {}; } catch (e) { this.manifest = {}; }
    const code = fs.readFileSync(path.join(this.dir, 'main.js'), 'utf8');
    const sandbox = this.makeSandbox();
    vm.createContext(sandbox);
    try {
      vm.runInContext(code, sandbox, { filename: this.dir + path.sep + 'main.js', timeout: 60000 });
    } catch (e) {
      throw new Error('模块加载失败：' + ((e && e.message) || e));
    }
    const ex = sandbox.module && sandbox.module.exports;
    if (!ex || typeof ex !== 'object') throw new Error('模块没有导出接口');
    this.exportsObj = ex;
    return ex;
  }

  stateFile() { return path.join(this.rt.stateDir, this.id + '.json'); }

  readStates() {
    if (this.states) return this.states;
    try { this.states = JSON.parse(fs.readFileSync(this.stateFile(), 'utf8')) || {}; } catch (e) { this.states = {}; }
    return this.states;
  }

  writeStates() {
    try {
      fs.mkdirSync(this.rt.stateDir, { recursive: true });
      fs.writeFileSync(this.stateFile(), JSON.stringify(this.states || {}), 'utf8');
    } catch (e) { /* 存不下就算了 */ }
  }

  makeSandbox() {
    const self = this;
    const baseUrl = this.manifest.baseUrl || '';

    const headerFor = (o) => {
      const h = {};
      h['User-Agent'] = o.userAgent || o.ua || DEFAULT_UA;
      if (o.referer) h.Referer = o.referer;
      if (o.cookie) h.Cookie = o.cookie;
      if (o.origin) h.Origin = o.origin;
      if (o.noCache) { h['Cache-Control'] = 'no-cache'; h.Pragma = 'no-cache'; }
      if (o.headers && typeof o.headers === 'object') {
        for (const k of Object.keys(o.headers)) if (o.headers[k] != null) h[k] = o.headers[k];
      }
      return h;
    };

    const doFetch = (o) => {
      const req = typeof o === 'string' ? { url: o } : (o || {});
      if (!req.url) throw new Error('请求地址为空');
      const r = curlRequest({
        url: req.url,
        method: req.method || 'GET',
        headers: headerFor(req),
        body: req.body,
        limit: req.limit,
        timeoutMs: req.timeoutMs,
        follow: req.followRedirects !== false,
      });
      return { status: r.status, body: r.body, url: r.url, headers: {} };
    };

    const asUrl = (raw) => {
      let u;
      try { u = new URL(String(raw), baseUrl || undefined); } catch (e) { return null; }
      const o = {
        href: u.href, protocol: u.protocol, scheme: u.protocol.replace(':', ''),
        hostname: u.hostname, host: u.host, port: u.port,
        pathname: u.pathname, path: u.pathname,
        search: u.search, query: u.search.replace(/^\?/, ''),
        hash: u.hash, origin: u.origin,
      };
      return o;
    };

    const host = {
      source: this.id,
      dramaId: (id) => self.id + ':' + String(id == null ? '' : id),
      chapterId: (a, b) => String(a == null ? '' : a) + ':' + String(b == null ? '' : b),

      fetchText: (o) => {
        const r = doFetch(o);
        return { status: r.status, body: r.body, url: r.url, headers: {} };
      },
      fetch: (o) => doFetch(o),
      fetchPlaylist: (o) => {
        const r = doFetch(o);
        const body = String(r.body || '').replace(/^\uFEFF/, '');
        if (!/#EXTM3U/i.test(body)) throw new Error('不是有效的 m3u8 清单（HTTP ' + r.status + '）');
        return { status: r.status, url: r.url, playlist: body, body };
      },

      parseHtml: (html) => {
        if (!parseHTML) throw new Error('缺少 HTML 解析器（linkedom 未安装）');
        try { return parseHTML(String(html || '')).document; } catch (e) { throw new Error('HTML 解析失败：' + e.message); }
      },
      parseUrl: (u) => asUrl(u),
      resolveUrl: (base, ref) => {
        try { return new URL(String(ref), String(base || baseUrl)).href; } catch (e) { return String(ref); }
      },

      prepareWebMedia: (media, name) => {
        const m = media || {};
        return { url: m.url, referer: m.referer || '', headers: m.headers || null, name: name || self.name() };
      },
      finishMedia: (media) => media || null,

      log: (...args) => {
        const s = args.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
        self.logBuf.push(s);
        if (self.logBuf.length > 200) self.logBuf.shift();
        if (self.rt.debug) console.log('[mod:' + self.id + '] ' + s);
      },
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.max(0, Math.min(8000, Number(ms) || 0)))),

      cacheGet: (key) => {
        const hit = self.cache.get(String(key));
        if (!hit) return null;
        if (hit.exp && hit.exp < Date.now()) { self.cache.delete(String(key)); return null; }
        return hit.v;
      },
      cacheSet: (key, value, ttlMs) => {
        const k = String(key);
        if (value == null) { self.cache.delete(k); return; }
        const ttl = Number(ttlMs) || 0;
        self.cache.set(k, { v: value, exp: ttl > 0 ? Date.now() + ttl : 0 });
        if (self.cache.size > 400) self.cache.delete(self.cache.keys().next().value);
      },

      loadState: (key) => {
        const s = self.readStates();
        return Object.prototype.hasOwnProperty.call(s, key) ? s[key] : null;
      },
      saveState: (key, value) => {
        const s = self.readStates();
        if (value == null || value === '') delete s[key]; else s[key] = value;
        self.writeStates();
      },

      reportProgress: () => {},
      reserve: () => '',
      // 模块用它在改共享状态时加锁，我们是单线程跑一个模块，直接执行即可
      exclusive: (fn) => (typeof fn === 'function' ? fn() : fn),
      // 让超过 15 位的整数别在 JSON.parse 时被截断（部分站点的 id 是长整型）
      preserveIntegers: (text) => String(text).replace(/([:,\[]\s*)(-?\d{16,})(?=\s*[,\]}])/g, '$1"$2"'),
      maxPages: () => 50,
      retries: () => 2,
      isKnown: () => false,
      catalogContext: () => ({}),
      preferredSite: () => baseUrl,

      md5: (x) => toU8(crypto.createHash('md5').update(toBuf(x)).digest()),
      sha1: (x) => toU8(crypto.createHash('sha1').update(toBuf(x)).digest()),
      sha256: (x) => toU8(crypto.createHash('sha256').update(toBuf(x)).digest()),
      sha512: (x) => toU8(crypto.createHash('sha512').update(toBuf(x)).digest()),
      hexEncode: (x) => toBuf(x).toString('hex'),
      hexDecode: (x) => new Uint8Array(Buffer.from(String(x || ''), 'hex')),
      randomBytes: (n) => new Uint8Array(crypto.randomBytes(Math.max(0, Math.min(256, Number(n) || 16)))),
      utf8Encode: (s) => new Uint8Array(Buffer.from(String(s == null ? '' : s), 'utf8')),
      utf8Decode: (b) => toBuf(b).toString('utf8'),
      base64Encode: (b) => toBuf(b).toString('base64'),
      base64Decode: (s) => new Uint8Array(Buffer.from(String(s || ''), 'base64')),
      gzip: (b) => new Uint8Array(zlib.gzipSync(toBuf(b))),
      gunzip: (b) => new Uint8Array(zlib.gunzipSync(toBuf(b))),
      aesCbcEncrypt: (key, iv, data) => {
        const k = toBuf(key);
        // 模块里有 16/24/32 字节三种密钥，按长度挑算法，硬写 256 会报 Invalid key length
        const alg = k.length === 16 ? 'aes-128-cbc' : (k.length === 24 ? 'aes-192-cbc' : 'aes-256-cbc');
        const c = crypto.createCipheriv(alg, k, toBuf(iv));
        return new Uint8Array(Buffer.concat([c.update(toBuf(data)), c.final()]));
      },
      aesCbcDecrypt: (key, iv, data) => {
        const k = toBuf(key);
        const alg = k.length === 16 ? 'aes-128-cbc' : (k.length === 24 ? 'aes-192-cbc' : 'aes-256-cbc');
        const d = crypto.createDecipheriv(alg, k, toBuf(iv));
        // Node 默认会自己剥掉 PKCS7 填充，而模块（笔盒、青空这类）解完还要自己校验末尾填充字节；
        // 不关掉自动去填充，模块看到的最后一字节是明文 '}'，判成非法填充 → 报「数据解码失败」
        d.setAutoPadding(false);
        return new Uint8Array(Buffer.concat([d.update(toBuf(data)), d.final()]));
      },
    };

    const client = {
      site: baseUrl,
      deviceId: 'tvb2-' + crypto.createHash('md5').update(this.id).digest('hex').slice(0, 12),
      sessionId: crypto.randomBytes(8).toString('hex'),
    };

    const sandbox = {
      host,
      client,
      module: { exports: {} },
      exports: {},
      console: {
        log: host.log, info: host.log, warn: host.log, error: host.log, debug: host.log,
      },
      TextDecoder, TextEncoder, URL, URLSearchParams,
      atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
      btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
      Uint8Array, ArrayBuffer, Promise, Math, Date, JSON, RegExp, Object, Array, String, Number, Boolean,
      parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent, encodeURI, decodeURI,
      setTimeout, clearTimeout,
    };
    sandbox.globalThis = sandbox;
    sandbox.self = sandbox;
    return sandbox;
  }

  name() { return this.manifest.name || this.id; }

  call(name, ...args) {
    const ex = this.ensureLoaded();
    const fn = ex[name];
    if (typeof fn !== 'function') throw new Error('模块缺少 ' + name + ' 方法');
    return fn.apply(ex, args);
  }

  async invoke(name, ...args) {
    const r = this.call(name, ...args);
    return (r && typeof r.then === 'function') ? await r : r;
  }
}

/* ---------------- 运行时 ---------------- */
class ModuleRuntime {
  constructor(opt) {
    this.dir = opt.modulesDir;
    this.stateDir = opt.stateDir;
    this.debug = !!opt.debug;
    if (opt && opt.proxy) PROXY = String(opt.proxy).trim();
    this.boxes = new Map();
    this.chapters = new Map();   // chapterId -> {moduleId, dramaId, chapter}
    this.listCache = null;
  }

  /** 扫描目录，返回可用模块的基本信息 */
  list(force) {
    if (this.listCache && !force) return this.listCache;
    const out = [];
    let names = [];
    try { names = fs.readdirSync(this.dir, { withFileTypes: true }); } catch (e) { names = []; }
    for (const d of names) {
      if (!d.isDirectory()) continue;
      const mf = path.join(this.dir, d.name, 'manifest.json');
      const mj = path.join(this.dir, d.name, 'main.js');
      if (!fs.existsSync(mf) || !fs.existsSync(mj)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
        out.push({
          id: m.id || d.name,
          name: m.name || d.name,
          version: m.version || '',
          description: m.description || '',
          adult: m.adult === true,
        });
      } catch (e) { /* 坏模块跳过 */ }
    }
    out.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    this.listCache = out;
    return out;
  }

  box(id) {
    if (this.boxes.has(id)) return this.boxes.get(id);
    const dir = path.join(this.dir, id);
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) throw new Error('模块不存在：' + id);
    const b = new ModuleBox(this, dir);
    this.boxes.set(id, b);
    return b;
  }

  /** 分类 → TVBox2 的 classes 形状 */
  async cates(id) {
    const b = this.box(id);
    const raw = await b.invoke('categories');
    const list = Array.isArray(raw) ? raw : [];
    return list
      .filter((c) => c && (c.id != null) && c.name)
      .map((c) => ({ id: String(c.id), name: String(c.name).trim(), pid: '0' }));
  }

  toItem(d) {
    if (!d) return null;
    const name = d.title || d.name || '';
    if (!name) return null;
    const id = String(d.sourceId != null ? d.sourceId : (d.id || ''));
    const pic = d.cover || d.coverUrl || d.pic || '';
    return {
      id,
      name: String(name).trim(),
      pic: String(pic || '').trim(),
      remarks: String(d.remark || d.remarks || '').trim(),
      typeName: String(d.categoryName || d.channelName || d.typeName || '').trim(),
      klass: '',
      year: String(d.year || '').trim(),
      area: String(d.area || '').trim(),
      score: '',
      actor: String(d.cast || d.actors || d.actor || '').trim(),
    };
  }

  /** 列表 / 搜索 */
  async page(id, opts) {
    const o = opts || {};
    const b = this.box(id);
    const page = Math.max(1, parseInt(o.page, 10) || 1);
    let r;
    if (o.wd) r = await b.invoke('search', page, String(o.wd));
    else r = await b.invoke('catalogPage', page, String(o.typeId || ''));
    const items = ((r && r.items) || []).map((x) => this.toItem(x)).filter(Boolean);
    const hasMore = !!(r && r.hasMore);
    return {
      ok: true,
      items,
      page,
      pagecount: hasMore ? page + 1 : page,
      total: items.length,
    };
  }

  /** 详情：返回给渲染层的 item（含 sources），章节缓存在内存里等播放时解析 */
  async detail(id, sourceId) {
    const b = this.box(id);
    const r = await b.invoke('detail', String(sourceId));
    if (!r || !r.drama) throw new Error('模块没有返回详情');
    const drama = r.drama;
    const chapters = Array.isArray(r.chapters) ? r.chapters : [];
    const dramaId = drama.id || (b.id + ':' + sourceId);
    const episodes = chapters.map((ch, i) => {
      const cid = String(ch.id || (dramaId + ':' + i));
      this.chapters.set(cid, { moduleId: id, dramaId, chapter: ch });
      if (this.chapters.size > 4000) this.chapters.delete(this.chapters.keys().next().value);
      return { name: String(ch.title || ('第 ' + (i + 1) + ' 集')), url: 'tvb2mod://' + encodeURIComponent(cid) };
    });
    const item = this.toItem(drama) || { id: String(sourceId), name: '' };
    item.id = String(drama.sourceId != null ? drama.sourceId : sourceId);
    item.content = String(drama.intro || drama.desc || '').trim();
    item.sources = episodes.length ? [{ flag: b.name(), episodes }] : [];
    return item;
  }

  /** 详情原始数据（供工作线程直接回传，item 的组装放在主进程做） */
  async detailRaw(id, sourceId) {
    const b = this.box(id);
    const r = await b.invoke('detail', String(sourceId));
    if (!r || !r.drama) throw new Error('模块没有返回详情');
    return { drama: r.drama, chapters: Array.isArray(r.chapters) ? r.chapters : [] };
  }

  /** 直接解析某一集（主进程已缓存 chapter 的情况走这条） */
  async resolveMedia(id, dramaId, chapter) {
    const b = this.box(id);
    const media = await b.invoke('resolveMedia', { dramaId, chapter });
    if (!media || !media.url) throw new Error('模块没有给出播放地址');
    return { url: String(media.url), referer: String(media.referer || '') };
  }

  /** 取流：把 tvb2mod 的章节换成真正能播的地址 */
  async resolve(chapterId) {
    const cid = String(chapterId || '');
    const hit = this.chapters.get(cid);
    if (!hit) throw new Error('章节信息已失效，请重新进入详情页');
    return this.resolveMedia(hit.moduleId, hit.dramaId, hit.chapter);
  }
}

module.exports = { ModuleRuntime };