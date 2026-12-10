const { app, BrowserWindow, ipcMain, Menu, session, net } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL, resolve: resolveUrl } = require('url');
const { execFile, execFileSync } = require('child_process');
// 模块运行时和代理测试都用系统自带的 curl
const CURL_EXE = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');

// ---------- 便携化：数据目录放在 exe 同级 data 下 ----------
const exeDir = path.dirname(app.getPath('exe'));
const DATA_DIR = path.join(exeDir, 'data');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) { /* ignore */ }
try { app.setPath('userData', DATA_DIR); } catch (e) { /* ignore */ }
try { app.setPath('sessionData', DATA_DIR); } catch (e) { /* ignore */ }

const CFG_PATH = path.join(DATA_DIR, 'config.json');

// ---------- guoapp 模块兼容层 ----------
// 模块放在 data\modules\<id>\{manifest.json,main.js}，每个模块在界面上单独成一个大类。
// 首次启动时如果这个目录还是空的，就试着从本机已下载的 guoapp 里拷一份过来。
const MOD_DIR = path.join(DATA_DIR, 'modules');
const MOD_STATE_DIR = path.join(DATA_DIR, 'modstate');
const { Worker } = require('worker_threads');

function copyDirAll(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const d of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, d.name);
    const t = path.join(dst, d.name);
    if (d.isDirectory()) copyDirAll(s, t);
    else if (d.isFile()) fs.copyFileSync(s, t);
  }
}

function bootstrapModules() {
  try {
    if (fs.existsSync(MOD_DIR) && fs.readdirSync(MOD_DIR).length > 0) return;
    let srcCfg = '';
    try { srcCfg = (JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')).modules || {}).src || ''; } catch (e) { /* 没配置 */ }
    const cands = [
      srcCfg,
      'C:\\Users\\Administrator\\Desktop\\guoapp-2.0.6+118-windows-x64\\userdata\\modules',
      path.join(exeDir, 'modules'),
    ].filter(Boolean);
    for (const c of cands) {
      if (!fs.existsSync(c)) continue;
      fs.mkdirSync(MOD_DIR, { recursive: true });
      let n = 0;
      for (const d of fs.readdirSync(c, { withFileTypes: true })) {
        if (!d.isDirectory()) continue;
        if (!fs.existsSync(path.join(c, d.name, 'manifest.json'))) continue;
        copyDirAll(path.join(c, d.name), path.join(MOD_DIR, d.name));
        n += 1;
      }
      if (n) { console.log('已从 ' + c + ' 导入 ' + n + ' 个模块'); return; }
    }
  } catch (e) { console.log('模块导入失败：' + e.message); }
}

// 只读 manifest 不执行代码，配置阶段用它列模块
function scanModules() {
  let dirs = [];
  try { dirs = fs.readdirSync(MOD_DIR, { withFileTypes: true }); } catch (e) { return []; }
  const out = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const mf = path.join(MOD_DIR, d.name, 'manifest.json');
    if (!fs.existsSync(mf) || !fs.existsSync(path.join(MOD_DIR, d.name, 'main.js'))) continue;
    try {
      const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
      out.push({ id: m.id || d.name, name: m.name || d.name, adult: m.adult === true, description: m.description || '' });
    } catch (e) { /* 坏模块跳过 */ }
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  return out;
}

/**
 * 模块工作线程池
 * 模块里的请求是同步阻塞的（curl），必须放在独立线程里，否则整个界面会卡死。
 */
class ModulePool {
  constructor(size) {
    this.size = Math.max(1, size | 0);
    this.workers = [];
    this.pending = new Map();
    this.seq = 0;
    this.rr = 0;
    this.stopped = false;
    for (let i = 0; i < this.size; i++) this.spawn(i);
  }
  spawn(idx) {
    let w;
    const pc = readProxyCfg();
    const proxy = pc.on ? pc.proxy : '';
    if (!global.__modProxyLogged) { console.log('[mod] 线程代理 = ' + (proxy || '直连')); global.__modProxyLogged = true; }
    try {
      w = new Worker(path.join(__dirname, 'modules', 'worker.js'), {
        workerData: { modulesDir: MOD_DIR, stateDir: MOD_STATE_DIR, proxy },
      });
    } catch (e) { return; }
    w.on('message', (m) => {
      const p = this.pending.get(m && m.rid);
      if (!p) return;
      this.pending.delete(m.rid);
      clearTimeout(p.timer);
      if (m.ok) p.resolve(m.data); else p.reject(new Error(m.error || '模块出错'));
    });
    w.on('error', () => { /* 线程内异常由 exit 处理 */ });
    w.on('exit', () => {
      this.workers[idx] = null;
      if (!this.stopped) setTimeout(() => this.spawn(idx), 500);
    });
    this.workers[idx] = w;
  }
  request(op, args, timeoutMs) {
    const live = this.workers.filter(Boolean);
    if (!live.length) return Promise.reject(new Error('模块线程还没起来'));
    const w = live[this.rr++ % live.length];
    const rid = ++this.seq;
    // 分类/列表给 45 秒，取流给 60 秒；个别模块会一路重试到两分钟，不能让它拖死队列
    const limit = Math.max(5000, timeoutMs || (op === 'resolve' ? 60000 : 45000));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new Error('模块处理超时'));
      }, limit);
      this.pending.set(rid, { resolve, reject, timer });
      try { w.postMessage({ rid, op, args }); } catch (e) {
        clearTimeout(timer);
        this.pending.delete(rid);
        reject(e);
      }
    });
  }
  stop() {
    this.stopped = true;
    for (const w of this.workers) { try { if (w) w.terminate(); } catch (e) { /* ignore */ } }
  }
  // 改了代理设置得让线程按新参数重开（proxy 是启动时读进 worker 的）
  recycle() {
    for (const w of this.workers) {
      if (!w) continue;
      try { w.removeAllListeners('exit'); w.removeAllListeners('message'); w.terminate(); } catch (e) { /* ignore */ }
    }
    this.workers = [];
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('代理设置已变更，请求重来')); }
    this.pending.clear();
    for (let i = 0; i < this.size; i++) this.spawn(i);
  }
}

