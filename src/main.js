const { app, BrowserWindow, ipcMain, Menu, session, net, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL, resolve: resolveUrl } = require('url');
const { execFile, spawn } = require('child_process');

// 全程序共用长连接：Node 默认每个请求都新建 TCP（https 还要再握手一次 TLS），
// 同一个图床一屏几十张图就是几十次握手，白等好几秒。这里按 http/https 各开一个池子复用。
const KEEP_HTTP = new http.Agent({ keepAlive: true, maxSockets: 16, keepAliveMsecs: 30000 });
const KEEP_HTTPS = new https.Agent({ keepAlive: true, maxSockets: 16, keepAliveMsecs: 30000 });
const agentFor = (protocol) => (protocol === 'http:' ? KEEP_HTTP : KEEP_HTTPS);

// ---------- 便携化：数据目录放在 exe 同级 data 下 ----------
const exeDir = path.dirname(app.getPath('exe'));
const DATA_DIR = path.join(exeDir, 'data');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) { /* ignore */ }
try { app.setPath('userData', DATA_DIR); } catch (e) { /* ignore */ }
try { app.setPath('sessionData', DATA_DIR); } catch (e) { /* ignore */ }

const CFG_PATH = path.join(DATA_DIR, 'config.json');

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
    // 必须是 let：下面要把模块源合并进 cfg，const 会直接抛「Assignment to constant variable」，
    // 整份用户配置就被 catch 吞掉、退回默认站点了（表现是源少了几个、设置全不生效）
    let cfg = JSON.parse(raw);
    if (!Array.isArray(cfg.sites) || !cfg.sites.length) cfg.sites = DEFAULT_SITES.slice();
    // 老配置自动补齐新内置站点（已存在的 key 不动，保留用户的启用/停用选择）；
    // 但用户删过的源（removedSites 里记着）绝不再补回来，删了就是删了。
    var have = {};
    cfg.sites.forEach(function (s) { if (s && s.key) have[s.key] = 1; });
    var removed = Array.isArray(cfg.removedSites) ? cfg.removedSites : [];
    DEFAULT_SITES.forEach(function (d) {
      if (!have[d.key] && removed.indexOf(d.key) < 0) cfg.sites.push(JSON.parse(JSON.stringify(d)));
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
    // 模块目录里的每个模块都算一个源，进配置后跟普通源一样参与分类、搜索、列表
    cfg = installModuleSites(Object.assign({}, DEFAULT_CFG, cfg));
    return cfg;
  } catch (e) {
    // 读配置失败绝不能静默退回默认配置——那样用户所有站点、主题、代理设置都会凭空消失，
    // 界面上看起来就是「源少了几个」。这里把原因落盘，同时继续用默认值保证能启动。
    try {
      fs.writeFileSync(path.join(DATA_DIR, 'loadcfg-err.txt'),
        new Date().toISOString() + '\n' + CFG_PATH + '\n' + (e && e.stack ? e.stack : String(e)) + '\n', 'utf8');
    } catch (e2) { /* ignore */ }
    return installModuleSites(JSON.parse(JSON.stringify(DEFAULT_CFG)));
  }
}

function saveCfg(cfg) {
  fs.mkdirSync(path.dirname(CFG_PATH), { recursive: true });
  fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  return true;
}