// 模块代理配置：config.json 里的 modules { on, proxy }
function readProxyCfg() {
  let on = false;
  let proxy = process.env.TVB2_MOD_PROXY || '';
  try {
    const mc = (JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')).modules || {});
    if (typeof mc.proxy === 'string' && mc.proxy.trim()) proxy = mc.proxy.trim();
    if (mc.on === undefined) on = !!proxy; else on = mc.on !== false;
  } catch (e) { on = !!proxy; }
  return { on, proxy };
}

function writeProxyCfg(on, proxy) {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')); } catch (e) { cfg = {}; }
  cfg.modules = Object.assign({}, cfg.modules, { on: !!on, proxy: String(proxy || '').trim() });
  fs.mkdirSync(path.dirname(CFG_PATH), { recursive: true });
  fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg.modules;
}

const MOD_POOL = new ModulePool(3);
const MOD_CHAPTERS = new Map();   // chapterId -> { moduleId, dramaId, chapter }

// 模块详情原始数据 → 渲染层用的 item（分集先挂占位地址，播放前再解析）
function modItem(raw, mid, sourceId) {
  const drama = (raw && raw.drama) || {};
  const mf = scanModules().find((x) => x.id === mid);
  const name = String(drama.title || drama.name || '');
  const item = {
    id: String(drama.sourceId != null ? drama.sourceId : sourceId),
    name,
    pic: String(drama.cover || drama.coverUrl || ''),
    remarks: String(drama.remark || ''),
    typeName: String(drama.categoryName || drama.channelName || ''),
    year: String(drama.year || ''),
    area: String(drama.area || ''),
    score: '',
    actor: String(drama.cast || drama.actors || ''),
    content: String(drama.intro || drama.desc || ''),
    sources: [],
  };
  const dramaId = drama.id || (mid + ':' + sourceId);
  const chapters = (raw && raw.chapters) || [];
  const episodes = [];
  chapters.forEach((ch, i) => {
    const cid = String(ch.id || (dramaId + ':' + i));
    MOD_CHAPTERS.set(cid, { moduleId: mid, dramaId, chapter: ch });
    episodes.push({ name: String(ch.title || ('第 ' + (i + 1) + ' 集')), url: 'tvb2mod://' + encodeURIComponent(cid) });
  });
  while (MOD_CHAPTERS.size > 4000) MOD_CHAPTERS.delete(MOD_CHAPTERS.keys().next().value);
  if (episodes.length) item.sources = [{ flag: (mf && mf.name) || mid, episodes }];
  return item;
}

// 把模块包装成站点：forceBucket = 模块名，天然是独立大类，不跟「私享」「暗格」混
function installModuleSites(cfg) {
  if (!cfg || !Array.isArray(cfg.sites)) return cfg;
  cfg.sites = cfg.sites.filter((s) => s && s.kind !== 'module');
  for (const m of scanModules()) {
    cfg.sites.push({
      key: 'mod:' + m.id,
      name: m.name,
      api: 'mod:' + m.id,
      kind: 'module',
      moduleId: m.id,
      enabled: true,
      searchable: true,
      forceBucket: m.name,
      adult: m.adult === true,
      moduleDesc: m.description || '',
    });
  }
  return cfg;
}

// 仓库里不带任何片源。本机若需要预置站点，把列表放在同目录的 sites.local.json
// （该文件已写进 .gitignore，不会被推送），没有这个文件就是纯空壳、启动后自己添加。
const DEFAULT_SITES = (function () {
  try {
    const arr = JSON.parse(fs.readFileSync(path.join(__dirname, 'sites.local.json'), 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
})();

const DEFAULT_CFG = {
  version: 3,
  sites: DEFAULT_SITES,
  ui: { hideExplain: true, pageSizeHint: 20, adultMode: true },
};

function loadCfg() {
  try {
    const raw = fs.readFileSync(CFG_PATH, 'utf8');
    const cfg = JSON.parse(raw);
    if (!Array.isArray(cfg.sites) || !cfg.sites.length) cfg.sites = DEFAULT_SITES.slice();
    // 老配置自动补齐新内置站点（已存在的 key 不动，保留用户的启用/停用选择）
    var have = {};
    cfg.sites.forEach(function (s) { if (s && s.key) have[s.key] = 1; });
    DEFAULT_SITES.forEach(function (d) {
      if (!have[d.key]) cfg.sites.push(JSON.parse(JSON.stringify(d)));
    });
    // 扩展字段兜底：forceBucket / forceSub / dropTypes 决定「私享」「暗格」这些大项成不成型，
    // 老配置或某次保存把它们弄丢时，按 sites.local.json 补回来（已有值不覆盖）。
    var byKey = {};
    DEFAULT_SITES.forEach(function (d) { byKey[d.key] = d; });
    cfg.sites.forEach(function (s) {
      var d = s && s.key ? byKey[s.key] : null;
      if (!d) return;
      ['forceBucket', 'forceSub', 'dropTypes', 'forceSubName'].forEach(function (f) {
        if (d[f] !== undefined && s[f] === undefined) s[f] = d[f];
      });
    });
    cfg.ui = Object.assign({}, DEFAULT_CFG.ui, cfg.ui || {});
    // v1 -> v2：实测这些站的接口无视 wd 参数（直接吐最新列表）或明说不支持搜索，
    // 统一改成不可搜，避免搜索结果里混进无关条目
    if (!cfg.version || cfg.version < 2) {
      cfg.sites.forEach(function (s) { if (s && NO_SEARCH[s.key]) s.searchable = false; });
      cfg.version = 2;
      try {
        // 只改 searchable 与 version，写回前重新读一遍文件，避免把别的字段写旧
        var fresh = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
        (fresh.sites || []).forEach(function (s) { if (s && NO_SEARCH[s.key]) s.searchable = false; });
        fresh.version = 2;
        fs.writeFileSync(CFG_PATH, JSON.stringify(fresh, null, 2), 'utf8');
      } catch (e) { /* 写不进去也不影响本次使用 */ }
    }
    if (!cfg.version || cfg.version < 3) {
      cfg.version = 3;
      try {
        var fresh2 = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
        fresh2.version = 3;
        fs.writeFileSync(CFG_PATH, JSON.stringify(fresh2, null, 2), 'utf8');
      } catch (e) { /* ignore */ }
    }
    return installModuleSites(Object.assign({}, DEFAULT_CFG, cfg));
  } catch (e) {
    return installModuleSites(JSON.parse(JSON.stringify(DEFAULT_CFG)));
  }
}

function saveCfg(cfg) {
  // 模块站点是每次启动按目录现算出来的，不写进配置文件，免得目录变了留下幽灵站点
  const out = Object.assign({}, cfg);
  if (Array.isArray(out.sites)) out.sites = out.sites.filter((s) => s && s.kind !== 'module');
  fs.mkdirSync(path.dirname(CFG_PATH), { recursive: true });
  fs.writeFileSync(CFG_PATH, JSON.stringify(out, null, 2), 'utf8');
  return true;
}

// ---------- HTTP ----------
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function httpGet(rawUrl, timeout = 12000) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(rawUrl); } catch (e) { return reject(new Error('URL 无效')); }
    const mod = u.protocol === 'https:' ? https : http;
    const opts = {
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Encoding': 'gzip, deflate',
        'Referer': u.origin + '/',
      },
      timeout,
      rejectUnauthorized: false,
    };
    const req = mod.request(opts, (res) => {
      let stream = res;
      const enc = (res.headers['content-encoding'] || '').toLowerCase();
      if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('error', reject);
      stream.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    req.end();
  });
}

function toJson(res) {
  const text = (res.body || '').trim();
  if (!text) return { ok: false, error: '空响应', preview: '' };
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch (e) {
    return { ok: false, error: '接口未返回 JSON', preview: text.slice(0, 120) };
  }
}

function normClass(item) {
  return {
    id: String(item.type_id ?? item.id ?? item.tid ?? ''),
    name: String(item.type_name ?? item.name ?? item.title ?? '').trim(),
    pid: String(item.type_pid ?? '0'),
  };
}

function normItem(item) {
  return {
    id: String(item.vod_id ?? item.id ?? ''),
    name: String(item.vod_name ?? item.name ?? '').trim(),
    pic: String(item.vod_pic ?? item.pic ?? '').trim(),
    remarks: String(item.vod_remarks ?? item.note ?? '').trim(),
    typeName: String(item.type_name ?? '').trim(),
    klass: String(item.vod_class ?? '').trim(),
    year: String(item.vod_year ?? '').trim(),
    area: String(item.vod_area ?? '').trim(),
    score: String(item.vod_score ?? '').trim(),
    actor: String(item.vod_actor ?? '').trim(),
  };
}

// ---------- 详情解析 + 缓存（列表用 ac=detail 拿海报和剧集，进详情秒开） ----------
const DETAIL_CACHE = new Map();
function cacheSet(key, val) {
  DETAIL_CACHE.set(key, val);
  if (DETAIL_CACHE.size > 800) DETAIL_CACHE.delete(DETAIL_CACHE.keys().next().value);
}

function parseDetail(raw, id) {
  if (!raw) return null;
  const fromArr = String(raw.vod_play_from || '').split('$$$').map((s) => s.trim());
  const urlArr = String(raw.vod_play_url || '').split('$$$');
  const sources = [];
  for (let i = 0; i < urlArr.length; i++) {
    const flag = fromArr[i] || ('源' + (i + 1));
    const eps = String(urlArr[i] || '').split('#').map((s) => {
      const seg = s.split('$');
      return { name: (seg[0] || '').trim(), url: (seg.slice(1).join('$') || '').trim() };
    }).filter((x) => x.url);
    if (eps.length) sources.push({ flag, episodes: eps });
  }
  return {
    id: String(raw.vod_id ?? id ?? ''),
    name: String(raw.vod_name || '').trim(),
    pic: String(raw.vod_pic || '').trim(),
    remarks: String(raw.vod_remarks || '').trim(),
    typeName: String(raw.type_name || '').trim(),
    klass: String(raw.vod_class || '').trim(),
    year: String(raw.vod_year || '').trim(),
    area: String(raw.vod_area || '').trim(),
    pubdate: String(raw.vod_pubdate || '').trim(),
    time: String(raw.vod_time || '').trim(),
    lang: String(raw.vod_lang || '').trim(),
    score: String(raw.vod_score || '').trim(),
    actor: String(raw.vod_actor || '').trim(),
    director: String(raw.vod_director || '').trim(),
    content: String(raw.vod_content || raw.vod_blurb || '').replace(/<[^>]+>/g, '').trim(),
    sources,
  };
}

function pageItem(api, raw) {
  const d = parseDetail(raw, raw.vod_id);
  if (!d) return null;
  cacheSet(api + '|' + d.id, d);
  return {
    id: d.id, name: d.name, pic: d.pic, remarks: d.remarks,
    typeName: d.typeName, klass: d.klass, year: d.year, area: d.area, pubdate: d.pubdate, time: d.time,
    score: d.score, actor: d.actor,
  };
}

async function cmd(api, params, timeout) {
  const qs = new URLSearchParams(params).toString();
  const sep = api.includes('?') ? '&' : '?';
  return httpGet(api + sep + qs, timeout);
}

// 有的源站单页要十几秒（数据库慢、分类大），12 秒一超时就当「没内容」，看着像坏站。
// 所以列表/分类/详情统一给 20 秒，超时或连接错误再补一次。
const SLOW_TIMEOUT = 20000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cmdRetry(api, params, timeout = SLOW_TIMEOUT, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await cmd(api, params, timeout); }
    catch (e) { last = e; if (i + 1 < tries) await sleep(700); }
  }
  throw last;
}

// ---------- 线路测速 ----------
// 很多片源 CDN 会拒绝 Node 的 TLS 指纹，所以测速走 Electron 的 Chromium 网络栈
// 用独立 session + 禁缓存，否则会命中播放器已经下过的缓存，测出来虚高
let speedSession = null;
function getSpeedSession() {
  // 与播放器共用默认 session：同一套 DNS/连接，测速结果才和实际播放一致
  if (!speedSession) speedSession = session.defaultSession;
  return speedSession;
}

function netRequest(rawUrl, timeout, maxBytes) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const t0 = Date.now();
    const finish = (fn, arg) => { if (settled) return; settled = true; clearTimeout(timer); fn(arg); };
    let req;
    try {
      req = net.request({ url: rawUrl, method: 'GET', redirect: 'follow', session: getSpeedSession(), useSessionCookies: false });
    } catch (e) { return reject(e); }
    const timer = setTimeout(() => {
      try { req.abort(); } catch (e) {}
      finish(reject, new Error('请求超时'));
    }, timeout);
    req.setHeader('User-Agent', UA);
    req.setHeader('Accept', '*/*');
    req.setHeader('Cache-Control', 'no-cache');
    req.setHeader('Pragma', 'no-cache');
    req.setHeader('Referer', (() => { try { return new URL(rawUrl).origin + '/'; } catch (e) { return ''; } })());
    let got = 0;
    const chunks = [];
    req.on('response', (res) => {
      if (res.statusCode >= 400) {
        try { req.abort(); } catch (e) {}
        return finish(reject, new Error('HTTP ' + res.statusCode));
      }
      res.on('data', (c) => {
        got += c.length;
        chunks.push(c);
        if (maxBytes && got >= maxBytes) {
          try { req.abort(); } catch (e) {}
          finish(resolve, { body: Buffer.concat(chunks).toString('utf8'), bytes: got, ms: Date.now() - t0, status: res.statusCode });
        }
      });
      res.on('end', () => finish(resolve, { body: Buffer.concat(chunks).toString('utf8'), bytes: got, ms: Date.now() - t0, status: res.statusCode }));
      res.on('error', (e) => finish(reject, e));
    });
    req.on('error', (e) => finish(reject, e));
    req.end();
  });
}