// ---------- HTTP ----------
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 代理：配置存在 data\config.json 的 ui.proxy
//   { on, mode:'builtin'|'manual', addr, port, sub }
//   builtin = 播放器自带内核（core\mihomo.exe），开着播放器就能走加速，不用另开任何代理软件
//   manual  = 自己填一个本地代理地址
let PROXY_ADDR = '';
let PROXY_PLAN = { on: false, mode: 'builtin', addr: '', port: 17897, sub: '' };
function readProxyPlan() {
  let p = {};
  try { p = (JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')).ui || {}).proxy || {}; } catch (e) { p = {}; }
  PROXY_PLAN = {
    on: !!p.on,
    mode: p.mode === 'manual' ? 'manual' : 'builtin',
    addr: String(p.addr || '').trim(),
    port: parseInt(p.port, 10) || 17897,
    sub: String(p.sub || '').trim(),
  };
  return PROXY_PLAN;
}
function reloadProxy() {
  readProxyPlan();
  if (!PROXY_PLAN.on) { PROXY_ADDR = ''; stopCore(); return ''; }
  if (PROXY_PLAN.mode === 'manual') { PROXY_ADDR = PROXY_PLAN.addr; stopCore(); return PROXY_ADDR; }
  PROXY_ADDR = CORE_RUNNING ? 'socks5h://127.0.0.1:' + PROXY_PLAN.port : '';
  if (!CORE_RUNNING) startCore().catch(() => {});
  return PROXY_ADDR;
}

// ---------- 模块层（guoapp 兼容） ----------
// 模块放在 data\modules\<id>\{manifest.json,main.js}，每个模块在界面上算一个独立的「源」。
// 0.3.13 曾把这一层整块删掉；0.3.46 按当时的实现重新装回来，适配现在「按源排列」的界面：
// 模块不再另开「模块大类」，而是变成一个源按钮，分类/列表/详情/播放全走原来的通道。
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

// 首次启动时模块目录是空的，就从本机已有的 guoapp 里拷一份过来（找不到就当没有模块）
function bootstrapModules() {
  try {
    if (fs.existsSync(MOD_DIR) && fs.readdirSync(MOD_DIR).length > 0) return;
    let srcCfg = '';
    try { srcCfg = (JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')).modules || {}).src || ''; } catch (e) { /* 没配 */ }
    const home = process.env.USERPROFILE || process.env.HOME || '';
    const cands = [srcCfg];
    // 桌面上 guoapp 的各个版本：逐个找 userdata\modules
    try {
      const desk = path.join(home, 'Desktop');
      for (const d of fs.readdirSync(desk, { withFileTypes: true })) {
        if (d.isDirectory() && /^guoapp/i.test(d.name)) cands.push(path.join(desk, d.name, 'userdata', 'modules'));
      }
    } catch (e) { /* 没桌面目录就算了 */ }
    cands.push(path.join(exeDir, 'modules'));
    for (const c of cands.filter(Boolean)) {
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

// 只读 manifest 不执行模块代码，配置阶段用它列模块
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

// 模块走哪个代理：默认跟随播放器自己的代理（内置内核或手填）。
// 老配置里那份 modules.proxy（以前单独配的端口）不再认，那个端口早就不存在了；
// modules.on === false 表示模块强制直连，其余一律跟主代理。
function moduleProxy() {
  let off = false;
  try {
    const mc = (JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')).modules || {});
    off = mc.on === false;
  } catch (e) { off = false; }
  if (off) return '';
  return PROXY_ADDR || '';
}

/**
 * 模块工作线程池：模块里的请求是同步阻塞的（curl），必须在独立线程里跑，否则界面会卡死。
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
    const proxy = moduleProxy();
    // 内置内核还在起：等它拿到端口再开线程，不然墙外模块一上来就全是「连不上」
    if (!proxy && PROXY_PLAN.on && PROXY_PLAN.mode === 'builtin') {
      setTimeout(() => { if (!this.stopped && !this.workers[idx]) this.spawn(idx); }, 3000);
      return;
    }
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
  _send(rid, p) {
    const live = this.workers.filter(Boolean);
    if (!live.length) { setTimeout(() => { if (!this.stopped) this._send(rid, p); }, 400); return; }
    const w = live[this.rr++ % live.length];
    try { w.postMessage({ rid, op: p.op, args: p.args }); } catch (e) {
      clearTimeout(p.timer);
      this.pending.delete(rid);
      p.reject(e);
    }
  }
  request(op, args, timeoutMs) {
    const rid = ++this.seq;
    // 分类/列表给 45 秒，取流给 60 秒；个别模块会一路重试到两分钟，不能让它拖死队列
    const limit = Math.max(5000, timeoutMs || (op === 'resolve' ? 60000 : 45000));
    return new Promise((resolve, reject) => {
      const p = { resolve, reject, op, args, limit, timer: null };
      p.timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new Error('模块处理超时'));
      }, limit);
      this.pending.set(rid, p);
      this._send(rid, p);
    });
  }
  stop() {
    this.stopped = true;
    for (const w of this.workers) { try { if (w) w.terminate(); } catch (e) { /* ignore */ } }
  }
  // 代理变了，线程得按新参数重开（proxy 是线程启动时读进去的）。
  // 手上没回的请求不丢弃，换到新线程上原样重发——启动阶段内核刚就绪就会走到这里，
  // 要是直接把请求拒掉，界面那批分类会整片报「模块线程出错」。
  recycle() {
    const inflight = Array.from(this.pending.entries());
    for (const [, p] of inflight) clearTimeout(p.timer);
    this.pending.clear();
    for (const w of this.workers) {
      if (!w) continue;
      try { w.removeAllListeners('exit'); w.removeAllListeners('message'); w.terminate(); } catch (e) { /* ignore */ }
    }
    this.workers = [];
    for (let i = 0; i < this.size; i++) this.spawn(i);
    for (const [rid, p] of inflight) {
      p.timer = setTimeout(() => {
        this.pending.delete(rid);
        p.reject(new Error('模块处理超时'));
      }, p.limit);
      this.pending.set(rid, p);
      this._send(rid, p);
    }
  }
}

const MOD_POOL = new ModulePool(4);
const MOD_CHAPTERS = new Map();   // chapterId -> { moduleId, dramaId, chapter }

// 模块详情原始数据 → 渲染层用的条目（分集先挂占位地址 tvb2mod://，播放前再解析）
function modItem(raw, mid, sourceId) {
  const drama = (raw && raw.drama) || {};
  const mf = scanModules().find((x) => x.id === mid);
  const item = {
    id: String(drama.sourceId != null ? drama.sourceId : sourceId),
    name: String(drama.title || drama.name || ''),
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

// 把模块包装成源：api 写成 mod:<id>，前端照样按源调用，主进程看到前缀就转给模块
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
      // 成人模块挂进「暗格」，屏蔽开着时跟着一起退出，不留后门
      forceBucket: m.adult === true ? '暗格' : m.name,
      adult: m.adult === true,
      moduleDesc: m.description || '',
    });
  }
  return cfg;
}

// ---------- 内置内核 ----------
const CORE_DIR = path.join(exeDir, 'core');
const CORE_EXE = path.join(CORE_DIR, 'mihomo.exe');
const CORE_DATA = path.join(DATA_DIR, 'core');
const CORE_CONF = path.join(CORE_DATA, 'config.yaml');
const CORE_SUB = path.join(CORE_DATA, 'sub.yaml');
let coreProc = null;
let CORE_RUNNING = false;
let CORE_ERR = '';
let CORE_FAIL_AT = 0;

// 订阅下载会被中途截断（网慢、订阅太大），截断的 YAML 拿去生成配置，
// 内核启动就 fatal 退出，然后全站请求卡在等它——表现就是首页一片空白。
// 所以先粗验一下：末尾那行引号要成对、不能断在冒号/逗号上。
function subLooksComplete(text) {
  const t = String(text || '');
  if (t.length < 2000) return false;
  const lines = t.split(/\r?\n/).filter((x) => x.length);
  const last = (lines[lines.length - 1] || '').trim();
  if (!last) return false;
  if ((last.match(/"/g) || []).length % 2 !== 0) return false;
  if (/[:,\-|]$/.test(last)) return false;
  return true;
}

const CORE_DROP = ['mixed-port', 'port', 'socks-port', 'redir-port', 'tproxy-port', 'allow-lan',
  'bind-address', 'mode', 'log-level', 'ipv6', 'external-controller', 'external-controller-pipe',
  'external-controller-cors', 'secret', 'tun', 'profile', 'dns', 'unified-delay'];

// 把订阅（或任何 clash 配置）改写成内核能直接吃的：固定端口、关 TUN、静音日志。
// rules 整段丢掉、走 global：这里进内核的只有「直连已经失败」的请求，
// 再让订阅那套 GEOIP,CN → DIRECT 判一遍，等于把被墙的站又打回直连，纯白忙。
function buildCoreConf(srcText, port) {
  const out = ['# generated by 葵花播放器', 'mixed-port: ' + port, 'allow-lan: false',
    'mode: global', 'log-level: silent', 'ipv6: true', 'unified-delay: true',
    'external-controller: 127.0.0.1:' + (port + 1), 'secret: ""', 'tun:', '  enable: false'];
  let skip = false;
  for (const ln of String(srcText).split(/\r?\n/)) {
    const m = /^([A-Za-z][\w-]*)\s*:(\s|$)/.exec(ln);
    if (m) skip = CORE_DROP.indexOf(m[1]) >= 0 || m[1] === 'rules' || m[1] === 'rule-providers';
    if (!skip) out.push(ln);
  }
  return out.join('\n');
}

function curlDownload(url, dest, timeoutMs, proxy) {
  return new Promise((resolve, reject) => {
    // 先写 .tmp，只有下完整了才覆盖正式文件：半截的订阅比没有订阅更麻烦
    const tmp = dest + '.tmp';
    const args = ['-s', '-L', '--compressed', '--connect-timeout', '20', '--max-time', String(Math.round((timeoutMs || 20000) / 1000)),
      '-A', UA, '-o', tmp, '-w', '%{http_code}'];
    if (proxy) args.push('--proxy', proxy);
    args.push(url);
    let out = '';
    const cp = spawn(CURL, args, { windowsHide: true });
    cp.stdout.on('data', (d) => { out += d.toString(); });
    cp.on('error', reject);
    cp.on('close', () => {
      const code = parseInt(out.trim(), 10) || 0;
      if (code < 200 || code >= 400) { try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ } return reject(new Error('下载失败 HTTP ' + code)); }
      let txt = '';
      try { txt = fs.readFileSync(tmp, 'utf8'); } catch (e) { return reject(new Error('下载文件读不出来')); }
      if (!subLooksComplete(txt)) { try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ } return reject(new Error('下载被截断，文件不完整')); }
      try { fs.renameSync(tmp, dest); } catch (e) { return reject(e); }
      resolve(code);
    });
  });
}

// 订阅下载经常一次断在半路（尤其开机后 32 个站同时在抢带宽），失败就多试几次
async function downloadWithRetry(url, dest, timeoutMs, proxy, times) {
  let last = null;
  const n = times || 3;
  for (let i = 0; i < n; i++) {
    try {
      return await curlDownload(url, dest, timeoutMs, proxy);
    } catch (e) {
      last = e;
      CORE_ERR = '订阅下载失败（第 ' + (i + 1) + ' 次）：' + e.message;
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  throw last || new Error('订阅下载失败');
}
// 订阅（data\core\sub.yaml）过期或没有就重下一份；配置永远从订阅原文生成，
// 不能拿已生成过的 config.yaml 再生成一遍，否则头部一行行攒、订阅也永远不刷新
async function ensureCoreConf() {
  try { fs.mkdirSync(CORE_DATA, { recursive: true }); } catch (e) { /* ignore */ }
  const sub = PROXY_PLAN.sub;
  const subAlive = (() => {
    try { return Date.now() - fs.statSync(CORE_SUB).mtimeMs < 12 * 3600 * 1000; } catch (e) { return false; }
  })();
  if (sub && !subAlive) {
    try { await downloadWithRetry(sub, CORE_SUB, 90000, PROXY_PLAN.mode === 'manual' ? PROXY_PLAN.addr : '', 3); } catch (e) { /* 用旧的 */ }
  }
  let src = null;
  try { src = fs.readFileSync(CORE_SUB, 'utf8'); } catch (e) { src = null; }
  // 手上这份订阅不完整（上次下载被截断）：重下一次，别拿坏文件去生成配置
  if (src && !subLooksComplete(src) && sub) {
    try { await downloadWithRetry(sub, CORE_SUB, 90000, PROXY_PLAN.mode === 'manual' ? PROXY_PLAN.addr : '', 3); } catch (e) { /* 还是不行就走下面的报错 */ }
    try { src = fs.readFileSync(CORE_SUB, 'utf8'); } catch (e) { src = null; }
  }
  if (src && subLooksComplete(src)) {
    const tmp = CORE_CONF + '.tmp';
    fs.writeFileSync(tmp, buildCoreConf(src, PROXY_PLAN.port), 'utf8');
    fs.renameSync(tmp, CORE_CONF);   // 原子替换，进程被强行结束时不会留下半截配置
    return CORE_CONF;
  }
  if (src) throw new Error('订阅文件不完整（下载被截断），已尝试重下仍不行：换个订阅地址，或稍后再试');
  // 没有订阅原文：老规矩，还留着能用的 config 就原地把端口改掉
  try {
    const old = fs.readFileSync(CORE_CONF, 'utf8').replace(/^mixed-port:.*$/m, 'mixed-port: ' + PROXY_PLAN.port);
    fs.writeFileSync(CORE_CONF, old, 'utf8');
    return CORE_CONF;
  } catch (e) { /* ignore */ }
  throw new Error('没有可用的内核配置：先填订阅地址');
}

function stopCore() {
  if (coreProc) { try { coreProc.kill(); } catch (e) { /* ignore */ } }
  coreProc = null;
  CORE_RUNNING = false;
}

let coreStarting = null;

// 内核自己的控制接口（127.0.0.1:端口+1）
function coreApi(pathname, method, payload, timeout) {
  return new Promise((resolve, reject) => {
    const body = payload ? JSON.stringify(payload) : null;
    const req = http.request({
      host: '127.0.0.1', port: PROXY_PLAN.port + 1, path: pathname,
      method: method || 'GET', timeout: timeout || 4000,
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {},
    }, (res) => {
      let s = '';
      res.on('data', (d) => { s += d.toString('utf8'); });
      res.on('end', () => resolve({ status: res.statusCode, body: s }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('内核接口超时')); });
    if (body) req.write(body);
    req.end();
  });
}

// 订阅里那堆节点默认是「直连」，内核起来后自动挑一个最快的顶上去，不然加速等于没开
// 测速用的就是真正要访问的那类资源站：光看 gstatic 通不通，不代表能拉采集接口
const CORE_PROBE_URL = 'https://ikunzyapi.com/api.php/provide/vod/?ac=list';
let coreFails = 0;
let lastTune = 0;
let coreCursor = 0;

async function coreGroups() {
  const r = await coreApi('/proxies');
  const all = JSON.parse(r.body).proxies || {};
  const groupName = ['GLOBAL', '🚀 节点选择', '节点选择'].find((n) => all[n] && all[n].type === 'Selector');
  if (!groupName) return null;
  const members = (all[groupName].all || []).filter((n) => all[n] && !/^(DIRECT|REJECT|COMPATIBLE)$/i.test(n)
    && !/Selector|URLTest|Fallback|LoadBalance|Direct|Reject/.test(all[n].type || ''));
  return { all, groupName, members };
}

// 从 coreCursor 往后测一批，挑最快的那个顶上；前面的都不行就往后挪
async function tuneCore(count) {
  try {
    const g = await coreGroups();
    if (!g) return null;
    const { all, members } = g;
    if (!members.length) return null;
    const n = count || 12;
    let best = null;
    for (let i = 0; i < n && i < members.length; i++) {
      const idx = (coreCursor + i) % members.length;
      const name = members[idx];
      try {
        const q = '/proxies/' + encodeURIComponent(name) + '/delay?timeout=3000&url=' + encodeURIComponent(CORE_PROBE_URL);
        const d = JSON.parse((await coreApi(q, 'GET', null, 4500)).body);
        if (d && d.delay && (!best || d.delay < best.delay)) best = { name, delay: d.delay };
      } catch (e) { /* 该节点打不通这个站，跳过 */ }
    }
    if (!best) { coreCursor = (coreCursor + n) % members.length; return null; }
    coreCursor = (members.indexOf(best.name) + 1) % members.length;
    for (const gn of [g.groupName, 'GLOBAL', '🚀 节点选择']) {
      if (all[gn] && all[gn].type === 'Selector') {
        try { await coreApi('/proxies/' + encodeURIComponent(gn), 'PUT', { name: best.name }); } catch (e) { /* ignore */ }
      }
    }
    coreFails = 0;
    return best;
  } catch (e) {
    return null;
  }
}
function startCore() {
  if (CORE_RUNNING) return Promise.resolve(true);
  if (coreStarting) return coreStarting;
  coreStarting = (async () => {
    if (!fs.existsSync(CORE_EXE)) throw new Error('缺少内核文件 core\\mihomo.exe');
    await ensureCoreConf();
    stopCore();
    CORE_ERR = '';
    let exited = null;
    coreProc = spawn(CORE_EXE, ['-d', CORE_DATA, '-f', CORE_CONF], { windowsHide: true });
    coreProc.stderr.on('data', (d) => { CORE_ERR = (CORE_ERR + d.toString()).slice(-600); });
    coreProc.on('exit', (code) => {
      exited = code;
      CORE_RUNNING = false;
      coreProc = null;
      // 内核没了就别把请求往死端口上引
      if (PROXY_PLAN.mode === 'builtin') PROXY_ADDR = '';
    });
    const port = PROXY_PLAN.port;
    const portOk = () => new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/', method: 'GET', timeout: 1200 }, () => resolve(true));
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.end();
    });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      // 进程已经退了就别傻等十秒：直接把它的报错抛上去
      if (exited !== null) {
        const tail = CORE_ERR.split(/\r?\n/).filter(Boolean).pop() || ('退出码 ' + exited);
        throw new Error('内核启动失败：' + tail);
      }
      if (await portOk()) { CORE_RUNNING = true; break; }
    }
    if (!CORE_RUNNING) {
      const tail = CORE_ERR.split(/\r?\n/).filter(Boolean).pop() || '';
      throw new Error('内核没起来：端口 ' + port + ' 不通' + (tail ? ('｜' + tail) : ''));
    }
    if (PROXY_PLAN.on && PROXY_PLAN.mode === 'builtin') PROXY_ADDR = 'socks5h://127.0.0.1:' + port;
    // 内核刚拿到端口：模块线程按这个代理重开一遍（启动时它们多半还在直连）
    try { MOD_POOL.recycle(); } catch (e) { /* ignore */ }
    tuneCore().catch(() => {});
    coreStarting = null;
    return true;
  })().catch((e) => {
    coreStarting = null;
    CORE_RUNNING = false;
    CORE_FAIL_AT = Date.now();
    if (!CORE_ERR) CORE_ERR = e.message;
    throw e;
  });
  return coreStarting;
}

const CURL = 'C:\\Windows\\System32\\curl.exe';

// 走内核的请求排队跑，最多 4 条同时：33 个站一起冲进去，节点会互相挤到超时
const PROXY_MAX = 8;
let proxyBusy = 0;
const proxyWait = [];
function proxySlot() {
  if (proxyBusy < PROXY_MAX) { proxyBusy++; return Promise.resolve(); }
  return new Promise((resolve) => proxyWait.push(resolve));
}
function proxyFree() {
  const next = proxyWait.shift();
  if (next) next(); else proxyBusy--;
}

async function curlGet(rawUrl, timeout, proxy) {
  await proxySlot();
  try {
    return await curlGetRaw(rawUrl, timeout, proxy);
  } catch (e) {
    // 连着失败说明当前这个节点废了：换一个再试一次，不换就是整页全空
    if (proxy === PROXY_ADDR && PROXY_PLAN.mode === 'builtin') {
      coreFails++;
      if (coreFails >= 1 && Date.now() - lastTune > 10000) {
        lastTune = Date.now();
        const picked = await tuneCore(8);
        if (picked) {
          try { return await curlGetRaw(rawUrl, timeout, proxy); } catch (e2) { /* 换过还不行就认输 */ }
        }
      }
    }
    throw e;
  } finally {
    proxyFree();
  }
}

function curlGetRaw(rawUrl, timeout, proxy) {
  return new Promise((resolve, reject) => {
    const secs = Math.max(3, Math.round((timeout || 20000) / 1000));
    const args = ['-s', '-L', '--compressed', '-m', String(secs), '-A', UA,
      '-H', 'Accept: application/json, text/plain, */*',
      '-w', '\\n%{http_code}', '--proxy', proxy, rawUrl];
    let out = '';
    let err = '';
    const cp = spawn(CURL, args, { windowsHide: true });
    const timer = setTimeout(() => { try { cp.kill(); } catch (e) {} reject(new Error('请求超时')); }, (timeout || 20000) + 1500);
    cp.stdout.on('data', (d) => { out += d.toString('utf8'); });
    cp.stderr.on('data', (d) => { err += d.toString('utf8'); });
    cp.on('error', (e) => { clearTimeout(timer); reject(e); });
    cp.on('close', (code) => {
      clearTimeout(timer);
      if (!out && err) return reject(new Error('代理连接失败：' + err.trim().slice(0, 160)));
      const i = out.lastIndexOf('\n');
      const status = parseInt(out.slice(i + 1).trim(), 10) || 0;
      const body = i >= 0 ? out.slice(0, i) : out;
      if (status === 0) return reject(new Error('代理连接失败：' + (err.trim().slice(0, 120) || 'curl 退出码 ' + code)));
      resolve({ status, body });
    });
  });
}

// 需要走加速的域名（直连失败过一次就记 30 分钟，下次直接走内核，不用再等超时）
const NEED_PROXY = new Map();
let PROXY_PROBE_MS = 8000;

function hostKey(rawUrl) {
  try { return new URL(rawUrl).hostname.toLowerCase(); } catch (e) { return ''; }
}

async function httpGet(rawUrl, timeout = 12000) {
  // 开机第一批请求常常抢在内核起来之前，那时直连必然失败，还会被健康表记成死站。
  // 但内核本身起不来时（配置坏了、订阅断了）不能陪着它干等：最多等 4 秒，
  // 起不来就记下来，五分钟内不再试，直接按直连走，不能让首页陪着白屏。
  if (PROXY_PLAN.on && PROXY_PLAN.mode === 'builtin' && !CORE_RUNNING
    && Date.now() - CORE_FAIL_AT > 90 * 1000) {
    try {
      await Promise.race([
        coreStarting || startCore(),
        new Promise((_res, rej) => setTimeout(() => rej(new Error('内核等待超时')), 4000)),
      ]);
    } catch (e) {
      // 只是这一批请求等不及，不怪内核：启动还在后台跑，别把它判死
      if (e.message !== '内核等待超时') {
        CORE_FAIL_AT = Date.now();
        if (!CORE_ERR) CORE_ERR = e.message;
      }
    }
  }
  const host = hostKey(rawUrl);
  const until = host ? NEED_PROXY.get(host) : 0;
  const proxyOn = !!PROXY_ADDR;
  const known = proxyOn && until && until > Date.now();

  const viaProxy = () => curlGet(rawUrl, Math.max(timeout, 12000), PROXY_ADDR);

  if (!proxyOn) return directGet(rawUrl, timeout);
  if (known) return viaProxy();
  // 加速开着时：先直连（国内站快），直连不通再交给内核
  // 探测时间取调用方超时的六成、最多 4.5 秒：分类同步只等 7 秒，留给代理的时间要够
  try {
    const r = await directGet(rawUrl, Math.min(Math.round(timeout * 0.4), 3000));
    // 假页 / 被劫持页：站本身死了或域名被占，转代理也没用，别占内核通道
    if (host && /^\s*(<!DOCTYPE|<html|<!--|closed)/i.test(String(r.body || ''))) {
      NEED_PROXY.set(host, Date.now() + 30 * 60 * 1000);
      if (r.status && r.status < 300) return r;
    }
    return r;
  } catch (e) {
    if (host) NEED_PROXY.set(host, Date.now() + 30 * 60 * 1000);
    return viaProxy();
  }
}

function directGet(rawUrl, timeout = 12000) {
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
      agent: agentFor(u.protocol),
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
// 搜索是「一次撒出去几十个站」，不能按单站 20 秒算：一个站装死，整屏结果就得干等它 20 秒。
// 搜索请求单独给 8 秒、不重试——搜不到就跳过，比让用户盯着转圈强。
const SEARCH_TIMEOUT = 8000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cmdRetry(api, params, timeout = SLOW_TIMEOUT, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    const t0 = Date.now();
    try { return await cmd(api, params, timeout); }
    catch (e) {
      last = e;
      // 已经耗满超时才失败的（站装死/连不上），再补一次纯属白等二十秒，直接认输
      const spent = Date.now() - t0;
      if (spent >= timeout * 0.9) break;
      if (i + 1 < tries) await sleep(700);
    }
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

// 源在配置里的 api 写成 mod:<id>，这里统一认出来（前端只传 api 字符串，不必改调用点）
function moduleIdOf(q) {
  if (!q) return '';
  if (q.moduleId) return String(q.moduleId);
  const api = String(q.api || '');
  return api.startsWith('mod:') ? api.slice(4) : '';
}

ipcMain.handle('mod:list', async () => {
  try { return { ok: true, list: scanModules() }; } catch (e) { return modFail(e); }
});

ipcMain.handle('mod:resolve', async (_e, { chapterId }) => {
  try {
    const hit = MOD_CHAPTERS.get(String(chapterId || ''));
    if (!hit) return { ok: false, error: '章节信息已失效，请重新进入详情页' };
    const r = await MOD_POOL.request('resolve', { moduleId: hit.moduleId, dramaId: hit.dramaId, chapter: hit.chapter });
    return { ok: true, url: r.url, referer: r.referer };
  } catch (e) { return modFail(e); }
});

// 模块代理：默认跟随播放器的代理，这里只做「看当前生效值」，不做单独一套设置
ipcMain.handle('mod:proxy:get', async () => {
  const active = moduleProxy();
  return { ok: true, on: !!active, proxy: active, count: scanModules().length, follow: true };
});

ipcMain.handle('cms:cates', async (_e, req) => {
  const q = req || {};
  const t0 = Date.now();
  const mid = moduleIdOf(q);
  if (mid) {
    try {
      // 原来给 90 秒，等于点一下源要干等着，界面还看不出是在等还是没有这个源。
      // 实测最慢的剧果取分类约 22 秒，放到 25 秒够用，超了就明确告诉用户这个源没响应。
      const classes = await MOD_POOL.request('cates', { moduleId: mid }, 25000);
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
      // 搜索时也给模块源 8 秒：模块搜一轮本来就慢，再等它 60 秒会一直挂着「还有 1 个站在回」
      const r = await MOD_POOL.request('page', { moduleId: mid, opts: q }, q.wd ? 8000 : 60000);
      return Object.assign({ ms: Date.now() - t0, ok: true }, r);
    } catch (e) { return Object.assign(modFail(e), { ms: Date.now() - t0 }); }
  }
  const { api, typeId, page, wd } = q;
  try {
    const params = { ac: 'detail', pg: String(page || 1) };
    if (typeId) params.t = String(typeId);
    if (wd) params.wd = String(wd);
    const res = await cmdRetry(api, params, wd ? SEARCH_TIMEOUT : SLOW_TIMEOUT, wd ? 1 : 2);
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

// ---------- 代理（设置页「网络加速」用） ----------
ipcMain.handle('net:proxyGet', () => {
  const p = readProxyPlan();
  return {
    on: p.on, mode: p.mode, addr: p.addr, port: p.port, sub: p.sub,
    active: PROXY_ADDR, core: CORE_RUNNING, hasCore: fs.existsSync(CORE_EXE),
  };
});

ipcMain.handle('net:proxySet', async (_e, { on, mode, addr, port, sub }) => {
  try {
    const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    cfg.ui = cfg.ui || {};
    const old = readProxyPlan();
    cfg.ui.proxy = {
      on: !!on,
      mode: mode === 'manual' ? 'manual' : 'builtin',
      addr: String(addr || '').trim(),
      port: parseInt(port, 10) || 17897,
      sub: sub === undefined ? old.sub : String(sub || '').trim(),
    };
    fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
    if (cfg.ui.proxy.on && cfg.ui.proxy.mode === 'builtin') {
      readProxyPlan();
      await startCore();
      PROXY_ADDR = 'socks5h://127.0.0.1:' + cfg.ui.proxy.port;
    } else {
      reloadProxy();
    }
    // 代理变了，模块线程要按新代理重开
    try { MOD_POOL.recycle(); } catch (e) { /* ignore */ }
    return { ok: true, active: PROXY_ADDR, core: CORE_RUNNING };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// 打开/关闭内置内核（不动配置里的开关，单纯重启核心）
ipcMain.handle('net:coreRestart', async () => {
  try {
    readProxyPlan();
    stopCore();
    await startCore();
    PROXY_ADDR = 'socks5h://127.0.0.1:' + PROXY_PLAN.port;
    try { MOD_POOL.recycle(); } catch (e) { /* ignore */ }
    return { ok: true, core: CORE_RUNNING, active: PROXY_ADDR };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('net:coreStop', () => {
  stopCore();
  PROXY_ADDR = '';
  try { MOD_POOL.recycle(); } catch (e) { /* ignore */ }
  return { ok: true };
});

// 内核到底起没起来、为什么没起来：设置页要能看见，否则只会看到「全站没响应」
ipcMain.handle('net:coreStatus', () => ({
  running: !!CORE_RUNNING,
  active: PROXY_ADDR || '',
  error: CORE_ERR || '',
  failedAt: CORE_FAIL_AT || 0,
  port: PROXY_PLAN.port,
}));

// ---------- 源巡检（爬一遍，把还能出内容的站标出来） ----------
const CHECK_PATH = path.join(DATA_DIR, 'site-check.json');
let checking = false;

function readCheck() {
  try {
    const d = JSON.parse(fs.readFileSync(CHECK_PATH, 'utf8'));
    if (!d || !Array.isArray(d.items)) return { time: 0, items: [] };
    return d;
  } catch (e) { return { time: 0, items: [] }; }
}
function writeCheck(d) {
  try { fs.writeFileSync(CHECK_PATH, JSON.stringify(d, null, 1), 'utf8'); } catch (e) { /* ignore */ }
}
function pushCheck(payload) {
  try {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('check:progress', payload);
    }
  } catch (e) { /* ignore */ }
}

// 拿 ac=detail&pg=1 探：能返回条目才算「活着」，光有分类不算
async function checkOne(site) {
  // 走加速的站第一次常常卡在换节点上，失败再补一次，别一次不通就判死
  let lastErr = '';
  for (let tryN = 0; tryN < 2; tryN++) {
    const t0 = Date.now();
    try {
      const res = await cmd(site.api, { ac: 'detail', pg: 1 }, 15000);
      const j = toJson(res);
      const ms = Date.now() - t0;
      if (!j.ok) { lastErr = j.error || '接口没回 JSON'; if (tryN === 0) { await sleep(400); continue; } return { key: site.key, name: site.name, ok: false, ms, count: 0, error: lastErr }; }
      const list = Array.isArray(j.data.list) ? j.data.list : (Array.isArray(j.data.data) ? j.data.data : []);
      if (!list.length && tryN === 0) { await sleep(400); continue; }
      return { key: site.key, name: site.name, ok: list.length > 0, ms, count: list.length, error: list.length ? '' : '接口正常但没内容' };
    } catch (e) {
      lastErr = String(e.message || e).slice(0, 80);
      if (tryN === 0) { await sleep(400); continue; }
      return { key: site.key, name: site.name, ok: false, ms: Date.now() - t0, count: 0, error: lastErr };
    }
  }
  return { key: site.key, name: site.name, ok: false, ms: 0, count: 0, error: lastErr || '不通' };
}

async function runCheck(keys) {
  if (checking) return { ok: false, error: '正在巡检中，等这一遍跑完' };
  checking = true;
  pushCheck({ type: 'start' });
  try {
    const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    // 模块源不是采集接口，用 HTTP 巡检必然判失败，别让它们被当成死源删掉
    let sites = (cfg.sites || []).filter((s) => s && s.api && s.enabled !== false && s.kind !== 'module');
    if (Array.isArray(keys) && keys.length) sites = sites.filter((s) => keys.indexOf(s.key) >= 0);
    const out = [];
    let idx = 0;
    const worker = async () => {
      while (idx < sites.length) {
        const s = sites[idx++];
        const r = await checkOne(s);
        out.push(r);
        pushCheck({ type: 'one', item: r, done: out.length, total: sites.length });
      }
    };
    await Promise.all([0, 1, 2, 3].map(() => worker()));
    const order = {};
    (cfg.sites || []).forEach((s, i) => { order[s.key] = i; });
    out.sort((a, b) => (order[a.key] ?? 99) - (order[b.key] ?? 99));
    const data = { time: Date.now(), total: sites.length, okCount: out.filter((x) => x.ok).length, items: out };
    writeCheck(data);

    // 记健康度；开着自动删除就顺手把长期没内容的源清掉
    const health = trackHealth(out);
    writeHealth(health);
    const dropped = [];
    const dropOn = ((cfg.ui && cfg.ui.autoDrop) || {}).on !== false;
    if (dropOn) {
      for (const s of pickDeadSites(health, (cfg.sites || []).filter((x) => x && x.kind !== 'module'))) {
        const i = (cfg.sites || []).findIndex((x) => x && x.key === s.key);
        if (i < 0) continue;
        cfg.sites.splice(i, 1);
        if (!Array.isArray(cfg.removedSites)) cfg.removedSites = [];
        if (cfg.removedSites.indexOf(s.key) < 0) cfg.removedSites.push(s.key);
        dropped.push({ key: s.key, name: s.name || s.key });
      }
      if (dropped.length) fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
    }
    pushCheck({ type: 'done', data, dropped });
    return Object.assign({ ok: true }, data, { dropped });
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    checking = false;
  }
}

ipcMain.handle('check:get', () => readCheck());
ipcMain.handle('check:run', (_e, { keys } = {}) => runCheck(keys));
ipcMain.handle('check:busy', () => checking);
ipcMain.handle('check:autoSet', (_e, { on }) => {
  try {
    const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    cfg.ui = cfg.ui || {};
    cfg.ui.siteCheck = Object.assign({}, cfg.ui.siteCheck || {}, { auto: !!on });
    fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
    return { ok: true, auto: !!on };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('check:autoGet', () => {
  try {
    const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    const c = (cfg.ui && cfg.ui.siteCheck) || {};
    return { auto: c.auto !== false, last: readCheck().time || 0 };
  } catch (e) { return { auto: true, last: 0 }; }
});

// ---------- 源健康度：连续几轮都没内容，自动删掉 ----------
// 「等几天」和「开几次」两个条件同时满足才删，单靠次数会被一次断网带偏，
// 单靠天数会被一次误判带偏。默认：连续 6 轮没内容 且 最早那轮距今 3 天。
const HEALTH_PATH = path.join(DATA_DIR, 'site-health.json');
const DROP_FAILS = 6;
const DROP_DAYS = 3;

function readHealth() {
  try {
    const d = JSON.parse(fs.readFileSync(HEALTH_PATH, 'utf8'));
    return d && typeof d === 'object' ? d : {};
  } catch (e) { return {}; }
}
function writeHealth(h) {
  try { fs.writeFileSync(HEALTH_PATH, JSON.stringify(h, null, 1), 'utf8'); } catch (e) { /* ignore */ }
}

// 每轮巡检完记一笔：活着就清零，没内容就 +1，并记住第一轮失败的时间
function trackHealth(items) {
  const h = readHealth();
  const now = Date.now();
  for (const it of items || []) {
    if (!it || !it.key) continue;
    const rec = h[it.key] || (h[it.key] = { name: '', api: '', fails: 0, first: 0, last: 0, lastOk: 0 });
    rec.name = it.name || rec.name || it.key;
    rec.last = now;
    if (it.ok) { rec.fails = 0; rec.first = 0; rec.lastOk = now; }
    else { rec.fails = (rec.fails || 0) + 1; if (!rec.first) rec.first = now; }
  }
  return h;
}

// 只负责挑出该删的，不动配置
function pickDeadSites(h, sites) {
  const now = Date.now();
  const out = [];
  for (const s of sites || []) {
    if (!s || !s.key || s.enabled === false) continue;
    const rec = h[s.key];
    if (!rec || (rec.fails || 0) < DROP_FAILS) continue;
    if (now - (rec.first || now) < DROP_DAYS * 86400000) continue;
    out.push(s);
  }
  // 全灭保护：要删的超过一半，多半是你这边断网 / 内核没起，这一轮一律不删
  const alive = (sites || []).filter((s) => s && s.enabled !== false).length;
  if (out.length && out.length > Math.max(2, Math.floor(alive / 2))) return [];
  return out;
}

ipcMain.handle('check:health', () => readHealth());
ipcMain.handle('drop:get', () => {
  try {
    const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    const c = (cfg.ui && cfg.ui.autoDrop) || {};
    return { on: c.on !== false, fails: DROP_FAILS, days: DROP_DAYS };
  } catch (e) { return { on: true, fails: DROP_FAILS, days: DROP_DAYS }; }
});
ipcMain.handle('drop:set', (_e, { on } = {}) => {
  try {
    const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    cfg.ui = cfg.ui || {};
    cfg.ui.autoDrop = Object.assign({}, cfg.ui.autoDrop || {}, { on: !!on });
    fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
    return { ok: true, on: !!on };
  } catch (e) { return { ok: false, error: e.message }; }
});

// ---------- 找源（爬全网公开配置，抽出接口、测通、自动加进来） ----------
const CRAWL_SEED_PATH = path.join(DATA_DIR, 'crawl-seeds.json');
const CRAWL_STATE_PATH = path.join(DATA_DIR, 'crawl-state.json');
const CRAWL_LAST_PATH = path.join(DATA_DIR, 'crawl-found.json');

// 这些是公开可访问的 TVBox 配置 / 接口清单，抓下来再正则在里面捞接口。
// 失效的种子不致命，抓不到就跳过；想加就改 data\crawl-seeds.json。
const CRAWL_SEEDS_DEFAULT = [
  'https://cdn.jsdelivr.net/gh/YuanHsing/freed@master/TVBox/meow.json',
  'https://raw.githubusercontent.com/gaotianliuyun/gao/master/0827.json',
  'https://raw.githubusercontent.com/gaotianliuyun/gao/master/0821.json',
  'https://gcore.jsdelivr.net/gh/gaotianliuyun/gao@master/js.json',
  'https://raw.githubusercontent.com/25175/tvyuan/master/tvbox_multi.json',
  'https://raw.githubusercontent.com/qist/tvbox/master/jsm.json',
  'https://raw.githubusercontent.com/xyq254245/xyqonlinerule/main/XYQTVBox.json',
  'https://gitee.com/let-me-swim/rkp502/raw/master/mao.txt',
  'https://raw.lixi.icu/box/m.json',
  'https://raw.liucn.cc/box/m.json',
  'http://home.jundie.top:81/top98.json',
  'https://cdn.jsdelivr.net/gh/qirenzhidao/tvbox18@main/fan.json',
  'https://cdn.jsdelivr.net/gh/qirenzhidao/tvbox18@main/fongmi.json',
  'https://skepsun.github.io/kototoro-repo-hub/',
  'https://yd.zlinlang.com',
  'https://gitcode.net/ygbh66/test/-/raw/master/tsys.txt',
  'http://fmys.top/fmys.json'
];

const API_RE = /https?:\/\/[^\s"'<>,)\]]+?\/api\.php\/provide\/vod[^\s"'<>,)\]]*/g;

function crawlSeeds() {
  try {
    const a = JSON.parse(fs.readFileSync(CRAWL_SEED_PATH, 'utf8'));
    if (Array.isArray(a) && a.length) return a;
  } catch (e) { /* 首次运行没有，落一份默认 */ }
  try { fs.writeFileSync(CRAWL_SEED_PATH, JSON.stringify(CRAWL_SEEDS_DEFAULT, null, 1), 'utf8'); } catch (e) { /* ignore */ }
  return CRAWL_SEEDS_DEFAULT;
}

function normApi(u) {
  return String(u || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
}

let crawling = false;
function pushCrawl(payload) {
  try {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('crawl:progress', payload);
    }
  } catch (e) { /* ignore */ }
}

async function crawlFetch(url) {
  const r = await httpGet(url, 20000);
  return String(r.body || '');
}

// 站点"品牌"= 主机名去掉 www 和后缀：cj.lziapi.com → lziapi，api.wujinapi.net → wujinapi
// 同一品牌只留一个，避免 http/https、www、/at/xml 这些写法把同一家刷成好几条
function brandOf(api) {
  const host = (String(api).match(/^https?:\/\/(?:www\.)?([^/:]+)/i) || [])[1] || '';
  const parts = host.split('.');
  if (parts.length < 2) return host.toLowerCase();
  return parts[parts.length - 2].toLowerCase();
}

async function runCrawl() {
  if (crawling) return { ok: false, error: '正在找，等这一轮跑完' };
  crawling = true;
  pushCrawl({ type: 'start' });
  try {
    const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    const have = {};
    const haveBrand = {};
    (cfg.sites || []).forEach((s) => {
      if (!s) return;
      if (s.api) { have[normApi(s.api)] = 1; haveBrand[brandOf(s.api)] = s.name || s.key; }
    });

    // 1) 抓种子，抽接口
    const seeds = crawlSeeds();
    const found = {};
    let seedDone = 0;
    const grab = async (seed) => {
      try {
        const txt = await crawlFetch(seed);
        const m = txt.match(API_RE) || [];
        for (const raw of m) {
          const u = normApi(raw);
          if (!u || have[u] || found[u]) continue;
          if (!/^https?:\/\/[^\s/]+\.[a-z]{2,}/i.test(u)) continue;
          if (haveBrand[brandOf(u)]) continue;   // 这家已经有了
          found[u] = 1;
        }
      } catch (e) { /* 这个种子抓不到就跳过 */ }
      seedDone++;
      pushCrawl({ type: 'seed', done: seedDone, total: seeds.length, found: Object.keys(found).length });
    };
    let si = 0;
    await Promise.all([0, 1, 2, 3].map(async () => {
      while (si < seeds.length) {
        const s = seeds[si++];
        await grab(s);
      }
    }));

    // 同一品牌只留第一个（http 排在 https 后面时优先 https）
    const byBrand = {};
    for (const api of Object.keys(found)) {
      const b = brandOf(api);
      if (!byBrand[b]) byBrand[b] = api;
      else if (/^https:/i.test(api) && !/^https:/i.test(byBrand[b])) byBrand[b] = api;
    }
    const cands = Object.keys(byBrand).map((b) => byBrand[b]).slice(0, 90);

    // 2) 逐个测：能返回条目才算可用，顺手记前 8 条片名用来判"内容雷同"
    const added = [];
    let ti = 0;
    const test = async () => {
      while (ti < cands.length) {
        const api = cands[ti++];
        let count = 0;
        let ms = 0;
        let names = [];
        try {
          const t0 = Date.now();
          const res = await cmd(api, { ac: 'detail', pg: 1 }, 12000);
          ms = Date.now() - t0;
          const j = toJson(res);
          if (j.ok) {
            const list = Array.isArray(j.data.list) ? j.data.list : [];
            count = list.length;
            names = list.slice(0, 8).map((x) => String(x.vod_name || '')).filter(Boolean);
          }
        } catch (e) { count = 0; }
        if (count > 0) {
          const host = (api.match(/^https?:\/\/(?:www\.)?([^/:]+)/i) || [])[1] || '未知';
          added.push({ api, name: brandOf(api) + '资源', count, ms, host, names, dupOf: '' });
        }
        pushCrawl({ type: 'test', done: ti, total: cands.length, passed: added.length });
      }
    };
    await Promise.all([0, 1, 2, 3].map(() => test()));

    // 本轮新站之间内容雷同的：收录规则是「有重复就不收」，所以直接丢掉，不再列表给用户看
    // （以前只打个「与 X 雷同」的标，用户还得自己一个个点移除）
    for (let i = 0; i < added.length; i++) {
      for (let j = 0; j < i; j++) {
        const a = added[i].names;
        const b = added[j].names;
        if (!a.length || !b.length) continue;
        const inter = a.filter((x) => b.indexOf(x) >= 0).length;
        const minN = Math.min(a.length, b.length);
        if (inter >= 3 || (minN && inter / minN >= 0.6)) { added[i].dupOf = added[j].name; break; }
      }
    }
    const dupCount = added.filter((a) => a.dupOf).length;
    added = added.filter((a) => !a.dupOf);
    added.forEach((a) => { delete a.names; });
    if (dupCount) pushCrawl({ type: 'skip', dup: dupCount });

    // 3) 可用的直接写进站点清单
    const usedKeys = {};
    (cfg.sites || []).forEach((s) => { if (s && s.key) usedKeys[s.key] = 1; });
    for (const a of added) {
      const base = 'cw_' + a.host.replace(/[^a-z0-9]/gi, '').slice(0, 16).toLowerCase();
      let key = base;
      let n = 2;
      while (usedKeys[key]) key = base + '_' + (n++);
      usedKeys[key] = 1;
      cfg.sites.push({ key, name: a.name, api: a.api, enabled: true, searchable: true });
      a.key = key;
    }
    if (added.length) fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2), 'utf8');

    const data = { time: Date.now(), seeds: seeds.length, found: cands.length, added };
    try { fs.writeFileSync(CRAWL_LAST_PATH, JSON.stringify(data, null, 1), 'utf8'); } catch (e) { /* ignore */ }
    try { fs.writeFileSync(CRAWL_STATE_PATH, JSON.stringify({ last: Date.now() }), 'utf8'); } catch (e) { /* ignore */ }
    pushCrawl({ type: 'done', data });
    return Object.assign({ ok: true }, data);
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    crawling = false;
  }
}

ipcMain.handle('crawl:run', () => runCrawl());
ipcMain.handle('crawl:busy', () => crawling);
ipcMain.handle('crawl:last', () => {
  try { return JSON.parse(fs.readFileSync(CRAWL_LAST_PATH, 'utf8')); } catch (e) { return { time: 0, added: [], seeds: 0, found: 0 }; }
});
ipcMain.handle('crawl:seeds', () => crawlSeeds());

// 用 curl 走给定代理打两个地址，把状态码和耗时直接报出来
ipcMain.handle('net:proxyTest', async (_e, { addr }) => {
  let proxy = String(addr || '').trim();
  if (!proxy) {
    const p = readProxyPlan();
    if (p.mode === 'builtin') {
      if (!CORE_RUNNING) { try { await startCore(); } catch (e) { return { ok: false, error: e.message, results: [] }; } }
      proxy = 'socks5h://127.0.0.1:' + p.port;
    } else proxy = p.addr;
  }
  if (!proxy) return { ok: false, error: '先填代理地址，或打开内置加速' };
  const targets = [
    { name: 'Google 204', url: 'https://www.gstatic.com/generate_204' },
    { name: '被墙资源站', url: 'https://ikunzyapi.com/api.php/provide/vod/?ac=list' },
  ];
  const out = [];
  for (const t of targets) {
    const t0 = Date.now();
    try {
      const r = await curlGet(t.url, 12000, proxy);
      out.push({ name: t.name, status: r.status, ms: Date.now() - t0 });
    } catch (e) {
      out.push({ name: t.name, error: e.message, ms: Date.now() - t0 });
    }
  }
  const good = out.some((x) => x.status && x.status < 400);
  return { ok: good, results: out, proxy };
});

ipcMain.handle('cms:detail', async (_e, req) => {
  const q = req || {};
  const mid = moduleIdOf(q);
  if (mid) {
    try {
      const raw = await MOD_POOL.request('detailRaw', { moduleId: mid, sourceId: q.id }, 60000);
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
  const sites = (cfg.sites || []).filter((s) => s.enabled !== false && s.api);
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

// ---------- 配置快照（防硬盘挂了丢站点、丢线路） ----------
// 只备「重建不出来」的东西：站点接口表、代理订阅、模块状态、本机预置站点。
// 封面缓存、演员索引、GeoIP 数据都能重新生成，不往里塞，否则一份就几十 MB。
const SNAP_DIR = path.join(DATA_DIR, 'snapshots');
const SNAP_FILES = ['config.json', 'site-health.json', 'site-check.json', 'crawl-seeds.json',
  'crawl-found.json', 'crawl-state.json', 'build.json'];
const SNAP_DIRS = ['modstate', 'modules'];
const SNAP_CORE_FILES = ['config.yaml', 'sub.yaml'];
const SNAP_EXTRA = [path.join(__dirname, 'sites.local.json')];
const SNAP_KEEP_LOCAL = 12;
const SNAP_KEEP_MIRROR = 6;

function snapStamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}
function snapCopyFile(a, b) {
  try { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(a, b); return true; } catch (e) { return false; }
}
function snapCopyDir(src, dst) {
  let n = 0;
  try {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, e.name), d = path.join(dst, e.name);
      if (e.isDirectory()) n += snapCopyDir(s, d);
      else if (snapCopyFile(s, d)) n += 1;
    }
  } catch (err) { /* 单个文件被占用就跳过，别整份快照失败 */ }
  return n;
}
// 镜像要落到「另一块盘」才有意义：本体在 E 盘，就优先 H / D / F / C
function snapMirrorRoot() {
  for (const root of ['H:\\', 'D:\\', 'F:\\', 'C:\\']) {
    try { if (fs.existsSync(root)) return path.join(root, '葵花播放器备份'); } catch (e) { /* ignore */ }
  }
  return '';
}
function snapPrune(root, keep) {
  try {
    const names = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
    for (const name of names.slice(keep)) {
      try { fs.rmSync(path.join(root, name), { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
  } catch (e) { /* ignore */ }
}
function makeSnapshot(tag) {
  const id = (tag ? tag + '-' : '') + snapStamp(new Date());
  const dir = path.join(SNAP_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  let files = 0, bytes = 0;
  for (const f of SNAP_FILES) {
    const s = path.join(DATA_DIR, f);
    if (fs.existsSync(s) && snapCopyFile(s, path.join(dir, f))) {
      files += 1;
      try { bytes += fs.statSync(s).size; } catch (e) { /* ignore */ }
    }
  }
  for (const d of SNAP_DIRS) {
    const s = path.join(DATA_DIR, d);
    if (fs.existsSync(s)) files += snapCopyDir(s, path.join(dir, d));
  }
  for (const f of SNAP_CORE_FILES) {
    const s = path.join(DATA_DIR, 'core', f);
    if (fs.existsSync(s) && snapCopyFile(s, path.join(dir, 'core', f))) {
      files += 1;
      try { bytes += fs.statSync(s).size; } catch (e) { /* ignore */ }
    }
  }
  for (const s of SNAP_EXTRA) {
    if (fs.existsSync(s) && snapCopyFile(s, path.join(dir, 'src', path.basename(s)))) files += 1;
  }
  const b = readBuild();
  const meta = { id, at: nowLocal(), version: b.version || '', sha: b.sha || '', files, bytes };
  try { fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(meta, null, 2), 'utf8'); } catch (e) { /* ignore */ }
  snapPrune(SNAP_DIR, SNAP_KEEP_LOCAL);
  // 硬盘真挂了，本体这份也一起没，所以再往别的盘写一份
  let mirror = '';
  const mr = snapMirrorRoot();
  if (mr) {
    try {
      const md = path.join(mr, id);
      fs.mkdirSync(md, { recursive: true });
      snapCopyDir(dir, md);
      snapPrune(mr, SNAP_KEEP_MIRROR);
      mirror = md;
    } catch (e) { mirror = ''; }
  }
  return { ok: true, id, path: dir, mirror, files, bytes };
}
function listSnapshots() {
  const out = [];
  try {
    const names = fs.readdirSync(SNAP_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
    for (const n of names) {
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(path.join(SNAP_DIR, n, 'manifest.json'), 'utf8')); } catch (e) { /* ignore */ }
      out.push({ id: n, at: meta.at || '', version: meta.version || '', files: meta.files || 0, bytes: meta.bytes || 0 });
    }
  } catch (e) { /* 没有目录就是空的 */ }
  return out;
}
function restoreSnapshot(id) {
  const src = path.join(SNAP_DIR, id);
  if (!id || !fs.existsSync(src)) return { ok: false, error: '找不到这份快照' };
  const safe = String(id).replace(/[^0-9A-Za-z\-]/g, '');
  if (safe !== id) return { ok: false, error: '快照名不对' };
  makeSnapshot('before-restore');   // 先把当前状态存一份，恢复错了还能退回来
  let n = 0;
  for (const f of SNAP_FILES) {
    const s = path.join(src, f);
    if (fs.existsSync(s) && snapCopyFile(s, path.join(DATA_DIR, f))) n += 1;
  }
  for (const d of SNAP_DIRS) {
    const s = path.join(src, d);
    if (fs.existsSync(s)) n += snapCopyDir(s, path.join(DATA_DIR, d));
  }
  for (const f of SNAP_CORE_FILES) {
    const s = path.join(src, 'core', f);
    if (fs.existsSync(s) && snapCopyFile(s, path.join(DATA_DIR, 'core', f))) n += 1;
  }
  const ss = path.join(src, 'src', 'sites.local.json');
  if (fs.existsSync(ss) && snapCopyFile(ss, path.join(__dirname, 'sites.local.json'))) n += 1;
  return { ok: true, files: n };
}
// 每天第一次开机自动留一份；一天只做一次，不做成每启动一次写一堆
function autoSnapshot() {
  const today = snapStamp(new Date()).slice(0, 8);
  const items = listSnapshots();
  if (items.some((s) => s.id.replace(/^before-restore-/, '').slice(0, 8) === today)) return;
  try { makeSnapshot(''); } catch (e) { /* ignore */ }
}

ipcMain.handle('snap:make', () => {
  try { return makeSnapshot(''); } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('snap:list', () => ({ ok: true, dir: SNAP_DIR, mirror: snapMirrorRoot(), items: listSnapshots() }));
ipcMain.handle('snap:restore', (_e, req) => {
  try { return restoreSnapshot((req || {}).id); } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('snap:open', () => {
  try { require('electron').shell.openPath(SNAP_DIR); return { ok: true, dir: SNAP_DIR }; } catch (e) { return { ok: false, error: e.message }; }
});
// 设置页底部那行「配置目录 / 版本」：preload 一直有 app:info，但主进程这边从来没注册过，
// 于是这一行一直是空的（unhandled）。顺手补上。
ipcMain.handle('app:info', () => {
  let ver = '';
  try { ver = readBuild().version || ''; } catch (e) { /* ignore */ }
  if (!ver) { try { ver = require(path.join(__dirname, '..', 'package.json')).version || ''; } catch (e) { /* ignore */ } }
  return { version: ver, dataDir: DATA_DIR, exeDir };
});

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

// 版本号比较：1.2.10 大于 1.2.9，别用字符串比
function cmpVer(a, b) {
  const pa = String(a || '').split(/[^\d]+/).filter((x) => x !== '').map(Number);
  const pb = String(b || '').split(/[^\d]+/).filter((x) => x !== '').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

ipcMain.handle('gh:check', async () => {
  const g = ghCfg();
  try {
    const p = UPD.parseRepo(g.repo);
    if (!p) throw new Error('仓库地址格式不对，应形如 https://github.com/用户名/仓库名');
    const c = await UPD.fetchCommit({ owner: p.owner, repo: p.repo, branch: g.branch, token: g.token });
    const local = readBuild();
    // 以前只要 git sha 不一样就喊「有新版本」。可本地常常是「源码已经改成这一版、只是 build.json 里的 sha
    // 还是上一条提交」，于是自己刚发完版重启就弹升级。现在以版本号为准：远端 pkg 的版本比本地新才算。
    let packVer = '';
    try {
      const pack = await UPD.fetchPack({ owner: p.owner, repo: p.repo, branch: g.branch, token: g.token });
      if (pack && pack.version) packVer = String(pack.version);
    } catch (e) { /* 拿不到包信息就退回老办法 */ }
    const localVer = String(local.version || '');
    const hasUpdate = (packVer && localVer)
      ? cmpVer(packVer, localVer) > 0
      : (!!c.sha && c.sha.slice(0, 7) !== String(local.sha || '').slice(0, 7));
    return { ok: true, remoteSha: c.sha, remoteVersion: packVer, localVersion: localVer, date: c.date, message: c.message, localSha: local.sha || '', localTime: local.time || '', hasUpdate, repoName: p.owner + '/' + p.repo };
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
    title: app.isPackaged ? '葵花播放器' : '葵花播放器 演示',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 未打包（工程版/演示版）时带上这个参数，界面右上角会显示「演示」标；
      // 打包出来的正式版 search 为空，看不到任何演示字样。
      additionalArguments: app.isPackaged ? [] : ['--kh-demo'],
    },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (!app.isPackaged) win.setTitle('葵花播放器 演示');
  return win;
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

/* 封面缓存清理：落盘没有上限的话会一直涨（实测 6500 张 587MB，全堆在 data 目录）。
   策略是超过 400MB 就按「最后使用时间」从旧到新删，砍到 300MB 为止；文件数超过 12000 也一样。
   读命中时会摸一下 mtime，所以常用的封面不会被清掉，被删的是很久没出现过的片子。 */
const PIC_CACHE_MAX_MB = 400;
const PIC_CACHE_KEEP_MB = 300;
const PIC_CACHE_MAX_FILES = 12000;
let _picPruneAt = 0;
function prunePicCache(force) {
  const now = Date.now();
  if (!force && now - _picPruneAt < 5 * 60 * 1000) return;   // 五分钟最多扫一次
  _picPruneAt = now;
  let list;
  try { list = fs.readdirSync(PIC_CACHE); } catch (e) { return; }
  let total = 0;
  const items = [];
  for (const name of list) {
    const fp = path.join(PIC_CACHE, name);
    try {
      const st = fs.statSync(fp);
      if (!st.isFile()) continue;
      total += st.size;
      items.push({ fp, size: st.size, at: st.mtimeMs });
    } catch (e) { /* 并发删掉了就算了 */ }
  }
  const overSize = total > PIC_CACHE_MAX_MB * 1024 * 1024;
  const overCount = items.length > PIC_CACHE_MAX_FILES;
  if (!overSize && !overCount) return;
  items.sort((a, b) => a.at - b.at);
  let freed = 0;
  let left = items.length;
  for (const it of items) {
    if (total - freed <= PIC_CACHE_KEEP_MB * 1024 * 1024 && left <= PIC_CACHE_MAX_FILES) break;
    try { fs.unlinkSync(it.fp); freed += it.size; left -= 1; } catch (e) { /* ignore */ }
  }
}

function picKey(u) {
  // 前面那版把笔盒那种 .txt 封面只解了开头 4096 字节，存下的是半张残图（约 4KB）。
  // 换一个前缀，让那些坏缓存自然失效，不用去目录里一个个配对删除。
  return 'k2_' + require('crypto').createHash('md5').update(u).digest('hex');
}
function picMime(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf.length > 3 && buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf.length > 12 && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return '';
}

/* 卡片封面显示宽度只有 152px，可采集站给的原图常常是 1000px 往上、单张 1~4MB。
   原图直接落盘有三个代价：占磁盘、每次读出来转 base64 撑大三分之一塞进 IPC、渲染层还要解码一张巨图。
   下载完就在主进程里缩到卡片够用的尺寸再存，一张从几百 KB 降到二三十 KB，后面每次进分类都是秒出。
   缩不动（图本身小、或者格式解不了）就原样存，不改坏。 */
const THUMB_W = 264;
const THUMB_H = 380;
function picShrink(buf) {
  try {
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) {
      const { width, height } = img.getSize();
      if (width > THUMB_W + 40 && height > 100) {
        const scale = Math.max(THUMB_W / width, THUMB_H / height);
        const nw = Math.max(THUMB_W, Math.round(width * scale));
        const nh = Math.max(THUMB_H, Math.round(height * scale));
        const out = img.resize({ width: nw, height: nh, quality: 'good' }).toJPEG(82);
        if (out && out.length && out.length < buf.length) return out;
      }
    }
  } catch (e) { /* 交给原图 */ }
  return null;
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
      // 部分图床（比如 mtzy2）单张要 5 秒以上，7 秒死线会把它整排判死、卡片只能显示占位块。
      // 放宽到 12 秒；真挂住的连接还有渲染层 20 秒的兜底，不会无限等。
      timeout: 12000,
      agent: agentFor(new URL(u).protocol),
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

/* 有的站点（笔盒这类）不直接给图：封面是一个 .txt，整段文本的前 4096 字节逐字节异或 0x12，
   解出来是一行 “data:image/xxx;base64,...” 或者一个图片地址，站点前端自己转 blob 才显示。
   所以浏览器能看到图，我们直连只看到乱码。这里照它同一套办法拆开；拆出来还是地址就再抓一层。 */
const COVER_XOR = 0x12;
async function coverUnwrap(buf, depth) {
  if (!buf || !buf.length || depth > 1) return null;
  // 只把开头 4096 字节翻回来，后面本来就是明文的 base64/地址，整段一起当文本看
  const out = Buffer.from(buf);
  const mask = Math.min(4096, out.length);
  for (let i = 0; i < mask; i += 1) out[i] ^= COVER_XOR;
  const text = out.toString('utf8');
  const at = text.search(/;base64,/i);
  if (at > 0) {
    let b64 = text.slice(at + 8);
    const cut = b64.search(/[^A-Za-z0-9+/=_-]/);
    if (cut >= 0) b64 = b64.slice(0, cut);
    const raw = Buffer.from(b64.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (raw.length && picMime(raw)) return raw;
  }
  const link = text.match(/https?:\/\/[^\s"'<>)\],;]+/);
  if (!link) return null;
  const next = await picFetch(link[0], 0);
  if (!next || !next.length) return null;
  if (picMime(next)) return next;
  return await coverUnwrap(next, depth + 1);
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

async function picGetOne(u) {
  const key = picKey(u);
  const file = path.join(PIC_CACHE, key);
  // 1) 本地已经有就直接用
  try {
    let buf = fs.readFileSync(file);
    let mime = picMime(buf);
    if (buf.length && mime) {
      // 摸一下时间，清理时按「最后使用」排序，常看的封面不会被砍掉
      try { const t = new Date(); fs.utimesSync(file, t, t); } catch (e) { /* ignore */ }
      // 老缓存里存的是原图（实测最大 4MB），读到就顺手压一次并写回，之后这张就是小图
      if (buf.length > 180 * 1024) {
        const small = picShrink(buf);
        if (small) {
          try { fs.writeFileSync(file, small); } catch (e) { /* ignore */ }
          buf = small; mime = 'image/jpeg';
        }
      }
      return 'data:' + mime + ';base64,' + buf.toString('base64');
    }
  } catch (e) { /* 没缓存，继续下载 */ }
  // 2) 下载，失败再给一次机会（图床偶尔单个对象抽风）
  let buf = await picFetch(u, 0);
  if (!buf || !buf.length) {
    await new Promise((r) => setTimeout(r, 1200));
    buf = await picFetch(u, 0);
  }
  if (!buf || !buf.length) return null;
  if (!picMime(buf)) buf = await coverUnwrap(buf, 0);
  if (!buf || !buf.length || !picMime(buf)) return null;
  // 存压缩图；压不动就存原图
  const small = picShrink(buf);
  const save = small || buf;
  const smime = small ? 'image/jpeg' : picMime(buf);
  try { fs.writeFileSync(file, save); prunePicCache(false); } catch (e) { /* ignore */ }
  return 'data:' + smime + ';base64,' + save.toString('base64');
}

/* 老缓存都是原图，靠「读到才压」得等用户滚到那一屏。这里每次启动在后台慢慢压一批，
   一次 450 张、每张之间歇 15ms，不抢界面和下载的 CPU。压过的下次就不用再压。 */
function shrinkOldCache(limit) {
  let names;
  try { names = fs.readdirSync(PIC_CACHE); } catch (e) { return; }
  let done = 0;
  const tick = () => {
    if (done >= limit) return;
    const name = names.shift();
    if (!name) return;
    try {
      const fp = path.join(PIC_CACHE, name);
      const st = fs.statSync(fp);
      if (st.size > 180 * 1024) {
        const buf = fs.readFileSync(fp);
        if (picMime(buf)) {
          const small = picShrink(buf);
          if (small) { fs.writeFileSync(fp, small); done += 1; }
        }
      }
    } catch (e) { /* ignore */ }
    setTimeout(tick, 15);
  };
  setTimeout(tick, 300);
}

app.whenReady().then(() => {
  // 模块在窗口起来之前先就位：目录空就尝试从本机 guoapp 拷一份，然后再建主窗口
  try { bootstrapModules(); } catch (e) { console.log('bootstrapModules: ' + e.message); }
  // 手上有历史包袱（实测 587MB），启动后先悄悄瘦一次；延迟到界面跑起来再干
  setTimeout(() => {
    try { prunePicCache(true); } catch (e) { /* ignore */ }
    try { shrinkOldCache(450); } catch (e) { /* ignore */ }
  }, 25000);
  // 每天第一次开机自动留一份配置快照，排在图片瘦身之后，不去抢启动那几秒
  setTimeout(() => { try { autoSnapshot(); } catch (e) { /* ignore */ } }, 40000);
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
  // 开了内置加速就跟着播放器一起起，退出播放器一起关，不用另开代理软件
  try { reloadProxy(); } catch (e) { /* ignore */ }
  // 开着就爬一遍：等内核起好、首屏画完再跑，别抢带宽；6 小时内跑过的跳过
  setTimeout(() => {
    try {
      const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
      const c = (cfg.ui && cfg.ui.siteCheck) || {};
      if (c.auto === false) return;
      const last = readCheck().time || 0;
      if (Date.now() - last < 6 * 3600 * 1000) return;
      runCheck().catch(() => {});
    } catch (e) { /* ignore */ }
  }, 40000);
  // 找源也顺手跑一次：一天最多一轮，捞到新的可用源就自动加（不用你管）
  setTimeout(() => {
    try {
      const st = JSON.parse(fs.readFileSync(CRAWL_STATE_PATH, 'utf8'));
      if (st && st.last && Date.now() - st.last < 24 * 3600 * 1000) return;
    } catch (e) { /* 没跑过就照跑 */ }
    runCrawl().catch(() => {});
  }, 75000);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => { stopCore(); });

app.on('window-all-closed', () => {
  try { MOD_POOL.stop(); } catch (e) { /* ignore */ }
  if (process.platform !== 'darwin') app.quit();
});