async function speedOne(url) {
  const t0 = Date.now();
  // 有些站给的不是视频直链，而是它自己的网页播放页（樱花、西瓜、虎牙这类），
  // 拿它当 m3u8 去拉，拉回来是一堆 HTML，只会报“连不上”。这里先按后缀分出来。
  if (!/\.(m3u8|mp4|flv|webm|mkv)(\?|$)/i.test(url)) {
    return { ok: false, reason: 'web', error: '网页地址，不是视频直链', ms: Date.now() - t0 };
  }
  try {
    const mf = await netRequest(url, 9000, 256 * 1024);
    if (/\.m3u8/i.test(url) && !/#EXTM3U/i.test(mf.body || '')) {
      return { ok: false, reason: 'notm3u8', error: '返回的不是 m3u8 清单', ms: Date.now() - t0 };
    }
    const segs = (mf.body || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
    if (!segs.length) return { ok: false, error: '无分片（可能是嵌套 m3u8）', ms: Date.now() - t0 };
    const abs = (s) => {
      if (/^\/\//.test(s)) return 'https:' + s;
      if (!/^http/.test(s)) return resolveUrl(url, s);
      return s;
    };
    // 主列表（只有一个指向子列表的地址）就往下钻一层
    if (segs.length === 1 && /\.m3u8/i.test(segs[0])) {
      const sub = abs(segs[0]);
      if (sub !== url) return speedOne(sub);
    }
    // 第一片常被 TCP 预热高估，多抓几片，用后续分片算真实速率
    const samples = [];
    let bytes = 0;
    for (const s of segs.slice(0, 5)) {
      const r = await netRequest(abs(s), 9000, 2 * 1024 * 1024);
      samples.push({ b: r.bytes, ms: r.ms });
      bytes += r.bytes;
      if (bytes >= 3 * 1024 * 1024 || Date.now() - t0 > 6000) break;
    }
    const use = samples.length > 1 ? samples.slice(1) : samples;
    const sb = use.reduce((a, x) => a + x.b, 0);
    const sm = use.reduce((a, x) => a + x.ms, 0);
    const secs = Math.max(sm / 1000, 0.3);
    const mbps = (sb / 1048576) / secs;
    // 拿到数据就算可用，速度照实报；几乎拉不到数据的判为连不上
    if (sb < 50 * 1024) {
      return { ok: false, error: '分片拉不到', bytes: sb, segs: samples.length, ms: Date.now() - t0, dbg: { n: segs.length, head: (segs[0] || '').slice(0, 80) } };
    }
    return { ok: true, bps: Number(mbps.toFixed(2)), bytes: sb, segs: samples.length, ms: Date.now() - t0 };
  } catch (e) {
    const msg = String((e && e.message) || e);
    let reason = 'net';
    if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND/i.test(msg)) reason = 'dns';
    else if (/ERR_CONNECTION_RESET|ECONNRESET/i.test(msg)) reason = 'reset';
    else if (/ERR_CONNECTION_REFUSED|ECONNREFUSED/i.test(msg)) reason = 'refused';
    else if (/超时|TIMED_OUT/i.test(msg)) reason = 'timeout';
    else if (/HTTP 4\d\d/.test(msg)) reason = 'http4xx';
    return { ok: false, reason, error: msg.slice(0, 70), ms: Date.now() - t0 };
  }
}

// ---------- IPC ----------
ipcMain.handle('speed:test', async (_e, { entries }) => {
  const list = (Array.isArray(entries) ? entries : []).slice(0, 12).filter((x) => x && x.url);
  const res = await Promise.all(list.map(async (x) => {
    const r = await speedOne(x.url);
    return Object.assign({ key: x.key }, r);
  }));
  return res;
});

ipcMain.handle('cfg:load', async () => loadCfg());
ipcMain.handle('cfg:save', async (_e, cfg) => saveCfg(cfg));

// 成人模式密码：只在主进程算哈希，界面上永远拿不到明文或可反推的东西
ipcMain.handle('cfg:pinHash', async (_e, { pin, salt }) => {
  const crypto = require('crypto');
  return crypto.createHash('sha256').update(String(salt) + ':' + String(pin) + ':tvbox2').digest('hex');
});

function modFail(e) {
  return { ok: false, error: String((e && e.message) || e || '模块出错') };
}

// 模块站点在配置里的 api 写成 mod:<id>，这里统一认出来
function moduleIdOf(q) {
  if (!q) return '';
  if (q.moduleId) return String(q.moduleId);
  const api = String(q.api || '');
  return api.startsWith('mod:') ? api.slice(4) : '';
}

ipcMain.handle('mod:list', async () => {
  try { return { ok: true, list: scanModules() }; } catch (e) { return modFail(e); }
});

ipcMain.handle('app:info', async () => ({ dataDir: DATA_DIR, version: app.getVersion() }));

ipcMain.handle('mod:proxy:get', async () => {
  const pc = readProxyCfg();
  return { ok: true, on: pc.on, proxy: pc.proxy, count: scanModules().length };
});

ipcMain.handle('mod:proxy:set', async (_e, o) => {
  try {
    const on = !!(o && o.on);
    const proxy = String((o && o.proxy) || '').trim();
    if (on && proxy && !/^[a-z0-9]+:\/\//i.test(proxy)) return { ok: false, error: '代理地址要带协议，例如 http://127.0.0.1:2080 或 socks5://127.0.0.1:1080' };
    writeProxyCfg(on, proxy);
    MOD_POOL.recycle();
    return { ok: true, on, proxy };
  } catch (e) { return modFail(e); }
});

// 用一个被墙的地址试一下：能通说明代理可用（返回状态码和耗时）
ipcMain.handle('mod:proxy:test', async (_e, o) => {
  const raw = String((o && o.proxy) || '').trim();
  const targets = ['https://www.google.com/generate_204', 'https://hanime1.me/'];
  const probe = (url, useProxy) => {
    const args = ['-sS', '-o', '-', '-w', '%{http_code}|%{time_total}', '-m', '12', '--connect-timeout', '8', url];
    if (useProxy && raw) args.unshift('-x', raw);
    try {
      const txt = String(execFileSync(CURL_EXE(), args, { timeout: 15000, windowsHide: true, encoding: 'utf8' }) || '').trim();
      const tail = txt.slice(-40).split('|');
      const code = parseInt(tail[tail.length - 2] || '0', 10) || 0;
      const sec = parseFloat(tail[tail.length - 1] || '0') || 0;
      return { ok: code > 0 && code < 500, code, sec };
    } catch (e) {
      // curl 自己的报错比 execFileSync 那句「Command failed: ...」有用得多
      let msg = '';
      try { msg = String((e.stderr && e.stderr.toString()) || '').trim().split('\n').pop(); } catch (x) { /* ignore */ }
      if (!msg) msg = String((e && e.message) || e);
      msg = msg.replace(/^curl:\s*\(\d+\)\s*/, '');
      return { ok: false, code: 0, sec: 0, error: msg.slice(0, 90) };
    }
  };
  const direct = probe(targets[0], false);
  if (!raw) return { ok: false, error: '还没填代理地址', direct };
  const viaProxy = probe(targets[0], true);
  if (!viaProxy.ok) {
    const alt = probe(targets[1], true);
    if (!alt.ok) return { ok: false, error: '代理连不通（' + (viaProxy.error || ('状态码 ' + viaProxy.code)) + '）', direct, viaProxy };
    return { ok: true, direct, viaProxy: alt };
  }
  return { ok: true, direct, viaProxy };
});

ipcMain.handle('mod:resolve', async (_e, { chapterId }) => {
  try {
    const hit = MOD_CHAPTERS.get(String(chapterId || ''));
    if (!hit) return { ok: false, error: '章节信息已失效，请重新进入详情页' };
    const r = await MOD_POOL.request('resolve', { moduleId: hit.moduleId, dramaId: hit.dramaId, chapter: hit.chapter });
    return { ok: true, url: r.url, referer: r.referer };
  } catch (e) { return modFail(e); }
});

// 站点请求转发：api 以 mod: 开头的走模块运行时，其余还是苹果 CMS 那套
ipcMain.handle('cms:cates', async (_e, req) => {
  const q = req || {};
  const t0 = Date.now();
  const mid = moduleIdOf(q);
  if (mid) {
    try {
      const classes = await MOD_POOL.request('cates', { moduleId: mid });
      return { ok: true, classes, total: 0, ms: Date.now() - t0 };
    } catch (e) { return Object.assign(modFail(e), { ms: Date.now() - t0 }); }
  }
  const api = q.api;
  try {
    const res = await cmdRetry(api, { ac: 'list' });
    const j = toJson(res);
    if (!j.ok) return { ok: false, error: j.error, preview: j.preview, ms: Date.now() - t0 };
    const cls = Array.isArray(j.data.class) ? j.data.class.map(normClass) : [];
    return { ok: true, classes: cls, total: Number(j.data.total) || 0, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: e.message, ms: Date.now() - t0 };
  }
});

ipcMain.handle('cms:page', async (_e, req) => {
  const q = req || {};
  const t0 = Date.now();
  const mid = moduleIdOf(q);
  if (mid) {
    try {
      const r = await MOD_POOL.request('page', { moduleId: mid, opts: q });
      return Object.assign({ ms: Date.now() - t0, ok: true }, r);
    } catch (e) { return Object.assign(modFail(e), { ms: Date.now() - t0 }); }
  }
  const { api, typeId, page, wd } = q;
  try {
    const params = { ac: 'detail', pg: String(page || 1) };
    if (typeId) params.t = String(typeId);
    if (wd) params.wd = String(wd);
    const res = await cmdRetry(api, params);
    const j = toJson(res);
    if (!j.ok) return { ok: false, error: j.error, preview: j.preview, ms: Date.now() - t0 };
    const list = Array.isArray(j.data.list) ? j.data.list.map((raw) => pageItem(api, raw)).filter(Boolean) : [];
    return {
      ok: true, items: list,
      page: Number(j.data.page) || page || 1,
      pagecount: Number(j.data.pagecount) || 1,
      total: Number(j.data.total) || list.length,
      ms: Date.now() - t0,
    };
  } catch (e) {
    return { ok: false, error: e.message, ms: Date.now() - t0 };
  }
});

ipcMain.handle('cms:detail', async (_e, req) => {
  const q = req || {};
  const mid = moduleIdOf(q);
  if (mid) {
    try {
      const raw = await MOD_POOL.request('detailRaw', { moduleId: mid, sourceId: q.id });
      return { ok: true, item: modItem(raw, mid, q.id) };
    } catch (e) { return modFail(e); }
  }
  const { api, id } = q;
  try {
    const hit = DETAIL_CACHE.get(api + '|' + String(id));
    if (hit && hit.sources && hit.sources.length) return { ok: true, item: hit, cached: true };
    const res = await cmdRetry(api, { ac: 'detail', ids: String(id) });
    const j = toJson(res);
    if (!j.ok) return { ok: false, error: j.error, preview: j.preview };
    const raw = (j.data.list || [])[0];
    if (!raw) return { ok: false, error: '详情为空' };
    const item = parseDetail(raw, id);
    if (item) cacheSet(api + '|' + item.id, item);
    return { ok: true, item };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});


// ---------- 演员索引（站点搜索不认演员名，只能本地建索引） ----------
const AIDX_PATH = path.join(DATA_DIR, 'actor-index.json');
const AIDX = {
  films: [], actors: {}, keys: new Set(),
  meta: { builtAt: 0, sites: {} },
  loaded: false, dirtyPages: 0,
};
let AIDX_JOB = null;

function actorKey(s) {
  return String(s || '').toLowerCase().replace(/[\s·・.\-_,，、/|'’"()（）\[\]【】]+/g, '');
}
function splitActorNames(s) {
  return String(s || '')
    .split(/[\/,，、|；;＋+]+/)
    .map((x) => x.replace(/\[[^\]]*\]/g, '').replace(/（[^）]*）/g, '').trim())
    .filter((x) => x && x.length <= 18 && !/^(未知|暂无|群演|演员)$/.test(x));
}

function aidxLoad() {
  if (AIDX.loaded) return;
  AIDX.loaded = true;
  try {
    const j = JSON.parse(fs.readFileSync(AIDX_PATH, 'utf8'));
    if (j && Array.isArray(j.films)) {
      AIDX.films = j.films;
      AIDX.actors = j.actors || {};
      AIDX.meta = j.meta || AIDX.meta;
      for (const f of AIDX.films) AIDX.keys.add(f.s + '|' + f.i);
    }
  } catch (e) { /* 首次没有索引文件 */ }
}

function aidxSave() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    AIDX.meta.builtAt = Date.now();
    fs.writeFileSync(AIDX_PATH, JSON.stringify({ films: AIDX.films, actors: AIDX.actors, meta: AIDX.meta }), 'utf8');
    AIDX.dirtyPages = 0;
    return true;
  } catch (e) { return false; }
}

function aidxAddFilm(siteKey, raw) {
  const id = String(raw.vod_id ?? raw.id ?? '');
  if (!id) return false;
  const k = siteKey + '|' + id;
  if (AIDX.keys.has(k)) return false;
  const actors = splitActorNames(raw.vod_actor);
  const idx = AIDX.films.length;
  AIDX.films.push({
    s: siteKey, i: id,
    n: String(raw.vod_name || '').trim(),
    p: String(raw.vod_pic || '').trim(),
    t: String(raw.type_name || '').trim(),
    y: String(raw.vod_year || '').trim(),
    r: String(raw.vod_remarks || '').trim(),
    a: actors.slice(0, 4).join(' / '),
  });
  AIDX.keys.add(k);
  for (const a of actors) {
    const ak = actorKey(a);
    if (!ak) continue;
    const arr = AIDX.actors[ak] || (AIDX.actors[ak] = []);
    if (arr.length < 100) arr.push(idx);
  }
  return true;
}

function aidxStats() {
  aidxLoad();
  const sites = Object.entries(AIDX.meta.sites || {}).map(([k, v]) => ({
    key: k, donePages: v.done || 0, complete: !!v.complete, ps: v.ps || 20, total: v.total || 0,
  }));
  return {
    films: AIDX.films.length,
    actors: Object.keys(AIDX.actors).length,
    builtAt: AIDX.meta.builtAt,
    running: !!AIDX_JOB,
    sites,
  };
}

function aidxSearch(kw, limit = 240) {
  aidxLoad();
  const q = actorKey(kw);
  if (!q || AIDX.films.length === 0) return { ok: true, actorsMatched: [], films: [], indexed: AIDX.films.length };
  const matched = [];
  const fuzzy = q.length >= 3;   // 两个字的词多半是片名（柯南、西游），不做演员模糊匹配，免得「柯南」撞上「柯南·奥布莱恩」
  for (const [k, arr] of Object.entries(AIDX.actors)) {
    if (k === q) matched.push([k, arr, 0]);
    else if (fuzzy && k.includes(q)) matched.push([k, arr, k.startsWith(q) ? 1 : 2]);
  }
  matched.sort((a, b) => a[2] - b[2]);
  if (!matched.length) return { ok: true, actorsMatched: [], films: [], indexed: AIDX.films.length };
  // 命中的演员名取影片里的原始写法
  const nameSet = new Set();
  const out = [];
  const seenFilm = new Set();
  for (const [k, arr] of matched.slice(0, 30)) {
    for (const fi of arr) {
      const f = AIDX.films[fi];
      if (!f) continue;
      const fk = f.s + '|' + f.i;
      for (const nm of String(f.a || '').split(' / ')) {
        if (actorKey(nm).includes(q) && nameSet.size < 12) nameSet.add(nm);
      }
      if (seenFilm.has(fk)) continue;
      seenFilm.add(fk);
      out.push(f);
      if (out.length >= limit) break;
    }
    if (out.length >= limit) break;
  }
    return { ok: true, actorsMatched: [...nameSet], films: out, indexed: AIDX.films.length };
}

function aidxBuild(win, opts = {}) {
  if (AIDX_JOB) return { started: false, running: true, stats: aidxStats() };
  aidxLoad();
  let cfg;
  try { cfg = loadCfg(); } catch (e) { cfg = DEFAULT_CFG; }
  const sites = (cfg.sites || []).filter((s) => s.enabled !== false && s.api && s.kind !== 'module');
  const pagesPerSite = Math.max(20, Math.min(3000, Number(opts.pagesPerSite) || 200));
  const restart = !!opts.restart;
  const job = { stop: false };
  AIDX_JOB = job;

  const send = (p) => { try { if (win && !win.isDestroyed()) win.send('actor:progress', p); } catch (e) { /* ignore */ } };

  (async () => {
    let added = 0;
    let doneSites = 0;
    const t0 = Date.now();
    try {
      for (const site of sites) {
        if (job.stop) break;
        const st = (AIDX.meta.sites || {})[site.key] || (AIDX.meta.sites[site.key] = { done: 0, ps: 20, total: 0, complete: false });
        if (restart) { st.done = 0; st.complete = false; }
        if (st.complete && !restart) { doneSites++; continue; }

        // 探测该站每页上限（部分站支持 pagesize=100）
        let ps = st.ps || 0;
        if (!ps || restart) {
          ps = 20;
          try {
            const probe = await cmd(site.api, { ac: 'detail', pg: '1', pagesize: '100' });
            const pj = toJson(probe);
            if (pj.ok && Array.isArray(pj.data.list) && pj.data.list.length >= 100) ps = 100;
          } catch (e) { /* 用 20 */ }
        }
        st.ps = ps;

        const from = (st.done || 0) + 1;
        const to = from + pagesPerSite - 1;
        for (let pg = from; pg <= to; pg++) {
          if (job.stop) break;
          let j;
          try {
            const r = await cmd(site.api, { ac: 'detail', pg: String(pg), pagesize: String(ps) });
            j = toJson(r);
          } catch (e) { j = { ok: false }; }
          if (!j.ok) { await new Promise((r2) => setTimeout(r2, 400)); continue; }
          const list = Array.isArray(j.data.list) ? j.data.list : [];
          if (!list.length) { st.done = pg; st.complete = true; break; }
          for (const raw of list) { if (aidxAddFilm(site.key, raw)) added++; }
          st.done = pg;
          st.total = Number(j.data.total) || st.total;
          AIDX.dirtyPages++;
          const totalPages = st.total && ps ? Math.ceil(st.total / ps) : (Number(j.data.pagecount) || 0);
          if (totalPages && pg >= totalPages) { st.complete = true; }
          send({
            site: site.name, siteKey: site.key, page: pg, pagesDone: pg - from + 1,
            totalPages, added, films: AIDX.films.length, actors: Object.keys(AIDX.actors).length,
            pct: totalPages ? Math.min(100, Math.round((pg / totalPages) * 100)) : null,
            elapsed: Math.round((Date.now() - t0) / 1000),
          });
          if (AIDX.dirtyPages >= 25) aidxSave();
          if (st.complete) break;
        }
        if (!job.stop) doneSites++;
        aidxSave();
        send({ site: site.name, siteKey: site.key, siteFinished: true, added, films: AIDX.films.length, actors: Object.keys(AIDX.actors).length, elapsed: Math.round((Date.now() - t0) / 1000) });
        await new Promise((r2) => setTimeout(r2, 200));
      }
    } catch (e) {
      send({ error: String(e && e.message || e) });
    } finally {
      aidxSave();
      AIDX_JOB = null;
      send({ finished: true, stopped: job.stop, added, films: AIDX.films.length, actors: Object.keys(AIDX.actors).length, elapsed: Math.round((Date.now() - t0) / 1000) });
    }
  })();

  return { started: true };
}

ipcMain.handle('actor:stats', async () => aidxStats());
ipcMain.handle('actor:search', async (_e, { kw, limit }) => aidxSearch(kw, limit));
ipcMain.handle('actor:build', async (e, opts) => aidxBuild(e.sender, opts || {}));
ipcMain.handle('actor:stop', async () => { if (AIDX_JOB) { AIDX_JOB.stop = true; return { ok: true, stopping: true }; } return { ok: true, stopping: false }; });

// ---------- 在线更新（GitHub 同步） ----------
const BUILD_FILE = path.join(DATA_DIR, 'build.json');
const SRC_DIR = __dirname;
const UPD = require('./updater.js');

function readBuild() {
  try { return JSON.parse(fs.readFileSync(BUILD_FILE, 'utf8')); } catch (e) { return { sha: '', time: '' }; }
}
function writeBuild(o) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(BUILD_FILE, JSON.stringify(o, null, 2), 'utf8'); } catch (e) { /* ignore */ }
}
function nowLocal() {
  return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ');
}

function ghCfg() {
  const cfg = loadCfg();
  const g = cfg.gh || {};
  return {
    repo: g.repo || 'https://github.com/e456zxcv/tvbox2-backup',
    branch: g.branch || 'main',
    token: g.token || '',
    autoCheck: g.autoCheck !== false,
  };
}

ipcMain.handle('gh:status', async () => {
  const g = ghCfg();
  const b = readBuild();
  const p = UPD.parseRepo(g.repo);
  return {
    ok: true, repo: g.repo, branch: g.branch, autoCheck: g.autoCheck,
    hasToken: !!g.token, owner: p ? p.owner + '/' + p.repo : '',
    localSha: b.sha || '', localTime: b.time || '',
  };
});

ipcMain.handle('gh:check', async () => {
  const g = ghCfg();
  try {
    const p = UPD.parseRepo(g.repo);
    if (!p) throw new Error('仓库地址格式不对，应形如 https://github.com/用户名/仓库名');
    const c = await UPD.fetchCommit({ owner: p.owner, repo: p.repo, branch: g.branch, token: g.token });
    const local = readBuild();
    const hasUpdate = !!c.sha && c.sha.slice(0, 7) !== String(local.sha || '').slice(0, 7);
    return { ok: true, remoteSha: c.sha, date: c.date, message: c.message, localSha: local.sha || '', localTime: local.time || '', hasUpdate, repoName: p.owner + '/' + p.repo };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('gh:apply', async () => {
  const g = ghCfg();
  try {
    const p = UPD.parseRepo(g.repo);
    if (!p) throw new Error('仓库地址格式不对');
    const c = await UPD.fetchCommit({ owner: p.owner, repo: p.repo, branch: g.branch, token: g.token });
    const tar = await UPD.downloadTarball({ owner: p.owner, repo: p.repo, sha: c.sha, token: g.token });
    const n = UPD.applySrcFromTarball(tar, SRC_DIR);
    writeBuild({ sha: c.sha, time: nowLocal() });
    return { ok: true, sha: c.sha, files: n };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// ---------- 整包更新：从仓库 pkg\ 拉切好的安装包，退出后整体替换 ----------
const PACK_FILE = path.join(DATA_DIR, 'pack-info.json');
function readPackInfo() {
  try { return JSON.parse(fs.readFileSync(PACK_FILE, 'utf8')); } catch (e) { return { version: '', time: '' }; }
}
function writePackInfo(o) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(PACK_FILE, JSON.stringify(o, null, 2), 'utf8'); } catch (e) { /* ignore */ }
}

ipcMain.handle('gh:packCheck', async () => {
  const g = ghCfg();
  const local = readPackInfo();
  try {
    const p = UPD.parseRepo(g.repo);
    if (!p) throw new Error('仓库地址格式不对');
    const pack = await UPD.fetchPack({ owner: p.owner, repo: p.repo, branch: g.branch, token: g.token });
    if (!pack) return { ok: true, local: local.version || '', remote: '', hasUpdate: false, none: true, sizeMB: 0 };
    return {
      ok: true, local: local.version || '', remote: pack.version,
      hasUpdate: String(pack.version) !== String(local.version || ''),
      parts: pack.parts.length, sizeMB: Math.round(Number(pack.size || 0) / 1048576), built: pack.built || '',
    };
  } catch (e) {
    return { ok: false, error: e.message, local: local.version || '' };
  }
});

ipcMain.handle('gh:packApply', async (e) => {
  const g = ghCfg();
  try {
    const p = UPD.parseRepo(g.repo);
    if (!p) throw new Error('仓库地址格式不对');
    const pack = await UPD.fetchPack({ owner: p.owner, repo: p.repo, branch: g.branch, token: g.token });
    if (!pack) throw new Error('仓库里还没有安装包（缺少 pkg/pack.json）');
    e.sender.send('gh:packProgress', { phase: 'download', text: '开始下载 ' + pack.parts.length + ' 个分片，共约 ' + Math.round(Number(pack.size || 0) / 1048576) + ' MB' });
    const buf = await UPD.downloadPack({ owner: p.owner, repo: p.repo, branch: g.branch, token: g.token }, pack, (o) => {
      e.sender.send('gh:packProgress', { phase: 'download', text: '已下载分片 ' + o.index + '/' + o.total });
    });
    e.sender.send('gh:packProgress', { phase: 'unzip', text: '校验通过，正在解压…' });

    const tmpRoot = path.join(app.getPath('temp'), 'tvbox2-pack-' + Date.now());
    const zipPath = path.join(tmpRoot, 'pack.zip');
    const outDir = path.join(tmpRoot, 'new');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(zipPath, buf);
    await new Promise((resolve, reject) => {
      execFile('tar.exe', ['-xf', zipPath, '-C', outDir], { windowsHide: true }, (err) => (err ? reject(new Error('解压失败：' + err.message)) : resolve()));
    });

    // Electron 包里 exe 与 resources 同级
    const exeName = path.basename(process.execPath);
    const hasExe = fs.existsSync(path.join(outDir, exeName)) || fs.existsSync(path.join(outDir, 'TVBox 2.exe'));
    if (!hasExe) throw new Error('解压结果里找不到主程序，安装包结构不对');

    const dst = path.dirname(process.execPath);
    const batPath = path.join(tmpRoot, 'apply.bat');
    const lines = [
      '@echo off',
      'timeout /t 2 /nobreak >nul',
      ':wait',
      'tasklist /FI "IMAGENAME eq ' + exeName + '" 2>nul | find /i "' + exeName + '" >nul',
      'if not errorlevel 1 (timeout /t 1 /nobreak >nul & goto wait)',
      'robocopy "' + outDir + '" "' + dst + '" /E /XF debug.log /NFL /NDL /NJH /NJS /R:1 /W:1',
      'start "" "' + path.join(dst, exeName) + '"',
      'rmdir /s /q "' + tmpRoot + '"',
    ];
    fs.writeFileSync(batPath, lines.join('\r\n'), 'ascii');
    writePackInfo({ version: pack.version, time: nowLocal(), sha256: pack.sha256 || '' });

    e.sender.send('gh:packProgress', { phase: 'apply', text: '程序将退出并自动替换，几秒后自动重启' });
    execFile('cmd.exe', ['/c', 'start', '', '/min', batPath], { windowsHide: true, detached: true });
    setTimeout(() => app.exit(0), 800);
    return { ok: true, version: pack.version };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('app:relaunch', async () => {
  setTimeout(() => { app.relaunch(); app.exit(0); }, 300);
  return { ok: true };
});

// ---------- window ----------
function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#0d1017',
    title: 'TVBox 2',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (process.env.TVB2_SMOKE) smokeCheck(win);
  return win;
}

// 开发自测：TVB2_SMOKE=1 npm start，等模块分类出来、点开一个大类看有没有卡片，然后退出
function smokeCheck(win) {
  const out = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code);
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) console.log('RENDERER[' + level + '] ' + message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      let nav = [];
      for (let i = 0; i < 60; i++) {
        await wait(3000);
        nav = JSON.parse(await js('JSON.stringify(Array.from(document.querySelectorAll(".nav-item")).map(function(e){return e.textContent.trim();}))'));
        // 等模块分类基本同步完：既要有鬼片，也要有需代理的剧果（取不到就一直等到 3 分钟）
        if (nav.indexOf('剧果') >= 0) break;
      }
      out.push('顶栏 ' + JSON.stringify(nav));
      const clicked = await js('(function(){ var el = Array.from(document.querySelectorAll(".nav-item")).filter(function(e){return e.textContent.trim()==="鬼片";})[0]; if(!el) return "没找到鬼片"; el.click(); return "已点开"; })()');
      out.push('点开模块大类 ' + clicked);
      await wait(20000);
      const view = await js('JSON.stringify({ cards: document.querySelectorAll(".movie").length, sub: Array.from(document.querySelectorAll(".sub-title, .chip")).slice(0,6).map(function(e){return e.textContent.trim();}), empty: Array.from(document.querySelectorAll(".empty")).map(function(e){return e.textContent.trim();}).slice(0,2) })');
      out.push('列表 ' + view);
      const scrollInfo = await js('(function(){ var n = document.querySelector(".sidebar .nav"); if (!n) return "没有 nav"; var cs = getComputedStyle(n); return JSON.stringify({ 条目: n.children.length, 可视高: n.clientHeight, 内容高: n.scrollHeight, 可滚: n.scrollHeight > n.clientHeight + 1, overflow: cs.overflowY, 条宽: cs.scrollbarWidth || "(webkit)" }); })()');
      out.push('侧栏滚动 ' + scrollInfo);
      const play = await js('(async function(){ var r = {}; try { var p = await window.api.page({ api: "mod:guipian", page: 1, typeId: "3" }); var it = p.items[0]; r.片名 = it.name; var d = await window.api.detail("mod:guipian", it.id); r.详情 = d.ok ? (d.item.name + " / " + (d.item.sources[0] || {}).episodes.length + "集") : ("失败:" + d.error); if (d.ok && d.item.sources.length) { var ep = d.item.sources[0].episodes[0]; var u = decodeURIComponent(ep.url.replace("tvb2mod://", "")); var v = await window.api.modResolve(u); r.取流 = v.ok ? v.url.slice(0, 70) : ("失败:" + v.error); } } catch(e) { r.异常 = e.message; } return JSON.stringify(r, null, 0); })()');
      out.push('播放链路 ' + play);
      const probe = await js('(async function(){ var t = Date.now(); var r = await window.api.cates({ api: "mod:huangju" }); return JSON.stringify({ ok: r.ok, 类: (r.classes || []).length, 秒: Math.round((Date.now() - t) / 1000) }); })()');
      out.push('直测剧果(经主进程) ' + probe);
      // 代理设置：接口读得到、测试能给出结论即可（本机代理没开时应当明确报连不通）
      const px = await js('(async function(){ var g = await window.api.modProxyGet(); var t = await window.api.modProxyTest({ proxy: "http://127.0.0.1:2080" }); return JSON.stringify({ 读: g, 测: { ok: t.ok, code: (t.viaProxy || {}).code || 0, err: t.error || "" } }); })()');
      out.push('代理接口 ' + px);
      const st = await js('(function(){ var b = document.querySelector("#btn-settings"); if(!b) return "没有设置按钮"; b.click(); return "已进设置"; })()');
      await wait(2500);
      out.push('设置页 ' + st + ' / 有模块代理块: ' + await js('(function(){ var v = document.querySelector("#view"); return v && v.innerText.indexOf("模块代理") >= 0 ? "是" : "否"; })()'));
      try {
        const sset = await win.webContents.capturePage();
        fs.writeFileSync(path.join(DATA_DIR, 'smoke-shot-settings.png'), sset.toPNG());
        await wait(700);
        const sset2 = await win.webContents.capturePage();
        fs.writeFileSync(path.join(DATA_DIR, 'smoke-shot-settings.png'), sset2.toPNG());
      } catch (e) { /* ignore */ }
    } catch (e) { out.push('自检异常：' + e.message); }
    try {
      // 窗口压矮一点，让侧栏必然超出高度，顺便验一下滚动是不是真的能动
      win.setSize(1180, 560);
      await wait(1200);
      const scrollTest = await js('(function(){ var n = document.querySelector(".sidebar .nav"); if(!n) return "没有 nav"; var before = n.scrollTop; n.scrollTop = 300; var after = n.scrollTop; n.scrollTop = before; return JSON.stringify({ 条目: n.children.length, 可视高: n.clientHeight, 内容高: n.scrollHeight, 设300后: after, 能滚: n.scrollHeight > n.clientHeight + 1 && after > 0 }); })()');
      out.push('侧栏滚动 ' + scrollTest);
      const shot = await win.webContents.capturePage();
      fs.writeFileSync(path.join(DATA_DIR, 'smoke-shot.png'), shot.toPNG());
      const navShot = await win.webContents.capturePage({ x: 0, y: 0, width: 240, height: 560 });
      fs.writeFileSync(path.join(DATA_DIR, 'smoke-shot-nav.png'), navShot.toPNG());
      out.push('截图 ' + path.join(DATA_DIR, 'smoke-shot.png'));
    } catch (e) { out.push('截图失败：' + e.message); }
    console.log('===== SMOKE =====');
    for (const line of out) console.log(line);
    try { fs.writeFileSync(path.join(DATA_DIR, 'smoke.log'), out.join('\n'), 'utf8'); } catch (e) { /* ignore */ }
    console.log('===== SMOKE END =====');
    app.quit();
  });
}

// 常见图床 / 海报域名的防盗链要求，命中就给对应的 Referer
const PIC_REFERERS = [
  [/doubanio\.com|douban\.com/i, 'https://movie.douban.com/'],
  [/qpic\.cn/i, 'https://v.qq.com/'],
  [/iqiyipic\.com|iqiyi\.com/i, 'https://www.iqiyi.com/'],
  [/ykimg\.com|youku\.com/i, 'https://www.youku.com/'],
  [/mgtv\.com|hitv\.com/i, 'https://www.mgtv.com/'],
  [/hdslb\.com|bilibili\.com/i, 'https://www.bilibili.com/'],
  [/mtime\.com|mtimg/i, 'https://www.mtime.com/'],
];
function picReferer(u) {
  for (const [re, ref] of PIC_REFERERS) if (re.test(u)) return ref;
  return '';
}

// ---------- 封面图代理下载 + 本地磁盘缓存 ----------
// 渲染进程直接 new Image() 拉图床有几处治不好的毛病：
//  1) 单站点只有 6 条连接，一张图挂住不回，后面整排都在排队等，看着就是“封面一张张慢慢出”；
//  2) 图床对同一 IP 的并发很敏感，丢十几张进去会集体卡死到超时；
//  3) 图床的 Cache-Control 是 max-age=0，每次进页面都回源重验，永远快不起来。
// 改为主进程统一下载：固定 6 个并发、单张 7 秒死线、失败重试一次、成功落盘。
// 落盘之后第二次进同一个分类是直接读本地文件，跟网速无关。
const PIC_CACHE = path.join(DATA_DIR, 'imgcache');
try { fs.mkdirSync(PIC_CACHE, { recursive: true }); } catch (e) { /* ignore */ }

function picKey(u) {
  return require('crypto').createHash('md5').update(u).digest('hex');
}
function picMime(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf.length > 3 && buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf.length > 12 && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return '';
}

function picFetch(u, redirects) {
  return new Promise((resolve) => {
    let mod;
    try { mod = new URL(u).protocol === 'http:' ? http : https; } catch (e) { return resolve(null); }
    const opts = {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8',
      },
      timeout: 7000,
    };
    const ref = picReferer(u);
    if (ref) opts.headers.Referer = ref;
    let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    let req;
    try {
      req = mod.request(u, opts, (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location && (redirects || 0) < 3) {
          res.resume();
          const next = resolveUrl(u, res.headers.location);
          return picFetch(next, (redirects || 0) + 1).then(end);
        }
        if (code !== 200) { res.resume(); return end(null); }
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > 6 * 1024 * 1024) { try { req.destroy(); } catch (e) {} return end(null); }
          chunks.push(c);
        });
        res.on('end', () => end(Buffer.concat(chunks)));
        res.on('error', () => end(null));
      });
    } catch (e) { return end(null); }
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} end(null); });
    req.on('error', () => end(null));
    req.end();
  });
}

// 固定 6 个并发，谁回来谁接下一个
const picQueue = [];
let picActive = 0;
function picDrain() {
  while (picActive < 6 && picQueue.length) {
    const job = picQueue.shift();
    picActive += 1;
    Promise.resolve()
      .then(() => picGetOne(job.url))
      .then((v) => job.resolve(v), () => job.resolve(null))
      .then(() => { picActive -= 1; picDrain(); });
  }
}
function picGet(u) {
  return new Promise((resolve) => { picQueue.push({ url: u, resolve }); picDrain(); });
}

// 走代理抓二进制（封面这类）：Node 自带的 http 不会走 HTTP 代理，交给 curl
function curlFetchBuf(url, proxy) {
  try {
    const out = execFileSync(CURL_EXE(), ['-sS', '-L', '-x', proxy, '-m', '25', '-A', UA, url], {
      timeout: 30000, windowsHide: true, maxBuffer: 12 * 1024 * 1024,
    });
    return out && out.length ? out : null;
  } catch (e) { return null; }
}

async function picGetOne(u) {
  const key = picKey(u);
  const file = path.join(PIC_CACHE, key);
  // 1) 本地已经有就直接用
  try {
    const buf = fs.readFileSync(file);
    const mime = picMime(buf);
    if (buf.length && mime) return 'data:' + mime + ';base64,' + buf.toString('base64');
  } catch (e) { /* 没缓存，继续下载 */ }
  // 2) 下载，失败再给一次机会（图床偶尔单个对象抽风）
  let buf = await picFetch(u, 0);
  if (!buf || !buf.length) {
    // 墙外模块的封面直连必然失败，开了代理就用 curl 走一遍
    const pc = readProxyCfg();
    if (pc.on && pc.proxy) buf = curlFetchBuf(u, pc.proxy);
  }
  if (!buf || !buf.length) {
    await new Promise((r) => setTimeout(r, 1200));
    buf = await picFetch(u, 0);
  }
  if (!buf || !buf.length) return null;
  const mime = picMime(buf);
  if (!mime) return null;
  try { fs.writeFileSync(file, buf); } catch (e) { /* ignore */ }
  return 'data:' + mime + ';base64,' + buf.toString('base64');
}

app.whenReady().then(() => {
  bootstrapModules();
  ipcMain.handle('pic:get', async (_e, url) => {
    try {
      if (!/^https?:\/\//i.test(String(url || ''))) return null;
      return await picGet(String(url));
    } catch (e) { return null; }
  });
  // 给 m3u8/ts 请求补 Referer，规避部分采集站对分片的来源校验
  try {
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, cb) => {
      const h = details.requestHeaders;
      try {
        if (/\.(m3u8|ts|m4s)(\?|$)/i.test(details.url) && !h.Referer) {
          h.Referer = new URL(details.url).origin + '/';
        }
        // 封面图防盗链：豆瓣图不带 movie.douban.com 的 Referer 一律回 418，
        // 之前卡片上那几张“加载不出来”就是这么来的。这里统一补一个自家站点来源。
        const ref = picReferer(details.url);
        if (ref) {
          for (const k of Object.keys(h)) if (k.toLowerCase() === 'referer') delete h[k];
          h.Referer = ref;
        }
      } catch (e) { /* ignore */ }
      cb({ requestHeaders: h });
    });
  } catch (e) { /* ignore */ }

  // 图床普遍只给 Cache-Control: max-age=0，等于每次进页面都要回源验一次。
  // 私享那个图床单张就要 1~2 秒，一屏二十张挤在一起等，就成了“有的快有的慢”。
  // 这里把图片响应的缓存拉到 7 天，第二次进同一个页直接读本地缓存。
  try {
    session.defaultSession.webRequest.onHeadersReceived({ urls: ['*://*/*'] }, (details, cb) => {
      const h = details.responseHeaders;
      try {
        if (details.resourceType === 'image' && h) {
          for (const k of Object.keys(h)) if (k.toLowerCase() === 'cache-control') delete h[k];
          h['Cache-Control'] = ['public, max-age=604800, immutable'];
        }
      } catch (e) { /* ignore */ }
      cb({ responseHeaders: h });
    });
  } catch (e) { /* ignore */ }

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  try { MOD_POOL.stop(); } catch (e) { /* ignore */ }
  if (process.platform !== 'darwin') app.quit();
});

