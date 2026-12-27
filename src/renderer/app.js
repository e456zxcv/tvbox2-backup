/* TVBox 2 渲染层 */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

let toastTimer = null;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
function setStatus(s) { $('#status').textContent = s; }

// 模块给的分集是占位地址（tvb2mod://章节id），播放前回主进程让模块现算一次真链
const MOD_SCHEME = 'tvb2mod://';

/* ---------------- 分类规则 ---------------- */
const SKIP = /(解说|演员|明星|资讯|新闻|预告|花絮|福利|片花|榜单|未分类|专题)/;
const BUCKETS = [
  { name: '福利', re: /伦理|写真|三级|里番|成人|情色/ },
  { name: '电影', re: /电影|影院/ },
  { name: '电视剧', re: /电视剧|连续剧|电视|剧集|国产剧|美剧|韩剧|日剧|港剧|台剧|泰剧/ },
  { name: '动漫', re: /动漫|动画|番剧|漫画|漫剧/ },
  { name: '短剧', re: /短剧|微剧|竖屏/ },
  { name: '纪录片', re: /纪录|记录|纪实/ },
  { name: '综艺', re: /综艺|真人秀|脱口秀/ },
  { name: '体育', re: /体育|赛事|足球|篮球|台球/ },
  { name: '少儿', re: /少儿|儿童|亲子|幼教|益智/ },
];
const ORDER = ['电影', '福利', '私享', '暗格', '电视剧', '动漫', '综艺', '纪录片', '短剧', '体育', '少儿'];
const SUBS = {
  电影: [
    { name: '动作', re: /动作/ }, { name: '喜剧', re: /喜剧/ }, { name: '爱情', re: /爱情|言情/ },
    { name: '科幻', re: /科幻/ }, { name: '恐怖', re: /恐怖|惊悚/ }, { name: '剧情', re: /剧情/ },
    { name: '战争', re: /战争/ }, { name: '犯罪', re: /犯罪/ }, { name: '悬疑', re: /悬疑/ },
    { name: '动画', re: /动画|动漫/ }, { name: '古装', re: /古装|武侠/ },
  ],
  福利: [
    { name: '最新福利', re: /最新|新片/ },
    { name: '港台', re: /^港台|香港|港产|台湾|臺灣|澳门|澳門|三级/ },
    { name: '日本', re: /^日本|^日韩|日本伦理/ },
    { name: '韩国', re: /^韩国|韓國|韩国伦理/ },
    { name: '菲律宾', re: /菲律宾|菲利兵|菲律賓|菲国/ },
    { name: '东南亚', re: /东南亚|泰国|越南|新马|印尼|新加坡/ },
    { name: '欧美', re: /^西方|^欧美/ },
    { name: '经典老片', re: /经典老片/ },
    { name: '经典老片·日本', re: /^经典老片·日本$/ }, { name: '经典老片·欧美', re: /^经典老片·欧美$/ },
    { name: '经典老片·港台', re: /^经典老片·港台$/ },
    { name: '1970年前', re: /^196\d|^1970/ }, { name: '1970年代', re: /^197[1-9]|^1980/ },
    { name: '1980年代', re: /^198[1-9]|^1990/ }, { name: '1990年代', re: /^199[1-9]|^2000/ },
    { name: '2000年代', re: /^200[1-9]|^2010$/ }, { name: '2010年代', re: /^201[1-9]|^2020$/ },
    { name: '2020年代', re: /^202[1-9]|^2030$/ },
    { name: '写真热舞', re: /^写真|热舞|图集/ }, { name: '里番动漫', re: /^里番|成人动漫/ },
    { name: '其他福利', re: /伦理|三级/ },
  ],
  电视剧: [
    { name: '国产', re: /国产|大陆/ }, { name: '香港', re: /香港|港澳|港剧/ }, { name: '台湾', re: /台湾|台剧/ },
    { name: '韩国', re: /韩国|韩剧/ }, { name: '日本', re: /日本|日剧/ }, { name: '欧美', re: /欧美|美剧/ },
    { name: '泰国', re: /泰国|泰剧/ }, { name: '海外', re: /海外|其他/ },
  ],
  动漫: [
    { name: '国产', re: /国产|中国/ }, { name: '日本', re: /日本|日韩/ }, { name: '欧美', re: /欧美/ },
    { name: '港台', re: /港台/ }, { name: '动画片', re: /动画片/ },
  ],
  短剧: [
    { name: '擦边短剧', re: /擦边/ }, { name: '古装仙侠', re: /古装|仙侠/ }, { name: '现代都市', re: /现代|都市/ },
    { name: '穿越年代', re: /穿越|年代/ }, { name: '反转爽剧', re: /反转|爽剧/ }, { name: '脑洞悬疑', re: /脑洞|悬疑/ },
  ],
  综艺: [{ name: '大陆', re: /大陆|国产/ }, { name: '港台', re: /港台/ }, { name: '日韩', re: /日韩/ }, { name: '欧美', re: /欧美/ }],
  体育: [{ name: '足球', re: /足球/ }, { name: '篮球', re: /篮球/ }, { name: '网球', re: /网球/ }, { name: '台球', re: /台球|斯诺克/ }, { name: '其他', re: /其他|综合/ }],
  纪录片: [{ name: '纪录片', re: /纪录|记录|纪实/ }],
  少儿: [{ name: '少儿', re: /少儿|儿童|亲子/ }],
};

// 类型细分：源站的分类太粗（电影基本只有「动作片/喜剧片/爱情片」，电视剧只按地区，
// 动漫只有「国产/日本」），所以这一类改成扫整个大类的条目，再拿条目自带的「类型」
// 和片名判断，比依赖站点分类覆盖面更全。名字和上面 SUBS 重名的，以这里的规则为准。
const GENRE = {
  电影: [
    { name: '动作', re: /动作|武打|功夫|枪战|武侠/ },
    { name: '喜剧', re: /喜剧|搞笑|无厘头/ },
    { name: '爱情', re: /爱情|言情|恋爱|浪漫/ },
    { name: '犯罪', re: /犯罪|黑帮|警匪|罪案|杀手|劫|缉毒|诈骗/ },
    { name: '悬疑', re: /悬疑|推理|侦探|谜|惊悚/ },
    { name: '科幻', re: /科幻|未来|星球|太空|宇宙|机器/ },
    { name: '恐怖', re: /恐怖|鬼|灵异|丧尸|驱魔/ },
    { name: '战争', re: /战争|抗战|军事|二战|战役|狙击/ },
    { name: '古装', re: /古装|历史|宫廷|江湖/ },
    { name: '剧情', re: /剧情|文艺|传记|文艺片/ },
    { name: '动画', re: /动画|动漫/ },
  ],
  电视剧: [
    // 「历史」不算古装：带历史标签的往往是抗战、年代剧，实测会混进来
    { name: '古装', re: /古装|宫廷|宫斗|武侠|仙侠|朝代|穿越|江湖/, no: /抗日|抗战|谍战|现代|都市|年代/ },
    { name: '现代', re: /现代|都市|职场|商战|生活|家庭|青春|校园|情感/, no: /古装|宫廷|武侠|仙侠|年代/ },
    { name: '悬疑', re: /悬疑|推理|侦探|罪案|谍战|迷雾/ },
    { name: '犯罪', re: /犯罪|警匪|刑侦|缉毒|黑帮|反腐/ },
    { name: '爱情', re: /爱情|言情|甜宠|恋|婚/ },
    { name: '战争', re: /战争|抗战|军事|年代|革命/ },
    { name: '喜剧', re: /喜剧|搞笑|情景|轻喜/ },
    { name: '科幻', re: /科幻|奇幻|玄幻|未来/ },
  ],
  动漫: [
    { name: '热血', re: /热血|战斗|格斗|冒险|王道/ },
    { name: '恋爱', re: /恋爱|爱情|后宫|少女|纯爱/ },
    { name: '搞笑', re: /搞笑|喜剧|日常|沙雕/ },
    { name: '科幻', re: /科幻|机甲|未来|赛博|宇宙/ },
    { name: '奇幻', re: /奇幻|魔法|异世界|转生|仙侠|神魔/ },
    { name: '悬疑', re: /悬疑|推理|惊悚|恐怖|犯罪/ },
    { name: '国漫', re: /国漫|国产|中国/ },
    { name: '剧场版', re: /剧场版|电影版|OVA|OAD|特别篇|番外/i },
  ],
};

function genreOf(bucket, sub) {
  const list = GENRE[bucket];
  if (!list) return null;
  return list.find((g) => g.name === sub) || null;
}

// 福利按地区筛：源站只有"港台三级/西方伦理/日本伦理"这类粗分类，
// 更细的地区只能靠影片的 vod_area 字段自己过滤。
// 2026-12 按 347 条实测分布重排：日韩拆开（韩 97 / 日 85）、台湾并进港台、菲律宾单列（78）
const ETH_AREA = {
  '港台': /香港|臺灣|台湾|港台|港产|澳门|澳門/,
  '日本': /日本/,
  '韩国': /韩国|韓國/,
  '菲律宾': /菲律宾|菲律賓|菲利兵|菲国/,
  '东南亚': /泰国|泰國|越南|印尼|印度尼西亚|新加坡|马来|缅甸|柬埔寨|老挝/,
  '欧美': /美国|法国|英国|德国|意大利|西班牙|葡萄牙|荷兰|比利时|丹麦|瑞典|挪威|芬兰|瑞士|奥地利|加拿大|澳大利亚|新西兰|巴西|墨西哥|阿根廷|波兰|捷克|匈牙利|俄罗斯|西德|欧洲/,
};

// 福利再按年代筛。一段 = 前一个十年+1 到本十年（「2000年代」= 2001–2010），跟用户口径一致。
// 站里 vod_year 有一半是空的，所以只做年代段，别切到单年
const ETH_ERA = {
  // 大汇总：1990 年（含）以前的全部收进来，等于「1970年前 + 1970年代 + 1980年代」三段合一
  '经典老片': { max: 1990 },
  '1970年前': { max: 1970 },
  '1970年代': { min: 1971, max: 1980 },
  '1980年代': { min: 1981, max: 1990 },
  '1990年代': { min: 1991, max: 2000 },
  '2000年代': { min: 2001, max: 2010 },
  '2010年代': { min: 2011, max: 2020 },
  '2020年代': { min: 2021, max: 2030 },
};

// 经典老片再按地区拆：1990 年及以前 且 地区命中。两个条件同时成立才算
const ETH_ERA_AREA = {
  '经典老片·日本': { max: 1990, area: '日本' },
  '经典老片·欧美': { max: 1990, area: '欧美' },
  '经典老片·港台': { max: 1990, area: '港台' },
};

const LATEST_ETH = '最新福利';
const ETH_TYPE_RE = /伦理|三级|情色|成人|艳情/;
const MOVIE_TYPE_RE = /电影|片/;
const NOT_MOVIE_RE = /剧|综艺|漫剧|短剧|纪录|记录|解说|体育|少儿|写真|里番|动画|动漫|成人|伦理|三级/;
function isMovieType(tn) {
  const s = String(tn || '').trim();
  if (!s) return false;
  return MOVIE_TYPE_RE.test(s) && !NOT_MOVIE_RE.test(s);
}

function bucketOf(name) {
  if (!name || SKIP.test(name)) return null;
  for (const b of BUCKETS) if (b.re.test(name)) return b.name;
  return null;
}
function subOf(bucket, leafName) {
  for (const s of (SUBS[bucket] || [])) if (s.re.test(leafName)) return s.name;
  return leafName;
}
function ancestry(leaf, byId) {
  const chain = [];
  let cur = leaf;
  for (let d = 0; cur && d < 8; d++) {
    chain.push(cur);
    if (String(cur.pid) === '0') break;
    cur = byId.get(String(cur.pid));
  }
  return chain;
}
/* forceBucket / forceSub：某些站的分类名（自拍偷拍、制服丝袜之类）不属于本程序的任何大类，
   靠名字认不出来。站点配置里写 forceBucket 就把它的分类整包塞进指定大类，
   写 forceSub 还能统一归到某个子分类下面，免得一次冒出几十个 chip。 */
function collectLeaves(classes, forceBucket, forceSub, dropTypes) {
  const byId = new Map(classes.map((c) => [c.id, c]));
  const parents = new Set(classes.filter((c) => String(c.pid) !== '0').map((c) => c.pid));
  const out = [];
  for (const leaf of classes) {
    if (!leaf.id || !leaf.name) continue;
    if (parents.has(leaf.id)) continue;
    // dropTypes：站点里有些分类是空壳（能列出来，但一条内容都没有），条目里写名字就能直接剔掉
    if (dropTypes && dropTypes.indexOf(String(leaf.name).trim()) >= 0) continue;
    const chain = ancestry(leaf, byId);
    if (chain.some((c) => SKIP.test(c.name))) continue;
    let bucket = forceBucket || null;
    if (!bucket) for (const c of chain) { const b = bucketOf(c.name); if (b) { bucket = b; break; } }
    if (!bucket) continue;
    out.push({ id: leaf.id, bucket, sub: forceSub || subOf(bucket, leaf.name) });
  }
  return out;
}

/* ---------------- 状态 ---------------- */
const S = {
  cfg: null,
  catesOk: {},      // siteKey -> {ok, classes, ms, error}
  cats: null,       // bucket -> {subs: Map(sub -> Map(siteKey -> [typeId])), sites: Set}
  view: 'home',
  list: null,       // 当前分类列表状态
  search: null,
  player: null,
  nav: [],          // 浏览历史栈（返回上一页用）
  health: {},       // siteKey -> {ok, ms, fails, ts}：上次响应速度，用来排顺序/跳过死站
};
loadHealth();
// 屏蔽开启时，挂在「福利 / 私享 / 暗格」下的源一律不参与聚合、搜索和首页——它们是成人站的来路
// （以前只是把入口藏起来，站点还在照常被搜，所以体育里的 UFC 一搜就把成人片带出来了）
const HIDDEN_BUCKETS = ['福利', '私享', '暗格'];
const siteHidden = (s) => !!(s && adultModeOn() && HIDDEN_BUCKETS.indexOf(s.forceBucket) >= 0);
/* 收录规则：同一个源只留一个入口。
   采集圈里同一套片库经常挂好几个域名——实测 丫丫 / 闪电 / 牛牛 / 最大资源·新 / 快车，
   三页片名 97~100% 重合、分类完全一样；豪华 / 红牛 / 速播 / 急速 也是同一库；虎牙 / 金鹰 分类一模一样。
   界面上就是几个长得一样的按钮，最新页还会把同一部片反复排上来。这里按 API 归一化后去重，先出现的留下。 */
const apiNorm = (u) => String(u || '').trim().toLowerCase()
  .replace(/^http:/, 'https:')
  .replace(/\/+$/, '')
  .replace(/\/api\.php\/provide\/vod$/i, '')
  .replace(/\/api\.php\/provide\/vod\//i, '');
function dedupeSites(list) {
  const seen = new Set();
  const out = [];
  for (const s of list) {
    const k = apiNorm(s.api) || ('name:' + String(s.name || '').trim());
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}
const enabledSites = () => (S.cfg ? dedupeSites(S.cfg.sites.filter((s) => s.enabled && !siteHidden(s))) : []);
const siteByKey = (k) => (S.cfg ? S.cfg.sites.find((s) => s.key === k) : null);

/* ---------------- 主题 ---------------- */
const THEMES = [
  { key: 'dark', name: '深色（默认）', colors: ['#0d1017', '#151a24', '#4f8cff'] },
  { key: 'light', name: '浅色（白天）', colors: ['#f5f7fb', '#ffffff', '#2f6fe4'] },
  { key: 'pink', name: '粉色（浅粉）', colors: ['#fdf2f6', '#ffffff', '#e2578f'] },
  { key: 'black', name: '纯黑（关灯）', colors: ['#000000', '#0a0a0a', '#4f8cff'] },
  { key: 'green', name: '墨绿（老派）', colors: ['#0a1411', '#0f1d18', '#3fae82'] },
];
const themeKey = (k) => (THEMES.some((t) => t.key === k) ? k : 'dark');
function applyTheme(k) {
  document.documentElement.setAttribute('data-theme', themeKey(k));
}

/* ---------------- 启动 ---------------- */
async function boot() {
  S.cfg = await api.loadCfg();
  // 工程版/演示版才有「演示」标（api.demo 由主进程按是否打包传入），正式版一个字都不会多
  if (api.demo) {
    const dt = document.getElementById('demo-tag');
    if (dt) dt.style.display = 'inline-flex';
    document.title = '葵花播放器 演示';
  }
  applyTheme(S.cfg && S.cfg.ui ? S.cfg.ui.theme : 'dark');
  renderHome();
  // 后台拉分类
  refreshCates(false);
  // 后台静默检查 GitHub 更新（失败不打扰）
  try {
    const g = (S.cfg && S.cfg.gh) || {};
    if (g.autoCheck !== false && api.ghCheck) {
      setTimeout(async () => {
        const r = await api.ghCheck();
        if (r && r.ok && r.hasUpdate) {
          toast('GitHub 上有新版本 ' + (r.remoteVersion || r.remoteSha.slice(0, 7)) + '（当前 ' + (r.localVersion || '未知') + '），到「设置 → 在线更新」点一下即可升级', 6000);
        }
      }, 8000);
    }
  } catch (e) { /* ignore */ }
}

async function refreshCates(silent = true) {
  const sites = enabledSites();
  // 分类同步也照健康记录走：快的先发，刚判死的直接跳过（下次启动才再试）
  const ordered = orderByHealth(sites);
  const skipped = ordered.filter((s) => s.kind !== 'module' && healthSkip(s.key));
  for (const s of skipped) S.catesOk[s.key] = S.catesOk[s.key] || { ok: false, error: '上次连不上，暂时跳过' };
  const use = ordered.filter((s) => skipped.indexOf(s) < 0 && s.kind !== 'module');
  // 模块源单独走：要先起线程、再跑模块自己的页面解析，几十秒都正常。
  // 不放进这一轮的限时同步里，免得它把「分类就绪」和首页一起拖住；先在后台慢慢拉，回来了统一重画一次。
  const mods = ordered.filter((s) => s.kind === 'module');
  if (mods.length) {
    Promise.all(mods.map(async (s) => {
      try {
        const r = await api.cates(s.api);
        if (r && r.ok) S.catesOk[s.key] = r;
      } catch (e) { /* 模块这次没回就等下次点进去再拉 */ }
    })).then(() => {
      S.cats = buildCats();
      try { buildNav(S.navAct); } catch (e) { /* ignore */ }
    });
  }
  setStatus('正在同步 ' + use.length + ' 个站点的分类…');
  await Promise.all(use.map(async (s) => {
    const t0 = performance.now();
    // 主进程那边分类请求最坏要 40 秒（20 秒 × 2 次重试），这里统一给 7 秒，
    // 到点就当它没回，别让整个「分类就绪」卡在几个死站上
    let r;
    try {
      r = await Promise.race([
        api.cates(s.api),
        new Promise((res) => setTimeout(() => res({ ok: false, error: '超时未回' }), 10000)),
      ]);
    } catch (e) {
      r = { ok: false, error: e.message };
    }
    healthMark(s.key, !!(r && r.ok), performance.now() - t0);
    S.catesOk[s.key] = r;
  }));
  S.cats = buildCats();
  // 分类是异步到手的：启动时先画了一遍侧栏，那会儿 @src: 的站点表还是空的，
  // 「源」点开就是一片空白。这里同步完必须重画一次，不然得手动刷新才看得见。
  try { buildNav(S.navAct); } catch (e) { /* ignore */ }
  // 模块源慢是常态，不算「站点坏了」，别混进这行不可用名单里
  const badN = refreshStatusLine();
  if (!silent) renderHome();
  // 刚开机那会儿内核、DNS 都还没醒，头一轮常有一批站超时；过十几秒再补一轮，
  // 不然「源」里就一直是空的，非得手动刷新才出来。
  if (badN && !refreshCates._retry) {
    refreshCates._retry = true;
    setTimeout(() => { refreshCates(true).catch(() => {}); }, 12000);
  }
}

/* 状态栏那一行「N 个站点 / M 个暂不可用」按当前 catesOk 现算。
   之前只在整轮同步结束时写一次，用户点开某个源、就地拉到分类后这一行还挂着旧数字，
   看着像「这个源坏了」，所以点源成功时也要回来刷新。返回暂不可用个数。
   模块源慢是常态，不算坏站。 */
function refreshStatusLine() {
  const use = enabledSites().filter((s) => s.kind !== 'module');
  const okN = use.filter((s) => (S.catesOk[s.key] || {}).ok).length;
  const bad = Object.entries(S.catesOk).filter(([k, v]) => !v.ok && ((siteByKey(k) || {}).kind !== 'module'));
  setStatus('分类就绪：' + okN + ' 个站点'
    + (bad.length ? ('，' + bad.length + ' 个暂不可用：' + bad.map(([k]) => (siteByKey(k) || {}).name || k).join('、')) : ''));
  return bad.length;
}

function buildCats() {
  const out = new Map();
  for (const s of enabledSites()) {
    const r = S.catesOk[s.key];
    if (!r || !r.ok) continue;
    for (const leaf of collectLeaves(r.classes, s.forceBucket, s.forceSub, s.dropTypes)) {
      if (!out.has(leaf.bucket)) out.set(leaf.bucket, { subs: new Map(), sites: new Set() });
      const b = out.get(leaf.bucket);
      b.sites.add(s.key);
      if (!b.subs.has(leaf.sub)) b.subs.set(leaf.sub, new Map());
      const m = b.subs.get(leaf.sub);
      if (!m.has(s.key)) m.set(s.key, []);
      m.get(s.key).push(leaf.id);
    }
  }
  buildSiteCats(out);
  return out;
}

/* 按源浏览：每个站单独一份分类表，键名用 '@src:站点key'。
   这样 renderBucket / listTargets 那套现成的列表、翻页、出图逻辑可以原样复用，
   只是数据被限制在这一个站里。 */
const SRC_PREFIX = '@src:';

/* 点进一个源时它自己的分类可能还没到手（开机几十秒里都这样，模块源更慢，有的干脆要二十几秒）。
   以前的做法是干等，等到了才换页，等不到就原地不动——点下去界面一点反应都没有，看着就是「点不开」。
   现在改成：先把页面切过去，页面上明写正在读分类；读完填进去，读不到就把原因写在页面上，配一个重试。 */
const SRC_PENDING = {};
async function openSource(s, force) {
  if (!s) return;
  const bucket = SRC_PREFIX + s.key;
  const ready = S.cats && S.cats.get(bucket) && !SRC_PENDING[s.key];
  if (ready && !force) { renderBucket(bucket, '全部'); return; }
  if (!S.cats) S.cats = new Map();
  if (!S.cats.get(bucket)) S.cats.set(bucket, { subs: new Map(), sites: new Set([s.key]) });
  SRC_PENDING[s.key] = '正在读取「' + s.name + '」的分类，稍等…';
  renderBucket(bucket, '全部');
  let r = null;
  try { r = await api.cates(s.api); } catch (e) { r = { ok: false, error: (e && e.message) || '超时' }; }
  if (r && r.ok) {
    delete SRC_PENDING[s.key];
    S.catesOk[s.key] = r;
    S.cats = buildCats();
    refreshStatusLine();
    // 接口通了但一个能用的分类都没给：这种源照样进不去，也得说清楚，
    // 否则 buildCats 重建后这个源的 bucket 直接消失，页面会永远停在「正在读取」。
    if (!S.cats.get(bucket)) {
      S.cats.set(bucket, { subs: new Map(), sites: new Set([s.key]) });
      SRC_PENDING[s.key] = '这个源没响应：没给出可用的分类';
    }
  } else {
    SRC_PENDING[s.key] = '这个源没响应：' + ((r && r.error) || '超时');
  }
  if (S.curBucket === bucket) renderBucket(bucket, S.curSub || '全部', true);
}
/* 成人库的招牌分类名。正经影视站不会把分类起成这些，
   所以用它判断「这个源本身是不是成人站」，比看片名可靠。 */
const ADULT_CAT_RE = /伦理|写真|三级|情色|成人|无码|無码|有码|里番|自慰|巨乳|少妇|熟女|人妻|制服诱惑|丝袜|自拍|偷拍|野战|户外|春色|探花|传媒|麻豆|果冻|蜜桃|天美|精东|星空无限|糖心|swag|黑料|网曝|主播|视讯|大秀|女同|男同|同性|SM|调教|猎奇|重口|角色扮演|乱伦|强奸|中出|内射|口交|颜射|无修|露点|私房|外围|约炮|包养|国产视频|国产专区|国产传媒|日本无码|日本有码|中文字幕区/i;

function buildSiteCats(out) {
  S.srcMeta = {};
  for (const s of enabledSites()) {
    const r = S.catesOk[s.key];
    if (!r || !r.ok) continue;
    const leaves = collectAllLeaves(r.classes, s.dropTypes);
    if (!leaves.length) continue;
    const subs = new Map();
    for (const leaf of leaves) {
      if (!subs.has(leaf.name)) subs.set(leaf.name, new Map());
      const m = subs.get(leaf.name);
      if (!m.has(s.key)) m.set(s.key, []);
      m.get(s.key).push(leaf.id);
    }
    // 判断「非普通源」：正常的进普通组，不正常的进非普通组。
    // 三层判据，命中任意一条就算非普通：
    //   1. 站点配置写了成人 forceBucket（手工认定，最优先）
    //   2. 招牌分类就是成人向的（传媒厂牌、专区、无码有码、探花、主播大秀…）
    //      且整个站一个正经大类都没有 —— 这种站换个名字也躲不掉
    //   3. 成人向分类占到全部分类的一半以上 —— 不管剩几个正经分类，主体就是成人库
    // 正经采集站带一两个「伦理」分类（比如天涯资源 38 个分类里就 1 个）仍算普通源。
    const NORMAL_BUCKETS = ['电影', '电视剧', '动漫', '综艺', '纪录片', '短剧', '体育', '少儿'];
    const usedBuckets = new Set(collectLeaves(r.classes, s.forceBucket, s.forceSub, s.dropTypes).map((l) => l.bucket));
    const adultHit = usedBuckets.has('福利') || usedBuckets.has('私享') || usedBuckets.has('暗格');
    const hasNormal = NORMAL_BUCKETS.some((x) => usedBuckets.has(x));
    const allCats = (r.classes || []);
    const adultCats = allCats.filter((c) => ADULT_CAT_RE.test(String(c.name || '')));
    const adultRatio = allCats.length ? adultCats.length / allCats.length : 0;
    const adult = s.forceBucket === '福利' || s.forceBucket === '私享' || s.forceBucket === '暗格'
      || (adultHit && !hasNormal)
      || (adultCats.length >= 2 && !hasNormal)
      || (allCats.length >= 5 && adultRatio >= 0.5)
      || (adultCats.length >= 8 && adultRatio >= 0.3);
    // 分类少的站（两三个）比例容易失真，不给它按比例定罪，只认招牌分类和手工标记
    S.srcMeta[s.key] = { adult, subs: subs.size, adultCats: adultCats.length, ratio: adultRatio };
    out.set(SRC_PREFIX + s.key, { subs, sites: new Set([s.key]), src: s.key });
  }
}

// 只按站自己的分类拆，不管它属于哪个大类（按源浏览要看到全部小项）
function collectAllLeaves(classes, dropTypes) {
  const byId = new Map(classes.map((c) => [c.id, c]));
  const parents = new Set(classes.filter((c) => String(c.pid) !== '0').map((c) => c.pid));
  const out = [];
  for (const leaf of classes) {
    if (!leaf.id || !leaf.name) continue;
    if (parents.has(leaf.id)) continue;
    if (dropTypes && dropTypes.indexOf(String(leaf.name).trim()) >= 0) continue;
    if (SKIP.test(leaf.name)) continue;
    out.push({ id: leaf.id, name: String(leaf.name).trim() });
  }
  return out;
}

/* ---------------- 首页 ---------------- */
/* ---------------- 浏览历史（返回上一页） ---------------- */
function navState() {
  const v = $('#view');
  const st = { view: S.view, scroll: v ? v.scrollTop : 0, ts: Date.now() };
  if (S.view === 'bucket') { st.bucket = S.curBucket; st.sub = S.curSub; }
  else if (S.view === 'search') { st.kw = S.curKw; }
  else if (S.view === 'detail') { st.siteKey = S.curSiteKey; st.itemId = S.curItemId; }
  return st;
}

function navPush() {
  if (!S.nav) S.nav = [];
  const st = navState();
  const last = S.nav[S.nav.length - 1];
  if (last && last.view === st.view && last.bucket === st.bucket && last.sub === st.sub
      && last.kw === st.kw && last.siteKey === st.siteKey && last.itemId === st.itemId) { last.scroll = st.scroll; return; }
  S.nav.push(st);
  if (S.nav.length > 40) S.nav.shift();
}

function navBack() {
  const st = S.nav && S.nav.length ? S.nav.pop() : null;
  if (!st) { renderHome(true); return; }
  if (st.view === 'bucket' && S.cats && S.cats.get(st.bucket)) renderBucket(st.bucket, st.sub, true);
  else if (st.view === 'search' && st.kw) doSearch(st.kw, true);
  else if (st.view === 'detail' && st.siteKey) {
    const s = siteByKey(st.siteKey);
    if (s) { openDetail(s, { id: st.itemId }, { noPush: true, forceT: 0 }); return; }
    renderHome(true); return;
  } else renderHome(true);
  // 列表是重新拉取的，内容长出来之前 scrollTop 会被夹住，所以要持续补几次
  const target = st.scroll || 0;
  if (target > 0) {
    let tries = 0;
    const restoreScroll = () => {
      const v = $('#view');
      if (!v) return;
      v.scrollTop = target;
      tries += 1;
      if (tries < 14 && Math.abs(v.scrollTop - target) > 20) setTimeout(restoreScroll, 260);
    };
    setTimeout(restoreScroll, 60);
  }
}

/* ---------------- 顶栏分类导航 ---------------- */
function buildNav(active) {
  const nav = $('#nav');
  if (!nav) return;
  clear(nav);
  const act = active || null;
  S.navAct = act;
  const add = (label, bucket) => {
    const a = el('div', 'nav-item' + ((bucket || null) === act ? ' active' : ''), label);
    a.onclick = () => {
      if (!S.cfg) return;
      if (!bucket) { if (S.view === 'home') { const v = $('#view'); if (v) v.scrollTop = 0; } else renderHome(); }
      else if (!S.cats) toast('分类还在同步，稍等一下');
      else renderBucket(bucket, '全部');
    };
    nav.append(a);
  };
  const latestItem = el('div', 'nav-item' + (act === 'latest' ? ' active' : ''), '最新');
  latestItem.onclick = () => { if (!S.cfg) return; renderLatest(); };
  nav.append(latestItem);
  // 分类导航全部撤掉，改成一个「源」按钮：鼠标移上去列出所有站点，分普通源/非普通源两组；
  // 点某个站点就进它的独立页，页面里再按它自己的分类筛选。
  const srcWrap = el('div', 'nav-item nav-src' + (act && String(act).startsWith(SRC_PREFIX) ? ' active' : ''));
  // 图标跟程序图标同一套：主题色圆角方块 + 白色播放三角
  const srcIco = el('span', 'src-ico');
  srcIco.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">'
    + '<rect x="0.7" y="0.7" width="14.6" height="14.6" rx="4.2" fill="currentColor"/>'
    + '<path d="M6.3 4.8v6.4l5.5-3.2z" fill="#fff"/>'
    + '</svg>';
  const srcLabel = el('span', 'src-label');
  srcLabel.append(srcIco, document.createTextNode('源'));
  srcWrap.append(srcLabel);
  const panel = el('div', 'src-panel');
  panel.append(el('div', 'src-panel-tip', '移到站点上点一下进入'));
  const norm = [], priv = [];
  // 面板里先把所有启用的站列出来，不等分类。分类是打开播放器后异步拉的，
  // 开机那几十秒内核还没醒，之前这里要求「分类已就绪」才列，结果「源」点开一片空白。
  const adultSite = (s) => {
    const meta = (S.srcMeta || {})[s.key];
    if (meta) return !!meta.adult;
    return ['私享', '暗格', '福利'].indexOf(s.forceBucket) >= 0;
  };
  for (const s of enabledSites()) {
    (adultSite(s) ? priv : norm).push(s);
  }
  priv.sort((a, b) => (a.name > b.name ? 1 : -1));
  norm.sort((a, b) => (a.name > b.name ? 1 : -1));
  const group = (list, kind) => {
    if (!list.length) return;
    const g = el('div', 'src-group');
    const box = el('div', 'src-list');
    for (const s of list) {
      // 不再写「普通源 / 非普通源」的分组标题，直接靠按钮底色区分：普通绿、非普通黄
      const it = el('div', 'src-item ' + kind, s.name);
      it.title = s.api;
      it.onclick = async (ev) => {
        ev.stopPropagation();
        srcWrap.classList.remove('open');
        it.classList.add('busy');
        try { await openSource(s); } finally { it.classList.remove('busy'); }
      };
      box.append(it);
    }
    g.append(box);
    panel.append(g);
  };
  group(norm, 'ok');
  if (!bucketHidden('私享')) group(priv, 'odd');
  srcWrap.append(panel);
  // 侧栏本身 overflow:hidden，面板放在里面会被裁掉，所以改成 fixed 定位，展开时按按钮的实际位置摆
  const placePanel = () => {
    const r = srcWrap.getBoundingClientRect();
    panel.style.left = Math.round(r.right + 10) + 'px';
    panel.style.top = Math.round(r.top) + 'px';
  };
  srcWrap.addEventListener('mouseenter', placePanel);
  srcWrap.onclick = () => { placePanel(); srcWrap.classList.toggle('open'); };
  nav.append(srcWrap);
  updateResumeBtn();
}

/* ---------------- 继续观看：侧栏按钮 + 独立列表页 ---------------- */
function updateResumeBtn() {
  const b = $('#btn-resume');
  if (!b) return;
  const n = resumeList().length;
  b.textContent = n ? ('继续观看 · ' + n) : '继续观看';
  b.title = n ? (n + ' 部没看完，点开接着看') : '还没有播放记录';
}

function resumeRow(x) {
  const row = el('div', 'rrow');
  const th = el('div', 'rthumb');
  if (x.rec.pic) {
    const im = el('img');
    im.referrerPolicy = 'no-referrer';
    im.src = x.rec.pic;
    th.append(im);
  }
  const dur = x.rec.dur || 0, t = x.rec.t || 0;
  const pct = dur > 0 ? Math.min(99, Math.max(2, Math.round(t / dur * 100))) : 8;
  const bar = el('div', 'rbar');
  const fill = el('div', 'rfill');
  fill.style.width = pct + '%';
  bar.append(fill);
  th.append(bar);
  row.append(th);

  const info = el('div', 'rinfo');
  info.append(el('div', 'rname', x.rec.name || '未知影片'));
  const left = dur > 0 ? Math.max(1, Math.round((dur - t) / 60)) : 0;
  const bits = [];
  if (x.rec.epName) bits.push(x.rec.epName);
  bits.push('看到 ' + fmtTime(t));
  bits.push(left ? '剩余 ' + left + ' 分钟' : '快看完了');
  info.append(el('div', 'rmeta', bits.join('  ·  ')));
  const siteName = (siteByKey(x.siteKey) || {}).name;
  if (siteName) info.append(el('div', 'rmeta', '来源 · ' + siteName));
  row.append(info);

  const go = el('button', 'btn rgo', '接着看');
  go.onclick = (e) => { e.stopPropagation(); openFromResume(x); };
  row.append(go);

  const del = el('button', 'btn ghost rdel', '删除');
  del.title = '把这条记录从列表里删掉';
  del.onclick = (e) => {
    e.stopPropagation();
    posDel(x.key);
    updateResumeBtn();
    // 删完重画整页：列表按 12 条截断，光删一个 DOM 行会让计数和实际对不上
    renderResume(true);
  };
  row.append(del);

  row.onclick = () => openFromResume(x);
  return row;
}

function openFromResume(x) {
  const s = siteByKey(x.siteKey);
  if (!s) { toast('这部片所在的源已经被关掉了'); return; }
  openDetail(s, { id: x.id });
}

function renderResume(fromNav) {
  if (!fromNav) navPush();
  S.view = 'resume';
  const view = $('#view');
  clear(view);
  view.onscroll = null;
  view.classList.remove('home-view');
  buildNav(null);

  const topBar = el('div', 'top-bar');
  const back = el('button', 'btn ghost back-sm', '← 返回');
  back.onclick = () => navBack();
  topBar.append(back, el('span', 'top-note', '记录只存在本机，换机器或清缓存就没有了'));
  view.append(topBar);

  view.append(el('div', 'view-head', '继续观看'));
  const list = resumeList();
  if (!list.length) {
    view.append(el('div', 'empty', '还没有播放记录。随便点开一部片看几分钟，关掉之后就会出现在这里。'));
    setStatus('继续观看 · 0 条');
    return;
  }
  const wrap = el('div', 'rlist');
  for (const x of list) wrap.append(resumeRow(x));
  view.append(wrap);
  setStatus('继续观看 · ' + list.length + ' 条');
}

/* ---------------- 首页（hero + 横向行） ---------------- */
let HOME_CACHE = null;      // { ts, items:[{it,site}] }
let HERO_IDX = 0;

async function homeItems(force) {
  if (!force && HOME_CACHE && Date.now() - HOME_CACHE.ts < 5 * 60 * 1000) return HOME_CACHE.items;
  const sites = enabledSites();
  const res = await Promise.all(sites.map(async (s) => ({ s, r: await api.page({ api: s.api, page: 1 }) })));
  const items = [];
  const seen = new Set();
  for (const { s, r } of res) {
    if (!r.ok) continue;
    for (const it of (r.items || []).slice(0, 14)) {
      if (adultBlocked(it)) continue;
      const k = s.key + '|' + it.id;
      if (seen.has(k)) continue;
      seen.add(k);
      items.push({ it, site: s });
    }
  }
  HOME_CACHE = { ts: Date.now(), items };
  return items;
}

function heroPick(items) {
  const good = items.filter((x) => x.it.pic && x.it.name);
  if (!good.length) return null;
  // 优先电影/剧集，其次动漫；封面选竖版海报好看的
  const tier1 = good.filter((x) => ['电影', '电视剧'].includes(bucketOf(x.it.typeName)));
  const tier2 = good.filter((x) => bucketOf(x.it.typeName) === '动漫');
  const pool = tier1.length ? tier1 : (tier2.length ? tier2 : good);
  HERO_IDX = (HERO_IDX + 1) % pool.length;
  return pool[HERO_IDX];
}

function fillHero(hero, items) {
  clear(hero);
  const pick = heroPick(items);
  if (!pick) { hero.append(el('div', 'hero-empty', '暂时没有取到推荐内容，检查一下站点接口')); return; }
  const { it, site } = pick;
  const bg = el('div', 'hero-bg');
  if (it.pic) bg.style.backgroundImage = 'url("' + String(it.pic).replace(/"/g, '') + '")';
  hero.append(bg);
  hero.append(el('div', 'hero-veil'));

  const box = el('div', 'hero-box');
  box.append(el('div', 'hero-kicker', '今日推荐'));
  box.append(el('div', 'hero-title', it.name || ''));
  const bits = [];
  if (it.year) bits.push(String(it.year));
  if (it.typeName) bits.push(it.typeName);
  if (it.remarks) bits.push(String(it.remarks));
  bits.push('来源 · ' + (site.name || site.key));
  box.append(el('div', 'hero-meta', bits.join('  ·  ')));

  const btns = el('div', 'hero-btns');
  const play = el('button', 'hero-btn primary', '▶  播放');
  play.onclick = () => openDetail(site, it);
  const info = el('button', 'hero-btn', '详情');
  info.onclick = async () => {
    await openDetail(site, it);
    const dc = $('#view .d-content');
    if (dc) dc.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  btns.append(play, info);
  box.append(btns);

  const fav = el('button', 'hero-btn fav');
  const paintFav = () => {
    const on = favHas(site.key, it.id);
    fav.classList.toggle('on', on);
    fav.textContent = on ? '★ 已收藏' : '☆ 收藏';
  };
  fav.onclick = () => { favToggle(site, it); paintFav(); };
  paintFav();
  btns.append(fav);

  hero.append(box);

  // 右侧预览小卡：同一部片的竖版海报，做点缀
  if (it.pic) {
    const poster = el('div', 'hero-poster');
    const im = el('img');
    im.src = it.pic;
    poster.append(im);
    poster.onclick = () => openDetail(site, it);
    hero.append(poster);
  }
}

/* 横向滚轮 → 横滑，鼠标用户也能滚到头 */
function hwheel(box) {
  box.addEventListener('wheel', (e) => {
    if (!e.deltaY || e.shiftKey) return;
    const max = box.scrollWidth - box.clientWidth;
    if (max <= 0) return;
    const next = box.scrollLeft + e.deltaY;
    if (next < 0 || next > max) return;
    box.scrollLeft = next;
    e.preventDefault();
  }, { passive: false });
}

function homeRow(inner, title, moreText, onMore, items, buildCard) {
  if (!items.length) return null;
  const row = el('div', 'row');
  const head = el('div', 'row-head');
  head.append(el('div', 'row-title', title));
  if (onMore) {
    const m = el('div', 'row-more', (moreText || '查看全部') + ' ›');
    m.onclick = onMore;
    head.append(m);
  }
  row.append(head);
  const hr = el('div', 'hrow');
  for (const x of items) hr.append(buildCard(x));
  row.append(hr);
  inner.append(row);
  hwheel(hr);
  return hr;
}

function resumeList() {
  const m = posAll();
  return Object.keys(m)
    .filter((k) => m[k] && m[k].t > 5)
    // 早期版本没存片名，只剩单字的脏记录，直接丢掉
    .filter((k) => String(m[k].name || '').trim().length >= 2)
    .sort((a, b) => (m[b].ts || 0) - (m[a].ts || 0))
    .slice(0, 12)
    .map((k) => {
      const i = k.indexOf('|');
      return { key: k, siteKey: i > 0 ? k.slice(0, i) : k, id: i > 0 ? k.slice(i + 1) : '', rec: m[k] };
    });
}

function resumeCard(x) {
  const card = el('div', 'movie rc');
  const th = el('div', 'thumb');
  if (x.rec.pic) {
    const im = el('img');
    im.src = x.rec.pic;
    im.loading = 'lazy';
    im.onload = () => shrinkThumb(im);
    th.append(im);
  } else {
    th.style.background = 'linear-gradient(150deg, #2b3040, #171a22)';
  }
  const name = el('div', 'rc-title', x.rec.name || '未知影片');
  th.append(name);
  const dur = x.rec.dur || 0, t = x.rec.t || 0;
  const pct = dur > 0 ? Math.min(99, Math.max(2, Math.round(t / dur * 100))) : 8;
  const bar = el('div', 'pbar');
  const fill = el('div', 'pfill');
  fill.style.width = pct + '%';
  bar.append(fill);
  th.append(bar);
  card.append(th);
  const left = dur > 0 ? Math.max(1, Math.round((dur - t) / 60)) : 0;
  const tail = left ? ('剩余 ' + left + ' 分钟') : ('看到 ' + fmtTime(t));
  card.append(el('div', 'meta', (x.rec.epName ? x.rec.epName + ' · ' : '') + tail));
  card.onclick = () => {
    const s = siteByKey(x.siteKey);
    if (!s) { toast('这部片所在的源已经被关掉了'); return; }
    openDetail(s, { id: x.id });
  };
  return card;
}

function favCard(x) {
  const s = siteByKey(x.siteKey) || { key: x.siteKey, name: x.siteName || x.siteKey };
  return movieCard({ id: x.vodId, name: x.name, pic: x.pic, year: x.year, typeName: x.typeName }, s, () => openDetail(s, { id: x.vodId }));
}

/* 按分类补充首页某一行的条目：每家站点最多取 2 个分类，空结果跳过 */
async function supplementBucket(name, list, seenAll, want) {
  const tg = listTargets(name, '全部');
  const perSite = new Map();
  const picks = [];
  for (const t of tg) {
    const n = perSite.get(t.site.key) || 0;
    if (n >= 2) continue;
    perSite.set(t.site.key, n + 1);
    picks.push(t);
    if (picks.length >= 14) break;
  }
  for (let i = 0; i < picks.length && list.length < want; i += 4) {
    const batch = picks.slice(i, i + 4);
    const res = await Promise.all(batch.map(async (t) => ({ t, r: await api.page({ api: t.site.api, typeId: t.typeId, page: 1 }) })));
    for (const { t, r } of res) {
      if (!r.ok) continue;
      for (const it of (r.items || [])) {
        if (list.length >= want) break;
        if (adultBlocked(it)) continue;
        const k = t.site.key + '|' + it.id;
        if (seenAll.has(k)) continue;
        seenAll.add(k);
        list.push({ it, site: t.site });
      }
    }
  }
  return list;
}

async function renderHomeRows(inner) {
  // 我的收藏
  const favs = favAll();
  if (favs.length) {
    homeRow(inner, '我的收藏', null, null, favs.slice(0, 12), favCard);
  }

  const items = await homeItems(false);
  if (!items.length) {
    inner.append(el('div', 'empty', '没有取到内容，可能是接口异常。到「设置 → 站点」看看接口状态。'));
    return;
  }
  const byBucket = new Map();
  const seenAll = new Set(items.map((x) => x.site.key + '|' + x.it.id));
  for (const x of items) {
    let b = bucketOf(x.it.typeName);
    // 源站给的多是「动作片/喜剧片」这种叶分类，认不出大类时按电影兜底
    if (!b && isMovieType(x.it.typeName)) b = '电影';
    if (!b) continue;
    if (!byBucket.has(b)) byBucket.set(b, []);
    byBucket.get(b).push(x);
  }

  // 先把已有的行画出来，缺条目的分类后台补，补完只重画那一行
  const rowMap = new Map();
  const paintRow = (name) => {
    const list = (byBucket.get(name) || []).slice(0, 14);
    if (!list.length) return;
    const title = name === '电视剧' ? '热播剧集' : (name === '动漫' ? '热门动漫' : name);
    const row = el('div', 'row');
    const head = el('div', 'row-head');
    head.append(el('div', 'row-title', title));
    const more = el('div', 'row-more', '查看全部 ›');
    more.onclick = () => (S.cats ? renderBucket(name, '全部') : toast('分类还在同步'));
    head.append(more);
    row.append(head);
    const hr = el('div', 'hrow');
    for (const x of list) hr.append(movieCard(x.it, x.site, () => openDetail(x.site, x.it)));
    row.append(hr);
    hwheel(hr);
    const old = rowMap.get(name);
    if (old) inner.replaceChild(row, old.row);
    else inner.append(row);
    rowMap.set(name, { row });
  };
  const paintAll = () => {
    for (const name of ORDER) {
      if (bucketHidden(name)) continue;
      if (name === '福利' || name === '私享' || name === '暗格') continue;   // 成人向内容只从顶栏分类进，首页不放行
      paintRow(name);
    }
    // 补出来的行要插回 ORDER 位置：按顺序 append 一遍即可
    for (const name of ORDER) {
      const r = rowMap.get(name);
      if (r) inner.append(r.row);
    }
  };
  paintAll();

  // 首页流以「最新上架」为主，电影/纪录片这类常常不够一屏，按分类补一轮
  let supplemented = false;
  for (const name of ['电影', '纪录片', '动漫']) {
    const list = byBucket.get(name) || [];
    if (list.length >= 12) continue;
    if (!S.cats || !S.cats.get(name)) continue;
    if (!byBucket.has(name)) byBucket.set(name, []);
    await supplementBucket(name, byBucket.get(name), seenAll, 14);
    supplemented = true;
  }
  if (supplemented) paintAll();
}

/* ---------------- 最新更新（跨源聚合落地页，替代原首页） ---------------- */
const LATEST_CAP = 1200;
function latestBucketOf(it) {
  let b = bucketOf(it.typeName);
  if (!b && isMovieType(it.typeName)) b = '电影';
  return b || '其他';
}

function renderLatest(fromNav) {
  if (!fromNav) navPush();
  S.view = 'latest';
  S.curBucket = null; S.curSub = null; S.curKw = null;
  const view = $('#view');
  clear(view);
  view.onscroll = null;
  view.classList.remove('home-view');
  buildNav('latest');

  const head = el('div', 'latest-head');
  head.append(el('div', 'latest-title', '最新更新'));
  head.append(el('div', 'latest-sub', '所有已启用源的最新上架，时间倒序，同名只留一条；滚到底自动往下翻。想只看某一个站，点左边「源」。'));
  view.append(head);

  const chips = el('div', 'chips');
  view.append(chips);
  const grid = el('div', 'grid');
  view.append(grid);
  const more = el('div', 'loading', '');
  view.append(more);

  const st = { page: 0, loading: false, done: false, seen: new Set(), seenName: new Set(), items: [], raw: [], grid, more, filter: '全部', chips };
  S.latest = st;
  // 上次扫的结果先摆上去，开机不再面对一片空白
  const cache = readLatestCache();
  if (cache) {
    st.raw = cache.items.map((x) => ({ it: x.it, site: siteByKey(x.k) || { key: x.k, name: x.k, api: '' }, ord: x.ord || '' }))
      .filter((x) => x.site.api && latestSiteOk(x.site) && latestItemOk(x.it));
    mergeLatest(st);
  } else {
    paintLatestChips(st);
    paintLatestGrid(st);
  }
  attachScroll();
  loadLatestMore(st);
}

function paintLatestChips(st) {
  clear(st.chips);
  const counts = new Map();
  for (const x of st.items) {
    const b = latestBucketOf(x.it);
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  const mk = (label, key) => {
    const c = el('div', 'chip' + (st.filter === key ? ' active' : ''), label);
    if (counts.get(key)) c.append(el('span', 'c', String(counts.get(key))));
    c.onclick = () => { st.filter = key; paintLatestChips(st); paintLatestGrid(st); };
    st.chips.append(c);
  };
  mk('全部', '全部');
  for (const name of ORDER) if (counts.get(name)) mk(name, name);
  if (counts.get('其他')) mk('其他', '其他');
}

function paintLatestGrid(st) {
  const list = st.items.filter((x) => st.filter === '全部' || latestBucketOf(x.it) === st.filter);
  const want = list.slice(0, LATEST_CAP);
  // 首屏到的条目时间还乱着，整块重画最省事；往后翻页都是更早的片子，只往末尾追加，
  // 不然一千多条每 160ms 重画一次，滚动直接卡死。
  // 一旦有旧卡片被挤出列表（同名去重会淘汰先前那条），顺序就乱了，干脆整块重画。
  const keep = new Set(want.map((x) => x.site.key + '|' + x.it.id));
  let repaint = st.paintFilter !== st.filter || (st.page || 1) <= 1;
  if (!repaint && st.paintKeys) {
    for (const k of st.paintKeys) {
      if (!keep.has(k)) { repaint = true; break; }
    }
  }
  if (repaint) {
    clear(st.grid);
    st.paintKeys = new Set();
    st.paintFilter = st.filter;
  } else if (!st.paintKeys) {
    clear(st.grid);
    st.paintKeys = new Set();
  }
  for (const x of want) {
    const k = x.site.key + '|' + x.it.id;
    if (st.paintKeys.has(k)) continue;
    st.paintKeys.add(k);
    st.grid.append(movieCard(x.it, x.site, () => openDetail(x.site, x.it)));
  }
  const ph = st.grid.querySelector('.empty');
  if (ph && want.length) ph.remove();
  if (!st.grid.children.length) st.grid.append(el('div', 'empty', st.done ? '这个筛选下暂时没有条目' : '正在取内容…'));
}

/* ---------------- 站点健康记录（谁慢、谁连不上） ----------------
   记录存在 localStorage：哪个站响应多少毫秒、连续失败几次。
   聚合类任务（最新页、分类同步）靠它排顺序、跳过刚失败的站，
   免得每次开机都去等那几个 20 秒还不回的。 */
const HEALTH_KEY = 'kuihua.siteHealth';
const HEALTH_SKIP_MS = 30 * 60 * 1000;      // 判死之后 30 分钟内不再等它
const LATEST_CACHE_KEY = 'kuihua.latestCache';

function loadHealth() {
  try { S.health = JSON.parse(localStorage.getItem(HEALTH_KEY) || '{}') || {}; } catch (e) { S.health = {}; }
}
function saveHealth() {
  try { localStorage.setItem(HEALTH_KEY, JSON.stringify(S.health || {})); } catch (e) { /* ignore */ }
}
function healthMark(key, ok, ms) {
  S.health = S.health || {};
  const prev = S.health[key] || {};
  S.health[key] = ok
    ? { ok: true, ms: Math.round(ms || 0), fails: 0, ts: Date.now() }
    : { ok: false, ms: Math.round(ms || 0), fails: (prev.ok === false ? (prev.fails || 1) : 0) + 1, ts: Date.now() };
  saveHealth();
}
function healthSkip(key) {
  const h = (S.health || {})[key];
  if (!h || h.ok !== false) return false;
  return (h.fails || 1) >= 2 && (Date.now() - h.ts) < HEALTH_SKIP_MS;
}
function orderByHealth(sites) {
  const rank = (s) => {
    const h = (S.health || {})[s.key];
    if (!h) return 4000;                    // 没记录的按普通速度排
    if (h.ok === false) return 99999;
    return Math.min(60000, h.ms || 3000);
  };
  return sites.slice().sort((a, b) => rank(a) - rank(b));
}

function readLatestCache() {
  try {
    const c = JSON.parse(localStorage.getItem(LATEST_CACHE_KEY) || 'null');
    if (!c || !Array.isArray(c.items) || !c.items.length) return null;
    if (Date.now() - (c.ts || 0) > 6 * 3600 * 1000) return null;
    return c;
  } catch (e) { return null; }
}
function writeLatestCache(items) {
  try {
    const slim = items.slice(0, 600).map((x) => ({ k: x.site.key, it: x.it, ord: x.ord }));
    localStorage.setItem(LATEST_CACHE_KEY, JSON.stringify({ ts: Date.now(), items: slim }));
  } catch (e) { /* 存不下就不存，不影响功能 */ }
}

async function loadLatestMore(st) {
  const L = st || S.latest;
  if (!L || L.loading || L.done) return;
  L.loading = true;
  const p = L.page + 1;
  L.page = p;
  L.more.textContent = '';
  L.more.append(spinner(), document.createTextNode(p === 1 ? ' 正在扫各站最新上架…' : (' 正在翻第 ' + p + ' 页…')));

  // 第一页按已知速度排队：快的先发、慢的排后面；连续失败的站直接不等
  const all = enabledSites();
  const sites = p === 1 ? orderByHealth(all) : all;
  const skipped = p === 1 ? sites.filter((s) => healthSkip(s.key)) : [];
  const use = sites.filter((s) => skipped.indexOf(s) < 0 && latestSiteOk(s));
  // 首屏每站死线：开加速时被墙站要「直连探测 + 走内核」，6 秒根本不够，放宽到 10 秒。
  // 快的站照样是「边到边画」先上图，慢站只是补得晚一点，不影响首屏。
  const deadline = p === 1 ? 10000 : 12000;

  let okCount = 0;
  let exhausted = skipped.length;
  let paintTimer = 0;
  const schedulePaint = () => {
    if (paintTimer) return;
    paintTimer = setTimeout(() => {
      paintTimer = 0;
      if (S.latest !== L) return;
      mergeLatest(L);
    }, 160);
  };

  await Promise.all(use.map(async (s) => {
    const t0 = performance.now();
    let r;
    try {
      r = await Promise.race([
        api.page({ api: s.api, page: p }),
        new Promise((res) => setTimeout(() => res({ ok: false, error: '超时未回' }), deadline)),
      ]);
    } catch (e) {
      r = { ok: false, error: e.message };
    }
    healthMark(s.key, !!(r && r.ok), performance.now() - t0);
    if (!r || !r.ok) { exhausted += 1; return; }
    okCount += 1;
    if (r.pagecount && p >= r.pagecount) exhausted += 1;
    L.raw = L.raw || [];
    for (const it of (r.items || []).slice(0, 15)) {
      if (!latestItemOk(it)) continue;                  // 最新页只留普通影视
      const bk = latestBucketOf(it);
      if (bucketHidden(bk)) continue;                   // 屏蔽开着时，成人向的分类连条目都不进这个页
      if (sportLeak(bk, it)) continue;
      L.raw.push({ it, site: s, ord: String(it.time || it.pubdate || '') });
    }
    schedulePaint();                                   // 谁先回来谁先上图，不等最慢的
  }));

  mergeLatest(L);
  const shown = L.grid.children.length;
  if (!okCount) {
    L.done = true;
    L.more.textContent = '';
    L.more.append(el('div', 'empty', '所有站点都没响应，去「设置 → 站点」看接口状态'));
  } else if (exhausted >= use.length || shown >= LATEST_CAP || p >= 12) {
    L.done = true;
    L.more.textContent = '';
    L.more.append(el('div', 'loading', '已经到底了 · 共 ' + L.items.length + ' 条'));
  } else {
    L.more.textContent = '';
    L.more.append(el('div', 'loading', '滚动继续加载 · 已显示 ' + L.items.length + ' 条'));
  }
  L.loading = false;
  if (p === 1) writeLatestCache(L.items);
  setStatus('最新更新：' + okCount + ' 个源有回 · 第 ' + p + ' 页 · 共 ' + L.items.length + ' 条'
    + (skipped.length ? ('（' + skipped.length + ' 个站上次连不上，暂时跳过）') : ''));
}

// 把已到手的条目按时间倒序、同名去重后落到网格上
function mergeLatest(L) {
  const raw = L.raw || [];
  raw.sort((a, b) => (a.ord < b.ord ? 1 : (a.ord > b.ord ? -1 : 0)));
  const seenKey = new Set();
  const seenName = new Set();
  const list = [];
  for (const x of raw) {
    const k = x.site.key + '|' + x.it.id;
    if (seenKey.has(k)) continue;
    seenKey.add(k);
    const nm = String(x.it.name || '').replace(/\s+/g, '');
    if (nm && seenName.has(nm)) continue;
    if (nm) seenName.add(nm);
    list.push(x);
  }
  L.items = list;
  L.seen = seenKey;
  L.seenName = seenName;
  paintLatestChips(L);
  paintLatestGrid(L);
}

// 原首页（大图 + 轨道）已停用，统一改到「最新更新」；这里只留一个转发，别处调用 renderHome 的地方照旧
function renderHome(fromNav) {
  renderLatest(fromNav);
}

function renderFavGrid(grid) {
  clear(grid);
  const list = favAll();
  if (!list.length) {
    grid.append(el('div', 'empty', '还没有收藏。打开任意影片的详情页，点「☆ 收藏」即可加入。'));
    return;
  }
  list.forEach((f) => {
    if (adultBlocked({ name: f.name, typeName: f.typeName })) return;
    const card = movieCard(
      { id: f.vodId, name: f.name, pic: f.pic, year: f.year, area: f.area, typeName: f.typeName, remarks: f.remarks },
      { key: f.siteKey, name: f.siteName || f.siteKey },
      () => {
        const s = siteByKey(f.siteKey);
        if (!s) { toast('收藏的这个站点已不存在，打不开'); return; }
        if (s.enabled === false) { toast('「' + s.name + '」当前是停用状态，先去设置里打开'); return; }
        openDetail(s, { id: f.vodId, name: f.name, pic: f.pic });
      }
    );
    const del = el('div', 'fav-del', '×');
    del.title = '取消收藏';
    del.onclick = (ev) => {
      ev.stopPropagation();
      favRemove(f.id);
      renderFavGrid(grid);
      toast('已取消收藏「' + f.name + '」');
    };
    card.append(del);
    grid.append(card);
  });
}

async function loadLatest(grid) {
  const sites = enabledSites();
  const res = await Promise.all(sites.map(async (s) => ({ s, r: await api.page({ api: s.api, page: 1 }) })));
  clear(grid);
  const items = [];
  for (const { s, r } of res) {
    if (!r.ok) continue;
    for (const it of (r.items || []).slice(0, 12)) { if (adultBlocked(it)) continue; items.push({ it, site: s }); }
  }
  if (!items.length) { grid.append(el('div', 'empty', '没有取到内容，可能是接口异常')); return; }
  for (const x of items) grid.append(movieCard(x.it, x.site, () => openDetail(x.site, x.it)));
}

/* ---------------- 成人向内容过滤 ---------------- */
// 分两层：类型名（分类名）只要命中就是成人分类；片名命中露骨词也算。
const ADULT_TYPE_RE = /伦理|写真|热舞|里番|成人|无码|無码|有码|三级|情色|色情|自拍|偷拍|福利|艳情|擦边|18禁|无修|無修|制服|丝袜|巨乳|熟女|素人|少妇|美臀|美穴/i;
const ADULT_NAME_RE = /寝取|NTR|调教|痴女|巨乳|人妻|援交|自慰|乱伦|淫|猥亵|下流|肉便|母娘|近親|强奸|轮奸|轮暴|性侵|性交|做爱|啪啪|中出|内射|射精|口交|肛|骚|贱货|婊|母狗|淫荡|媚药|兽交|睡奸|迷奸|诱奸|强暴|露出|约啪|约炮|炮友|不伦|偷情|出轨|群交|乱交|裸|私拍|番号|女优|porn|sex|hentai|18禁|r18|脱衣舞|脱衣|内衣秀|大尺度|成人秀|夜场秀|香艳|情欲|肉感|制服诱惑/i;
// 默认屏蔽：配置里没写过 ui.adultMode 时按「屏蔽开启」处理，老配置升级上来也一致
function adultModeOn() { return !(S.cfg && S.cfg.ui && S.cfg.ui.adultMode === false); }
function adultType(tn) { return ADULT_TYPE_RE.test(String(tn || '')); }
function adultBlocked(it) {
  if (!adultModeOn()) return false;
  if (adultType(it.typeName)) return true;
  return ADULT_NAME_RE.test(String(it.name || ''));
}
// 成人模式开启时，整个「福利」大类连同入口一并隐藏
function bucketHidden(name) { return adultModeOn() && (name === '福利' || name === '私享' || name === '暗格'); }

/* 「最新」页只要普通影视：成人源整站不参与，条目分类也必须是正经大类。
   这一条不受屏蔽开关影响——最新页是门面，永远只放普通电影/电视剧/综艺这些。 */
const LATEST_OK_BUCKET = ['电影', '电视剧', '动漫', '综艺', '纪录片', '短剧', '少儿'];
function latestSiteOk(s) {
  const meta = (S.srcMeta || {})[s.key];
  if (meta && meta.adult) return false;                     // 分类同步完就知道它是纯成人库
  const fb = s.forceBucket || '';
  return !(fb === '福利' || fb === '私享' || fb === '暗格');  // 同步还没完成时的兜底
}
function latestItemOk(it) {
  if (adultType(it.typeName)) return false;                 // 分类名带露骨词
  if (ADULT_NAME_RE.test(String(it.name || ''))) return false; // 片名带露骨词
  return LATEST_OK_BUCKET.indexOf(latestBucketOf(it)) >= 0;  // 福利、体育、其他、认不出的全不要
}

// 体育大类里混着成人片（采集站把成人片塞进 UFC / 格斗 这类标签，分类名写的却是别的）。
// 屏蔽开启时，体育只认“分类名像体育”的条目，其余一概不放进来。
const SPORT_TYPE_RE = /体育|赛事|球|台球|斯诺克|格斗|拳击|搏击|UFC|MMA|田径|奥运|亚运|赛车|F1|游泳|健身|摔跤|柔道|武|散打|极限|户外|马拉松|运动/;
function sportLeak(bucket, it) {
  if (!adultModeOn()) return false;
  if (bucket !== '体育') return false;
  const tn = String(it.typeName || '') + ' ' + String(it.klass || '');
  return !SPORT_TYPE_RE.test(tn);
}

/* ---- 成人模式密码：本机设、本机校验，config 里只存哈希 ---- */
function adultPinSaved() {
  const ui = (S.cfg && S.cfg.ui) || {};
  return ui.adultPin && ui.adultPin.hash ? ui.adultPin : null;
}
function adultLockLeft() {
  const ui = (S.cfg && S.cfg.ui) || {};
  const until = Number((ui.adultLock && ui.adultLock.until) || 0);
  return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
}
async function adultLockFail() {
  S.cfg.ui = S.cfg.ui || {};
  const l = S.cfg.ui.adultLock || { count: 0, until: 0 };
  l.count = Number(l.count || 0) + 1;
  if (l.count >= 5) { l.count = 0; l.until = Date.now() + 60 * 1000; }
  S.cfg.ui.adultLock = l;
  await api.saveCfg(S.cfg);
  return adultLockLeft();
}
async function adultPinSet(pin) {
  const salt = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const hash = await api.pinHash(pin, salt);
  S.cfg.ui = S.cfg.ui || {};
  S.cfg.ui.adultPin = { salt, hash };
  S.cfg.ui.adultLock = { count: 0, until: 0 };
  await api.saveCfg(S.cfg);
}
async function adultPinCheck(pin) {
  const p = adultPinSaved();
  if (!p) return false;
  const hash = await api.pinHash(pin, p.salt);
  return hash === p.hash;
}
async function setAdultMode(on) {
  S.cfg.ui = S.cfg.ui || {};
  S.cfg.ui.adultMode = on;
  S.cfg.ui.adultLock = { count: 0, until: 0 };
  await api.saveCfg(S.cfg);
}
/* 屏蔽开关一改，参与同步的站点集合就变了：屏蔽开着的时候，成人源被排除在 enabledSites()
   之外，分类根本没被拉过，S.catesOk 里没有它们的记录，buildCats() 也就不会产出 私享/暗格
   这两个大类。导航是按「S.cats 里有没有这个大类」决定显不显示的，所以一关屏蔽就会少两类。
   这里把分类重拉一遍，再让调用方刷新界面。 */
async function resyncAdult() {
  S.cats = null;
  await refreshCates(true);
}

function openAdultPin() {
  const left0 = adultLockLeft();
  if (left0) { toast('密码试错次数过多，请 ' + left0 + ' 秒后再试', 4000); return; }
  document.querySelector('.mask')?.remove();
  const has = !!adultPinSaved();
  const willUnlock = adultModeOn();
  const mask = el('div', 'mask');
  const modal = el('div', 'modal pin-modal');
  const head = el('div', 'modal-head');
  head.append(el('div', 'modal-title', has ? '内容过滤 · 输入密码' : '内容过滤 · 设置密码'));
  const x = el('button', 'modal-x', '关闭');
  x.onclick = () => mask.remove();
  head.append(x);
  modal.append(head);

  modal.append(el('div', 'modal-note', has
    ? (willUnlock ? '当前处于屏蔽状态。输入 4 位数字密码，验证通过后解除屏蔽。' : '当前屏蔽已解除。输入 4 位数字密码，验证通过后重新开启屏蔽。')
    : '第一次使用，先设一个 4 位数字密码。密码只存在本机，设好后即可解除屏蔽；以后每次切换都要输它。'));

  const field = (ph, attrs) => {
    const i = el('input', 'pin-input');
    i.type = 'password';
    i.inputMode = 'numeric';
    i.autocomplete = 'off';
    i.maxLength = 6;
    i.placeholder = ph;
    if (attrs) Object.assign(i, attrs);
    return i;
  };
  const boxes = el('div', 'pin-boxes');
  const p1 = field(has ? '4 位密码' : '设置 4 位密码');
  boxes.append(p1);
  let p2 = null;
  if (!has) { p2 = field('再输一遍'); boxes.append(p2); }
  modal.append(boxes);

  const msg = el('div', 'pin-msg', '');
  modal.append(msg);

  const row = el('div', 'pin-row');
  const ok = el('button', 'btn primary', has ? (willUnlock ? '验证并解除屏蔽' : '验证并开启屏蔽') : '保存并解除屏蔽');
  const cancel = el('button', 'btn ghost', '取消');
  cancel.onclick = () => mask.remove();
  row.append(ok, cancel);
  modal.append(row);
  mask.append(modal);
  document.body.append(mask);
  mask.onclick = (e) => { if (e.target === mask) mask.remove(); };
  setTimeout(() => p1.focus(), 60);

  const submit = async () => {
    const left = adultLockLeft();
    if (left) { msg.textContent = '试错次数过多，请 ' + left + ' 秒后再试'; msg.className = 'pin-msg bad'; return; }
    const a = String(p1.value || '').trim();
    if (!/^\d{4,6}$/.test(a)) { msg.textContent = '请输入 4~6 位数字'; msg.className = 'pin-msg bad'; return; }
    if (!has) {
      const b = String((p2 && p2.value) || '').trim();
      if (a !== b) { msg.textContent = '两次输入不一致'; msg.className = 'pin-msg bad'; return; }
      ok.disabled = true;
      await adultPinSet(a);
      await setAdultMode(false);
      mask.remove();
      toast('密码已保存，屏蔽已解除', 4000);
      await resyncAdult();
      setStatus('内容过滤：已解除屏蔽');
      renderHome(true);
      return;
    }
    ok.disabled = true;
    const good = await adultPinCheck(a);
    if (!good) {
      const l = await adultLockFail();
      ok.disabled = false;
      p1.value = '';
      p1.focus();
      msg.className = 'pin-msg bad';
      msg.textContent = l ? ('密码不对，已锁定 ' + l + ' 秒') : '密码不对';
      return;
    }
    await setAdultMode(!willUnlock);
    mask.remove();
    const nowOn = adultModeOn();
    toast(nowOn ? '屏蔽已开启' : '屏蔽已解除', 4000);
    await resyncAdult();
    setStatus(nowOn ? '内容过滤：已开启屏蔽' : '内容过滤：已解除屏蔽');
    renderHome(true);
  };
  ok.onclick = submit;
  [p1, p2].forEach((i) => i && i.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); }));
}

/* 封面懒加载：只给视口上下 600px 内的卡片塞 src，其余先挂 data-src，滚到跟前再加载。
   原生 loading=lazy 在快网下预载距离很大（能到一千多像素外），写真区几百万像素的原图
   一解码就是一帧卡顿，所以自己控制这个距离。
   早先用 IntersectionObserver 做，实测元素先 observe 再插入 DOM 时回调会漏掉，
   结果一半卡片一直停在 data-src、海报墙大片空白，改成按位置算，不再依赖介入时机。 */
let _thumbTimer = 0;
function loadThumbs() {
  const view = document.getElementById('view');
  if (!view) return;
  const PAD = 600;
  const box = view.getBoundingClientRect();
  const minY = box.top - PAD, maxY = box.bottom + PAD;
  // 图床是限速的：实测同一台机 20 张图，并发 6 要 11.7 秒，串行要 56 秒，加到 10 并发反而更慢。
  // 也就是说带宽是死的，先发谁谁就先出来。所以别把缓冲区里那些看不见的图一起塞进队列，
  // 先喂满当前这一屏，剩下的等一屏基本出齐了再补。
  const mid = (box.top + box.bottom) / 2;
  const inView = [], near = [];
  for (const img of view.querySelectorAll('img[data-src]')) {
    const r = img.getBoundingClientRect();
    if (!r.height || r.bottom < minY || r.top > maxY) continue;
    const d = Math.abs((r.top + r.bottom) / 2 - mid);
    if (r.bottom > box.top && r.top < box.bottom) inView.push({ img, d });
    else near.push({ img, d });
  }
  inView.sort((a, b) => a.d - b.d);
  near.sort((a, b) => a.d - b.d);

  // 这个图床对同一 IP 的并发很敏感：一次丢十几张进去，会集体卡到 20 秒一个字都不回；
  // 单张单独请求 0.8 秒就回来了。所以全程序共用一个队列，最多 6 张在路上，谁回来谁补位。
  // 排队的先后必须跟着眼睛走：视口内的插队，视口外 600px 的排后面，队列太长就把远处的扔掉。
  // 以前一律 push 到队尾，快速滚一遍就能堆几百张任务，再滚回顶部时首屏的图排在队尾，半天不出来。
  inView.slice(0, 6).forEach((c) => kick(c.img));
  inView.slice(6).reverse().forEach((c) => enqueuePic(c.img, true));
  near.slice(0, 18).forEach((c) => enqueuePic(c.img, false));
  pumpPics();
}

const _picQueue = [];
let _picInflight = 0;
function enqueuePic(img, front) {
  if (!img || img.__q) return;
  img.__q = 1;
  if (front) _picQueue.unshift(img); else _picQueue.push(img);
  // 远处的先不当真：队列超过 60 张就把队尾那些挤掉，等它们真进视口再排
  while (_picQueue.length > 60) {
    const drop = _picQueue.pop();
    if (drop) drop.__q = 0;
  }
}
function pumpPics() {
  while (_picInflight < 12 && _picQueue.length) {
    const img = _picQueue.shift();
    if (!img) continue;
    img.__q = 0;
    if (!document.body.contains(img) || !img.dataset.src) continue;
    kick(img);
  }
}

function kick(img) {
  const src = img.dataset.src;
  if (!src) return;
  delete img.dataset.src;
  _picInflight += 1;
  // 图片统一交给主进程下载（并发 6、单张 7 秒死线、失败重试一次、成功写本地缓存）。
  // 以前在渲染层直接 new Image()：图床一张挂住就占死连接，整排跟着排队，还每次回源。
  const prevLoad = img.onload;
  const prevErr = img.onerror;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    _picInflight = Math.max(0, _picInflight - 1);
    setTimeout(pumpPics, 60);
  };
  const timer = setTimeout(() => {
    if (done) return;
    try { img.removeAttribute('src'); } catch (e) {}
    try { if (prevErr) prevErr(); } catch (e) {}
    finish();
  }, 20000);
  img.onload = (e) => { clearTimeout(timer); if (prevLoad) prevLoad(e); finish(); };
  img.onerror = (e) => { clearTimeout(timer); if (prevErr) prevErr(e); finish(); };
  if (window.api && api.picGet) {
    api.picGet(src).then((data) => {
      if (!data) {
        try { img.removeAttribute('src'); } catch (e) {}
        try { if (prevErr) prevErr(); } catch (e) {}
        return finish();
      }
      img.src = data;
    }).catch(() => {
      img.src = src;
    });
  } else {
    img.src = src;
  }
}
function scheduleThumbs() {
  if (_thumbTimer) return;
  _thumbTimer = setTimeout(() => { _thumbTimer = 0; loadThumbs(); fillMissingPics(); }, 60);
}
// 保险：万一某次滚动/插入没触发到（窗口被遮挡时定时器和 rAF 都会被系统节流），每秒补扫一次。
// 只扫视口内的：缓冲区那些图有 900ms 的延迟补发，别让这个定时器把它们提前全放出去。
setInterval(() => {
  const v = document.getElementById('view');
  if (!v) return;
  const box = v.getBoundingClientRect();
  const has = [...v.querySelectorAll('img[data-src]')].some((i) => {
    const r = i.getBoundingClientRect();
    return r.height && r.bottom > box.top && r.top < box.bottom;
  });
  if (has) loadThumbs();
}, 1000);

/* 封面兜底：
   1) 采集站常在失效图后面加 #err日期 这种标记，渲染前把锚点去掉，否则看着像坏链；
   2) 有的站这条片子根本没给图，但同一部片在别的站有图，按片名互相借一下；
   3) 实在都没有，就留占位块，不再留一块黑。 */
const PIC_INDEX = new Map();   // 片名 → 可用封面
const PIC_TRIED = new Set();   // 已经试过借图的片名，避免每秒重试
function cleanPic(p) {
  if (!p) return '';
  let s = String(p).trim();
  const i = s.indexOf('#');
  if (i > 0) s = s.slice(0, i);
  return /^https?:\/\//i.test(s) || s.startsWith('data:') ? s : '';
}
function picOf(it) {
  const own = cleanPic(it && it.pic);
  if (own) return own;
  return PIC_INDEX.get(it && it.name) || '';
}
function fillMissingPics() {
  const nodes = document.querySelectorAll('#view .movie');
  for (const m of nodes) {
    const ph = m.querySelector('.ph');
    if (!ph) continue;
    const nameEl = m.querySelector('.name');
    if (!nameEl) continue;
    const name = nameEl.textContent;
    if (PIC_TRIED.has(name)) continue;
    const p = PIC_INDEX.get(name);
    if (!p) continue;
    PIC_TRIED.add(name);
    const thumb = m.querySelector('.thumb');
    if (!thumb || thumb.querySelector('img,canvas')) continue;
    ph.remove();
    const img = el('img');
    img.loading = 'eager';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.dataset.src = p;
    img.onload = () => { shrinkThumb(img); };
    img.onerror = () => { img.remove(); if (!thumb.querySelector('.ph')) thumb.prepend(el('div', 'ph', '🎬')); };
    thumb.prepend(img);
    scheduleThumbs();
  }
}

// 关键一步：卡片只有 158px 宽，源站却常给 1500×2100 的原图，一次性全解码后
// 滚动每帧都要重采样，越滚越卡。这里在图片加载完后先缩成缩略图，再用 canvas 顶掉 img，
// 之后滚动就只是画一张 264×380 的小图。失败就保持原图，不影响显示。
async function shrinkThumb(img) {
  try {
    if (!img.naturalWidth || img.naturalWidth < 400) return;   // 本来就是小图，没必要换
    const W = 264, H = 380;
    const bmp = await createImageBitmap(img, { resizeWidth: W, resizeHeight: H, resizeQuality: 'low' });
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H; cv.className = 'thumbcv';
    cv.getContext('2d').drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    if (img.parentNode) img.replaceWith(cv);
  } catch (e) { /* 交给原图 */ }
}

function movieCard(it, site, onClick, hint) {
  const card = el('div', 'movie');
  const thumb = el('div', 'thumb');
  const own = cleanPic(it.pic);
  if (own) PIC_INDEX.set(it.name, own);   // 记下来，给同名的无图条目借用
  const pic = own || PIC_INDEX.get(it.name) || '';
  if (pic) {
    const img = el('img');
    // 原生 lazy 在快网下会预载出一千多像素，写真区几百万像素的原图一解码就卡一帧；
    // 这里改成自己用 IntersectionObserver 只喂视口附近 500px 内的图
    img.loading = 'eager';          // 由下面的 observer 控制何时赋值 src，原生 lazy 会二次拦截、导致图永远不请求
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';   // 请求头里的 Referer 由主进程统一补
    img.dataset.src = pic;
    img.onload = () => { shrinkThumb(img); };
    img.onerror = () => { img.remove(); thumb.append(el('div', 'ph', '🎬')); };
    thumb.append(img);
    scheduleThumbs();
  } else thumb.append(el('div', 'ph', '🎬'));
  if (it.remarks) thumb.append(el('div', 'tag', it.remarks));
  if (hint) thumb.append(el('div', 'tag tag-hit', hint));
  card.append(thumb);
  card.append(el('div', 'name', it.name));
  const meta = el('div', 'meta');
  if (it.typeName) meta.append(el('span', null, it.typeName));
  if (it.pubdate) {
    meta.append(el('span', null, '发行 ' + String(it.pubdate).slice(0, 10)));
  } else if (it.time) {
    const tm = String(it.time).slice(0, 10);
    if (tm.startsWith(String(new Date().getFullYear()))) meta.append(el('span', null, '上架 ' + tm.slice(5, 10)));
  }
  meta.append(el('span', 'site', site.name));
  card.append(meta);
  if (it.actor && hint) card.append(el('div', 'cast-line', '主演：' + it.actor.slice(0, 26)));
  card.onclick = onClick;
  return card;
}

/* ---------------- 分类列表 ---------------- */
function catMetaText(name, b) {
  const extra = name === '综艺' ? 4 : (name === '体育' ? 1 : (GENRE[name] ? GENRE[name].length : 0));
  return b.sites.size + ' 个源 · ' + b.subs.size + ' 个子分类' + (extra ? ' + ' + extra + ' 个类型聚合' : '');
}
function subListFor(bucket) {
  const b = S.cats.get(bucket);
  const ruleOrder = (SUBS[bucket] || []).map((x) => x.name);
  const forced = bucket === '体育' ? [] : (bucket === '综艺' ? ['音综', '游综', '真人秀', '脱口秀'] : []);
  const genre = (GENRE[bucket] || []).map((x) => x.name);
  // 类型细分排在最前，重名时以它为准（它比站点分类覆盖更全）
  const names = [...new Set([...genre, ...ruleOrder, ...b.subs.keys(), ...forced])];
  // 配了 forceBucket 且被合并进公共子分类的站，才需要一个「来源·站点名」入口；
  // 独占整个大类的站不用（大项本身就是它）
  for (const s of enabledSites()) {
    if (!s.forceBucket || s.forceBucket !== bucket || !s.forceSub) continue;
    const tag = '@site:' + s.key;
    if (!names.includes(tag)) names.push(tag);
  }
  return names;
}

function renderBucket(bucket, sub, fromNav) {
  const isSrc = String(bucket).startsWith(SRC_PREFIX);
  if (!isSrc && bucketHidden(bucket)) { renderHome(true); return; }
  if (isSrc) {
    const key = String(bucket).slice(SRC_PREFIX.length);
    const meta = (S.srcMeta || {})[key];
    if (meta && meta.adult && bucketHidden('私享')) { renderHome(true); return; }
  }
  if (!fromNav) navPush();
  S.view = 'bucket';
  S.curBucket = bucket;
  S.curSub = sub;
  const b = S.cats.get(bucket);
  if (!b) return;
  const view = $('#view');
  clear(view);
  view.classList.remove('home-view');
  buildNav(bucket);

  // 顶部返回
  const topBar = el('div', 'top-bar');
  const backBtnTop = el('button', 'btn ghost back-sm', '← 返回');
  backBtnTop.onclick = () => navBack();
  topBar.append(backBtnTop, el('span', 'hint', '回到上一页而不是首页'));
  view.append(topBar);

  // 这个源的分类还在路上（或者干脆没拉到）：不摆空网格，直接说清楚现在是什么状况
  if (isSrc) {
    const key = String(bucket).slice(SRC_PREFIX.length);
    const pend = SRC_PENDING[key];
    if (pend) {
      const s = siteByKey(key);
      const failed = /没响应/.test(pend);
      view.append(el('div', 'hint-line', '按源浏览：' + (s ? s.name : key) + ' · ' + pend));
      if (failed) {
        const retry = el('button', 'btn ghost back-sm', '重试这个源');
        retry.onclick = () => openSource(s, true);
        view.append(retry);
      } else {
        view.append(el('div', 'loading', '正在读取分类…'));
      }
      S.list = null;
      S.kw = null;
      return;
    }
  }

  const chips = el('div', 'chips');
  if (isSrc) {
    const s = siteByKey(String(bucket).slice(SRC_PREFIX.length));
    view.append(el('div', 'hint-line', '按源浏览：' + (s ? s.name : '未知站点') + ' · 共 ' + b.subs.size + ' 个分类。这里只列这一个站的内容，不与其他站混排。'));
  }
  const allChip = el('div', 'chip' + (sub === '全部' ? ' active' : ''), '全部');
  allChip.onclick = () => renderBucket(bucket, '全部');
  chips.append(allChip);
  for (const name of subListFor(bucket)) {
    const isSite = name.startsWith('@site:');
    const siteKey = isSite ? name.slice(6) : null;
    const siteObj = isSite ? siteByKey(siteKey) : null;
    const chip = el('div', 'chip' + (sub === name ? ' active' : ''), isSite ? ('来源·' + (siteObj ? siteObj.name : siteKey)) : name);
    const m = isSite ? null : b.subs.get(name);
    if (m && !(bucket === '福利' && (ETH_AREA[name] || ETH_ERA[name] || ETH_ERA_AREA[name])) && !genreOf(bucket, name)) chip.append(el('span', 'c', String(m.size)));
    chip.onclick = () => renderBucket(bucket, name);
    chips.append(chip);
  }
  // 「私享」这类小项特别多的分类：筛选条默认只占一行，鼠标移上去展开、移开收回，
  // 右侧的小标签写明当前选中的小项，免得收起后看不出自己在哪一格
  if ((enabledSites().some((x) => x.forceBucket === bucket) || isSrc) && chips.children.length > 14) {
    const cur = (sub && sub !== '全部') ? sub : '全部';
    chips.classList.add('shrink');
    chips.setAttribute('data-tip', (chips.children.length - 1) + ' 个小项 · 当前：' + cur + ' · 移上来展开');
  }
  view.append(chips);

  const targetsNow = listTargets(bucket, sub);
  const kwConf = kwConfFor(bucket, sub);
  if (!targetsNow.length && kwConf) {
    view.append(el('div', 'hint-line', kwConf.hint));
    const kwGrid = el('div', 'grid');
    view.append(kwGrid);
    const kwMore = el('div', 'loading', '');
    view.append(kwMore);
    S.list = null;
    S.kw = {
      terms: kwConf.terms, re: kwConf.re, typeRe: kwConf.typeRe || null,
      grid: kwGrid, more: kwMore, page: 0, loading: false, done: false, seen: new Set(), seenName: new Set(),
      label: kwConf.label, bucket,
    };
    attachScroll();
    loadKwMore();
    return;
  }

  if (bucket === '福利' && sub === LATEST_ETH) {
    view.append(el('div', 'hint-line', '只收今年发行、且近 3 个月（92 天内）上架的福利，按日期从新到旧排。这些站绝大多数不填「发行日期」字段，所以只能拿「年份 + 上架时间」凑：老片重新上架不会混进来，但个别站填的上架日不等于上映日。'));
  }
  if (bucket === '福利' && ETH_AREA[sub]) {
    view.append(el('div', 'hint-line', '按影片的「地区」字段筛选：汇总各站真人福利后只留地区属于「' + sub + '」的。源站没有这么细的分类，切换后要翻几页才凑齐，第一次会慢一点。'));
  }
  if (bucket === '福利' && ETH_ERA_AREA[sub]) {
    const conf = ETH_ERA_AREA[sub];
    view.append(el('div', 'hint-line', '经典老片里的「' + conf.area + '」：1990 年（含）以前发行，且「地区」字段命中' + conf.area + '，两个条件都得满足。源站地区字段也常空着，空的不算，所以条目会比「经典老片」少一截。'));
  }
  if (bucket === '福利' && ETH_ERA[sub]) {
    const e = ETH_ERA[sub];
    if (sub === '经典老片') {
      view.append(el('div', 'hint-line', '大汇总：把各站真人福利里 1990 年（含）以前发行的全部收进一页，等于「1970年前 + 1970年代 + 1980年代」三段合并。源站约有一半不填「年份」，这些老片筛不进来，所以条目会比总数少；嫌少可以回「其他福利」里手动翻。'));
    } else {
      const span = e.min ? (e.min + '–' + e.max + ' 年') : ('1970 年及更早');
      view.append(el('div', 'hint-line', '按影片的「年份」字段筛：只留 ' + span + ' 发行的条目（「2000年代」= 2001–2010，依此类推）。源站约有半数福利不填年份，这些会被跳过，所以条目会明显少于总数。'));
    }
  }
  if (enabledSites().some((x) => x.forceBucket === bucket)) {
    view.append(el('div', 'hint-line', '独立大项：专放分类名不属于任何常见类目的采集站，按它自己的分类拆成小项。开启「内容屏蔽」时，本项与「福利」一起隐藏。'));
  }
  const gNow = genreOf(bucket, sub);
  if (gNow) {
    view.append(el('div', 'hint-line', '按类型细分：汇总各站该大类的全部条目，保留「类型」或片名命中「' + sub + '」的。采集站很少给这么细的分类，所以是本地筛选，第一次切换要翻几页才凑齐，同名影片只留一部。'));
  }

  const grid = el('div', 'grid');
  view.append(grid);
  const more = el('div', 'loading', '');
  view.append(more);

  S.kw = null;
  S.list = { bucket, sub, grid, more, page: 0, loading: false, done: false, seen: new Set(), seenName: new Set() };
  attachScroll();
  loadListMore();
}

function listTargets(bucket, sub) {
  const b = S.cats.get(bucket);
  const out = [];
  // 「最新福利」：扫各站真人伦理分类的最新几页，再按发行/上架时间筛近 3 个月
  if (bucket === '福利' && sub === LATEST_ETH) {
    const perSite = new Map();
    for (const [sn, m] of b.subs) {
      if (!sn || /写真|热舞|里番|动漫|无码|無码/.test(sn)) continue;
      for (const [siteKey, tids] of m) {
        const site = siteByKey(siteKey);
        if (!site || !site.enabled) continue;
        if ((perSite.get(siteKey) || 0) >= 4) continue;
        perSite.set(siteKey, (perSite.get(siteKey) || 0) + 1);
        for (const tid of tids) out.push({ site, typeId: tid, latest: true });
      }
    }
    // 再给每个启用站补一条「全站最新流」，过滤时按分类名认伦理，覆盖面更全
    for (const site of enabledSites()) {
      out.push({ site, typeId: '', latest: true, anyType: true });
    }
    return out;
  }
  // 福利的地区子类：把各站的真人伦理分类全扫一遍，再按 vod_area 过滤
  if (bucket === '福利' && ETH_AREA[sub]) {
    for (const [sn, m] of b.subs) {
      if (!sn || /写真|热舞|里番|动漫|无码|無码/.test(sn)) continue;
      for (const [siteKey, tids] of m) {
        const site = siteByKey(siteKey);
        if (!site || !site.enabled) continue;
        for (const tid of tids) out.push({ site, typeId: tid, areaRe: ETH_AREA[sub] });
      }
    }
    return out;
  }
  // 福利的年代子类：同样把真人伦理分类全扫一遍，再按 vod_year 过滤
  if (bucket === '福利' && ETH_ERA_AREA[sub]) {
    const conf = ETH_ERA_AREA[sub];
    const areaRe = ETH_AREA[conf.area];
    for (const [sn, m] of b.subs) {
      if (!sn || /写真|热舞|里番|动漫|无码|無码/.test(sn)) continue;
      for (const [siteKey, tids] of m) {
        const site = siteByKey(siteKey);
        if (!site || !site.enabled) continue;
        for (const tid of tids) out.push({ site, typeId: tid, era: { max: conf.max }, areaRe });
      }
    }
    return out;
  }
  if (bucket === '福利' && ETH_ERA[sub]) {
    for (const [sn, m] of b.subs) {
      if (!sn || /写真|热舞|里番|动漫|无码|無码/.test(sn)) continue;
      for (const [siteKey, tids] of m) {
        const site = siteByKey(siteKey);
        if (!site || !site.enabled) continue;
        for (const tid of tids) out.push({ site, typeId: tid, era: ETH_ERA[sub] });
      }
    }
    return out;
  }
  // 类型细分（古装/犯罪/热血…）：把该大类下所有站点的分类都扫一遍，再按条目的类型或片名过滤
  const g = genreOf(bucket, sub);
  if (g) {
    const used = new Set();
    for (const [, m] of b.subs) {
      for (const [siteKey, tids] of m) {
        const site = siteByKey(siteKey);
        if (!site || !site.enabled) continue;
        for (const tid of tids) {
          const k = site.key + ':' + tid;
          if (used.has(k)) continue;
          used.add(k);
          out.push({ site, typeId: tid, genreRe: g.re, genreNo: g.no || null });
        }
      }
    }
    return out;
  }
  if (sub && sub.startsWith('@site:')) {
    const key = sub.slice(6);
    const site = siteByKey(key);
    if (!site || site.enabled === false) return out;
    for (const [, m] of b.subs) {
      const tids = m.get(key);
      if (!tids) continue;
      for (const tid of tids) out.push({ site, typeId: tid });
    }
    return out;
  }
  const subsToUse = sub === '全部' ? [...b.subs.keys()] : [sub];
  const modDone = new Set();
  for (const sn of subsToUse) {
    const m = b.subs.get(sn) || new Map();
    for (const [siteKey, typeIds] of m) {
      const site = siteByKey(siteKey);
      if (!site || !site.enabled) continue;
      // 模块源在「全部」下不带分类直接取一次：它自己就有推荐流，
      // 按几十个标签逐个拉（笔盒 36 个）会慢到看起来像打不开
      if (site.kind === 'module' && sub === '全部') {
        if (!modDone.has(siteKey)) { modDone.add(siteKey); out.push({ site, typeId: '' }); }
        continue;
      }
      for (const tid of typeIds) out.push({ site, typeId: tid });
    }
  }
  return out;
}

async function loadListMore() {
  const L = S.list;
  if (!L || L.loading || L.done) return;
  L.loading = true;
  const isLatest = L.sub === LATEST_ETH;
  const step = isLatest ? 2 : 1;
  const pStart = L.page + 1;
  L.page = pStart + step - 1;
  const targets = listTargets(L.bucket, L.sub);
  if (!targets.length) {
    L.loading = false;
    L.done = true;
    L.more.textContent = '';
    L.more.append(el('div', 'empty', '这个分类没有可用的源'));
    return;
  }
  L.more.textContent = '';
  L.more.append(spinner(), document.createTextNode(isLatest ? ' 正在对比各站最新上架的福利…' : (' 加载第 ' + pStart + ' 页…')));

  const results = await Promise.all(targets.map(async (t) => {
    if (t.latest) {
      const pages = [];
      for (let i = 0; i < step; i++) pages.push(pStart + i);
      const rs = await Promise.all(pages.map((p) => api.page({ api: t.site.api, typeId: t.typeId, page: p })));
      const okOne = rs.find((r) => r.ok && (r.items || []).length) || rs.find((r) => r.ok);
      const items = [];
      rs.forEach((r) => { if (r.ok && r.items) r.items.forEach((x) => items.push(x)); });
      return { t, r: { ok: !!okOne, items, page: pages[pages.length - 1], pagecount: okOne ? (okOne.pagecount || 1) : 1 } };
    }
    return { t, r: await api.page({ api: t.site.api, typeId: t.typeId, page: pStart }) };
  }));

  const CUT = Date.now() - 92 * 86400000;   // 近 3 个月（92 天）
  const cutStr = new Date(CUT).toISOString().slice(0, 10);
  const pool = [];
  const batch = [];   // 先攒着，最后一并进 DOM，避免几十次重排
  // 滚动列表有上限：翻太多页后图片解码占内存，越滚越卡
  const CAP = 1200;
  let added = 0;
  for (const { t, r } of results) {
    if (!r.ok) continue;
    for (const it of (r.items || [])) {
      if (sportLeak(L.bucket, it)) continue;
      if (adultBlocked(it)) continue;
      if (t.areaRe && !t.areaRe.test(String(it.area || ''))) continue;
      if (t.era) {
        const y = parseInt(String(it.year || '').replace(/\D/g, ''), 10);
        if (!y) continue;                                        // 没年份的宁可漏，不要乱塞
        if (t.era.min && y < t.era.min) continue;
        if (t.era.max && y > t.era.max) continue;
      }
      if (t.genreRe) {
        const all = String(it.typeName || '') + ' ' + String(it.klass || '') + ' ' + String(it.name || '');
        if (!t.genreRe.test(all)) continue;
        if (t.genreNo && t.genreNo.test(String(it.klass || '') + ' ' + String(it.name || ''))) continue;
      }
      if (t.latest) {
        if (t.anyType && !ETH_TYPE_RE.test(String(it.typeName || ''))) continue;
        const pd = String(it.pubdate || '').slice(0, 10);
        const tm = String(it.time || '').slice(0, 10);
        const curY = String(new Date().getFullYear());
        if (/^\d{4}-\d{2}-\d{2}$/.test(pd)) {
          // 有发行日期就直接按发行日期
          if (Date.parse(pd + 'T00:00:00') < CUT) continue;
          pool.push({ it, site: t.site, ord: pd });
        } else {
          // 伦理站大多不填发行日期，退一步：今年发行 + 近 92 天上架
          if (String(it.year || '') !== curY) continue;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(tm) || tm < cutStr) continue;
          pool.push({ it, site: t.site, ord: tm });
        }
        continue;
      }
      const key = t.site.key + ':' + it.id;
      if (L.seen.has(key)) continue;
      L.seen.add(key);
      if (L.bucket === '福利' || genreOf(L.bucket, L.sub)) {   // 筛选类会跨站重复，按片名去重
        const nm = (it.name || '').replace(/\s+/g, '');
        if (L.seenName.has(nm)) continue;
        L.seenName.add(nm);
      }
      if (L.grid.children.length + batch.length < CAP) batch.push(movieCard(it, t.site, () => openDetail(t.site, it)));
      added += 1;
    }
  }
  // 最新福利：把这一轮各站的结果合并，按日期（发行日或上架日）从新到旧排
  if (pool.length) {
    pool.sort((a, b) => (b.ord > a.ord ? 1 : (b.ord < a.ord ? -1 : 0)));
    for (const x of pool) {
      const key = x.site.key + ':' + x.it.id;
      if (L.seen.has(key)) continue;
      L.seen.add(key);
      const nm = (x.it.name || '').replace(/\s+/g, '');
      if (L.seenName.has(nm)) continue;
      L.seenName.add(nm);
      if (L.grid.children.length + batch.length < CAP) batch.push(movieCard(x.it, x.site, () => openDetail(x.site, x.it)));
      added += 1;
    }
  }
  // 是否还有下一页：所有成功站点中任一 page < pagecount
  if (batch.length) { L.grid.append(...batch); batch.length = 0; }
  const anyMore = results.some(({ r }) => r.ok && (r.page || 1) < (r.pagecount || 1));
  const fail = results.filter(({ r }) => !r.ok).length;

  L.more.textContent = '';
  if (isLatest) {
    L.rounds = (L.rounds || 0) + 1;
    if (!anyMore || L.rounds >= 4) L.done = true;
    if (!added && !L.grid.children.length) {
      L.more.append(el('div', 'empty', '近三个月没有符合条件的福利'));
    } else {
      L.more.append(el('div', 'loading', (L.done ? '已显示全部 · ' : '滚动继续加载 · ') + '共 ' + L.grid.children.length + ' 部'));
    }
    L.loading = false;
    setStatus('分类：福利 / 最新福利 · 已显示 ' + L.grid.children.length + ' 部');
    return;
  }
  // 地区/类型筛选会把大部分条目筛掉，一页常常没几条；自动再翻几轮补上
  if (added < 6 && anyMore && L.grid.children.length < 16 && (L.auto || 0) < 3 && (ETH_AREA[L.sub] || ETH_ERA[L.sub] || ETH_ERA_AREA[L.sub] || genreOf(L.bucket, L.sub))) {
    L.auto = (L.auto || 0) + 1;
    L.loading = false;
    L.more.append(el('div', 'loading', '正在往后翻页补足条目…'));
    setTimeout(() => { if (S.view === 'bucket' && S.list === L) loadListMore(); }, 0);
    return;
  }
  if (!added && !L.grid.children.length && adultModeOn()) {
    L.done = true;
    L.loading = false;
    L.more.append(el('div', 'empty', '当前处于内容屏蔽状态，该分类已被过滤（搜索框输入 pin 可解除）'));
    setStatus('分类：' + L.bucket + ' / ' + L.sub + ' · 成人模式已屏蔽该类内容');
    return;
  }
  if (!added && !anyMore) {
    L.done = true;
    L.more.append(el('div', 'empty', L.grid.children.length ? '已加载全部' : ((!fail && adultModeOn()) ? '当前处于内容屏蔽状态，该分类已被过滤（搜索框输入 pin 可解除）' : '这个分类没有内容' + (fail ? ('（' + fail + ' 个源失败）') : ''))));
  } else {
    L.more.append(el('div', 'loading', '滚动继续加载 · 已显示 ' + L.grid.children.length + ' 条'));
  }
  L.loading = false;
  if (anyMore) L.done = false;
  if (L.grid.children.length >= CAP) {
    // 到上限就收手，否则滚动会一直往后翻页，越滚越卡
    L.done = true;
    L.more.textContent = '';
    L.more.append(el('div', 'loading', '已显示 ' + CAP + ' 条，换子分类或重新进入可以继续看'));
  }
  const subLabel = L.sub.startsWith('@site:') ? ('来源·' + ((siteByKey(L.sub.slice(6)) || {}).name || L.sub.slice(6))) : L.sub;
  const bucketLabel = String(L.bucket).startsWith(SRC_PREFIX)
    ? ('源：' + ((siteByKey(String(L.bucket).slice(SRC_PREFIX.length)) || {}).name || '未知'))
    : L.bucket;
  setStatus(bucketLabel + ' / ' + subLabel + ' · 已显示 ' + L.grid.children.length + ' 条');
}

function spinner() {
  const s = el('span', 'spinner');
  return s;
}

function attachScroll() {
  const view = $('#view');
  // 滚动事件一帧可能来十几次，用时间戳压到 80ms 最多判断一次（不用 rAF：窗口被遮挡时 rAF 停摆）
  let lastCheck = 0;
  let tail = 0;
  view.onscroll = () => {
    // 停手后再扫一遍，补上快速滑动时被跳过的卡片
    clearTimeout(tail);
    tail = setTimeout(() => loadThumbs(), 250);
    scheduleThumbs();
    const now = performance.now();
    if (now - lastCheck < 80) return;
    lastCheck = now;
    if (view.scrollTop + view.clientHeight >= view.scrollHeight - 400) {
      if (S.view === 'bucket' && S.list) loadListMore();
      if (S.view === 'latest' && S.latest) loadLatestMore();
      if (S.view === 'bucket' && S.kw) loadKwMore();
      if (S.view === 'search' && S.search) loadSearchMore();
    }
  };
}

/* ---------------- 关键词聚合（站点没有该分类时，按片名关键词跨站聚合） ---------------- */
function kwConfFor(bucket, sub) {
  if (bucket === '综艺') {
    if (sub === '音综') {
      return {
        label: '音综',
        terms: ['音乐', '歌手', '声音', '唱作', '说唱', '乐队', '演唱会', '合唱'],
        re: /音乐|歌手|声音|唱作|说唱|乐队|演唱|合唱|歌曲|歌王|音综/i,
        typeRe: /综艺|真人秀|娱乐/i,
        hint: '采集站没有音综细分，这个分类按关键词聚合（音乐 / 歌手 / 唱作 / 说唱 / 乐队 / 演唱会等），只保留综艺类目且片名命中的条目',
      };
    }
    if (sub === '游综') {
      return {
        label: '游综',
        terms: ['游戏', '电竞', '王者', '吃鸡', '狼人杀', '密室', '桌游', '闯关'],
        re: /游戏|电竞|王者|吃鸡|狼人杀|密室|桌游|闯关|竞技|主播/i,
        typeRe: /综艺|真人秀|娱乐/i,
        hint: '站点没有游综细分，这个分类按关键词聚合（游戏 / 电竞 / 王者 / 吃鸡 / 密室等），只保留综艺类目且片名命中的条目',
      };
    }
    if (sub === '真人秀') {
      return {
        label: '真人秀',
        terms: ['真人秀', '挑战', '生活', '观察', '体验'],
        re: /真人秀|挑战|生活|观察|体验|旅行|露营/i,
        typeRe: /综艺|真人秀|娱乐/i,
        hint: '站点没有真人秀细分，这个分类按关键词聚合，只保留综艺类目且片名命中的条目',
      };
    }
    if (sub === '脱口秀') {
      return {
        label: '脱口秀',
        terms: ['脱口秀', '喜剧', '吐槽', '单口'],
        re: /脱口秀|喜剧|吐槽|单口|相声/i,
        typeRe: /综艺|真人秀|娱乐/i,
        hint: '站点没有脱口秀细分，这个分类按关键词聚合，只保留综艺类目且片名命中的条目',
      };
    }
  }
  return null;
}

async function loadKwMore() {
  const K = S.kw;
  if (!K || K.loading || K.done) return;
  K.loading = true;
  K.page += 1;
  const sites = enabledSites().filter((s) => s.searchable !== false && s.searchable !== 0);
  K.more.textContent = '';
  K.more.append(spinner(), document.createTextNode(' 检索关键词（第 ' + K.page + ' 轮）…'));

  const jobs = [];
  for (const term of K.terms) {
    for (const s of sites) jobs.push({ term, s });
  }
  const results = await Promise.all(jobs.map(async (j) => ({
    j, r: await api.page({ api: j.s.api, wd: j.term, page: K.page }),
  })));

  let added = 0;
  const KWRE = K.re || /./;
  for (const { j, r } of results) {
    if (!r.ok) continue;
    for (const it of (r.items || [])) {
      if (sportLeak(S.curBucket, it)) continue;
      if (adultBlocked(it)) continue;
      if (!KWRE.test(it.name || '')) continue;   // 站点搜索是模糊匹配，这里再筛一道
      if (K.typeRe && !K.typeRe.test(it.typeName || '')) continue;
      const nm = (it.name || '').replace(/[\s·:：!！?？]/g, '');
      if (K.seenName && K.seenName.has(nm)) continue;   // 片名跨站去重
      if (K.seenName) K.seenName.add(nm);
      const key = (it.name || '') + '|' + j.s.key;
      if (K.seen.has(key)) continue;
      K.seen.add(key);
      K.grid.append(movieCard(it, j.s, () => openDetail(j.s, it)));
      added += 1;
    }
  }
  const anyMore = results.some(({ r }) => r.ok && (r.page || 1) < (r.pagecount || 1));
  K.more.textContent = '';
  if (!added && !anyMore) {
    K.done = true;
    K.more.append(el('div', 'empty', K.grid.children.length ? '没有更多了' : '没有搜到相关条目'));
  } else {
    K.more.append(el('div', 'loading', '滚动继续加载 · 已显示 ' + K.grid.children.length + ' 条'));
  }
  K.loading = false;
  if (anyMore) K.done = false;
  setStatus((K.label || '关键词') + '（关键词聚合）· 已显示 ' + K.grid.children.length + ' 条');
}

/* ---------------- 搜索 ---------------- */
async function doSearch(kw, fromNav) {
  kw = String(kw == null ? '' : kw).trim();
  // 用户常带书名号/引号搜片名，站点不认这些符号，先剥掉再发
  kw = kw.replace(/^[《〈「『【\[（("'“]+/, '').replace(/[》〉」』】\]）)"'”]+$/, '').trim();
  if (!kw) return;
  // 隐藏入口：输入 pin 回车，弹出密码框（口令本身不是秘密，密码才是）
  if (kw.toLowerCase() === 'pin') {
    $('#q').value = '';
    openAdultPin();
    return;
  }
  if (!fromNav) navPush();
  const sites = enabledSites().filter((s) => s.searchable !== false && s.searchable !== 0);
  S.view = 'search';
  S.curKw = kw;
  S.search = { kw, page: 0, loading: false, done: false, seen: new Set() };
  const view = $('#view');
  clear(view);
  view.classList.remove('home-view');
  buildNav(null);
  const topBar = el('div', 'top-bar');
  const backBtnTop = el('button', 'btn ghost back-sm', '← 返回');
  backBtnTop.onclick = () => navBack();
  topBar.append(backBtnTop);
  view.append(topBar);
  view.append(el('div', 'section-title', '搜索「' + kw + '」 · ' + sites.length + ' 个站点'));

  // 本地演员索引命中（站点搜索不认演员名，这里单独补一块）
  const actorSec = el('div');
  view.append(actorSec);
  S.search.actorSec = actorSec;
  loadActorHits(kw, actorSec);

  const grid = el('div', 'grid');
  const label = el('div', 'sub-title', '各站点关键词结果');
  view.append(label);
  view.append(grid);
  const more = el('div', 'loading', '');
  view.append(more);
  S.search.grid = grid;
  S.search.more = more;
  attachScroll();
  loadSearchMore();
}

async function loadActorHits(kw, box) {
  const ar = await api.actorSearch(kw);
  if (!ar || !ar.ok || S.view !== 'search') return;
  if (!ar.films || !ar.films.length) return;

  // 先按片名去重（各站常常同片重复）
  const seenName = new Set();
  const picked = [];
  for (const f of ar.films) {
    const site = siteByKey(f.s);
    if (!site) continue;
    const it = { id: f.i, name: f.n, pic: f.p, remarks: f.r, typeName: f.t, year: f.y, actor: f.a };
    if (adultBlocked(it)) continue;
    if (seenName.has(f.n)) continue;
    seenName.add(f.n);
    picked.push({ f, site, it });
  }
  if (!picked.length) return;

  clear(box);
  const title = el('div', 'section-title', '主演「' + (ar.actorsMatched || []).slice(0, 3).join('、') + '」的作品');
  title.append(el('span', 'hint', picked.length + ' 部（索引命中 ' + ar.films.length + ' 条，已按片名去重）'));
  box.append(title);
  const g = el('div', 'grid');
  for (const x of picked.slice(0, 60)) {
    g.append(movieCard(x.it, x.site, () => openDetail(x.site, x.it), '主演'));
  }
  box.append(g);
  if ((ar.actorsMatched || []).length > 1) {
    const chips = el('div', 'chips');
    ar.actorsMatched.forEach((nm) => {
      const c = el('div', 'chip', nm);
      c.onclick = () => { $('#q').value = nm; doSearch(nm); };
      chips.append(c);
    });
    box.append(chips);
  }
  box.append(el('div', 'hint-line', '演员索引里按主演命中的条目；站点自身接口只按片名搜索，所以标题命中会出现在下面。'));
}

/* 关键词相关性：站点可能无视 wd 直接把最新列表吐回来，这里自己校验一遍 */
function normKw(s) {
  return String(s || '').replace(/[\s·.\-_,，、\/\\：:！!？?～~（）()\[\]【】《》「」“”"']+/g, '').toLowerCase();
}
function relevanceHit(kw, it) {
  const k = normKw(kw);
  if (!k) return true;
  const n = normKw(it.name);
  if (n && (n.includes(k) || (k.length >= 4 && k.includes(n) && n.length >= 2))) return true;
  const a = normKw(it.actor);
  if (a && a.includes(k)) return true;
  return false;
}

async function loadSearchMore() {
  const Q = S.search;
  if (!Q || Q.loading || Q.done) return;
  Q.loading = true;
  Q.page += 1;
  Q.dead = Q.dead || new Set();
  const allSites = enabledSites().filter((s) => s.searchable !== false && s.searchable !== 0);
  const sites = allSites.filter((s) => !Q.dead.has(s.key));
  Q.more.textContent = '';
  if (!sites.length) {
    Q.done = true;
    Q.more.append(el('div', 'empty', Q.grid.children.length ? '没有更多结果了' : '没有搜到结果'));
    if (Q.dead.size) Q.more.append(el('div', 'hint-line', '这些站点不支持关键词搜索，已跳过：' + [...Q.dead].map((k) => (siteByKey(k) || {}).name || k).join('、')));
    Q.loading = false;
    return;
  }
  Q.more.append(spinner(), document.createTextNode(' 搜索第 ' + Q.page + ' 页…'));

  // 边回边显示：谁先回来谁先上屏，不再等最慢的那个站把整页拖死。
  // 以前是 Promise.all 攒齐 30 多个站再一起渲染，一个装死的站就能让搜索框干转二十秒。
  const res = [];
  let pending = sites.length;
  let added = 0;
  const nk = normKw(Q.kw);
  // 单站想多久由主进程管（搜索 8 秒），但模块源还要在 4 线程池里排队，排队时间不算在内，
  // 所以这里再加一层总闸：9 秒还没回就当它没有，别让一个站把「还有 N 个站在回」吊到二十几秒。
  const CUT = 9000;
  await Promise.all(sites.map(async (s) => {
    let r = null;
    try {
      r = await Promise.race([
        api.page({ api: s.api, wd: Q.kw, page: Q.page }),
        new Promise((res2) => setTimeout(() => res2({ ok: false, error: '超时' }), CUT)),
      ]);
    } catch (e) { r = { ok: false, error: (e && e.message) || '请求出错' }; }
    if (S.search !== Q) return;
    res.push({ s, r: r || { ok: false } });
    pending -= 1;
    if (r && r.ok) {
      const items = r.items || [];
      const okCount = items.filter((it) => relevanceHit(Q.kw, it)).length;
      if (Q.page === 1 && items.length && !okCount) {
        Q.dead.add(s.key);   // 整页都不相干，判定该站无视关键词
      } else {
        for (const it of items) {
          if (adultBlocked(it)) continue;
          if (!relevanceHit(Q.kw, it)) continue;
          const key = it.name + '|' + (it.id || '');
          if (Q.seen.has(key)) continue;
          Q.seen.add(key);
          const actHit = it.actor && normKw(it.actor).includes(nk);
          Q.grid.append(movieCard(it, s, () => openDetail(s, it), actHit ? '主演命中' : null));
          added += 1;
        }
      }
    } else if (/不支持|无法搜索|not support/i.test(String((r && r.error) || ''))) {
      Q.dead.add(s.key);
    }
    Q.more.textContent = '';
    if (pending > 0) {
      Q.more.append(spinner(), document.createTextNode(' 已显示 ' + Q.grid.children.length + ' 条 · 还有 ' + pending + ' 个站在回'));
    }
    setStatus('搜索「' + Q.kw + '」 · 已显示 ' + Q.grid.children.length + ' 条 · 还有 ' + pending + ' 个站在回');
  }));
  if (S.search !== Q) { Q.loading = false; return; }


  const anyMore = res.some(({ s, r }) => r.ok && !Q.dead.has(s.key) && (r.page || 1) < (r.pagecount || 1));
  Q.more.textContent = '';
  if (!added && !anyMore) {
    Q.done = true;
    Q.more.append(el('div', 'empty', Q.grid.children.length ? '没有更多结果了' : '站点搜索没有结果'));
    if (Q.dead.size) Q.more.append(el('div', 'hint-line', '这些站点返回的结果与关键词无关（无视搜索参数），已跳过：' + [...Q.dead].map((k) => (siteByKey(k) || {}).name || k).join('、')));
    if (!Q.grid.children.length) {
      // 站点只认精确关键词，冷门片/译名不同的片常常搜不到，给一个翻目录的兜底
      const dsBtn = el('button', 'btn ghost deep-btn', '快速扫描各站目录（约 2~3 分钟）');
      dsBtn.onclick = () => { dsBtn.remove(); deepScan(Q.kw, Q, { from: 1, to: 60 }); };
      Q.more.append(dsBtn);
      Q.more.append(el('div', 'hint-line', '站点搜索接口只做片名包含匹配，还有 ' + enabledSites().filter((s) => s.searchable === false).length + ' 个站不支持搜索。快速扫描按更新时间翻每站最新 1200 条，找不到再点「深挖」往下翻老片。'));
    }
  } else {
    Q.more.append(el('div', 'loading', '滚动继续加载 · 已显示 ' + Q.grid.children.length + ' 条'));
    if (Q.dead.size) Q.more.append(el('div', 'hint-line', '已跳过不支持搜索的站点：' + [...Q.dead].map((k) => (siteByKey(k) || {}).name || k).join('、')));
  }
  Q.loading = false;
  if (anyMore) Q.done = false;
  setStatus('搜索「' + Q.kw + '」 · 已显示 ' + Q.grid.children.length + ' 条');
}

/* ---------------- 深度扫描：站点搜索兜底 ---------------- */
async function deepScan(kw, Q, opts) {
  const o = opts || { from: 1, to: 60 };
  const nk = normKw(kw);
  const box = el('div', 'deep-box');
  const prog = el('div', 'loading', '准备中…');
  const stopBtn = el('button', 'btn ghost', '停止');
  box.append(prog, stopBtn);
  Q.more.append(box);

  // 各站不限分类、按更新顺序整体翻页（有些站分类 id 对不上，带 t 反而拿到空列表）
  const jobs = [];
  for (const site of enabledSites()) {
    for (let p = o.from; p <= o.to; p++) jobs.push({ site, typeId: null, page: p });
  }
  const total = jobs.length;
  let done = 0, found = 0, stopped = false;
  const drySites = new Set();   // 某站整页返回空，说明已翻到目录末尾
  stopBtn.onclick = () => { stopped = true; stopBtn.disabled = true; stopBtn.textContent = '已停止'; };
  Q.seenName = Q.seenName || new Set();

  const worker = async () => {
    while (jobs.length && !stopped) {
      const j = jobs.shift();
      if (drySites.has(j.site.key)) { done += 1; continue; }
      let r = null;
      try { r = await api.page({ api: j.site.api, typeId: j.typeId, page: j.page }); } catch (e) { r = null; }
      done += 1;
      if (r && r.ok) {
        const items = r.items || [];
        if (!items.length) drySites.add(j.site.key);
        for (const it of items) {
          if (adultBlocked(it)) continue;
          const n = normKw(it.name);
          if (!n || !n.includes(nk)) continue;
          if (Q.seenName.has(n)) continue;
          Q.seenName.add(n);
          Q.grid.append(movieCard(it, j.site, () => openDetail(j.site, it), '目录命中'));
          found += 1;
        }
      }
      if (done % 8 === 0 || !jobs.length) {
        prog.textContent = '已翻 ' + done + ' / ' + total + ' 页，找到 ' + found + ' 条…';
        setStatus('深度扫描「' + kw + '」 · ' + done + '/' + total + ' 页 · 命中 ' + found + ' 条');
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);
  prog.textContent = (stopped ? '已停止' : '扫描完成') + '：翻了 ' + done + ' 页，找到 ' + found + ' 条';
  stopBtn.remove();
  if (!found) {
    const tip = el('div', 'hint-line', '这次翻的是每站第 ' + o.from + '~' + o.to + ' 页（按更新时间，越新的片越靠前）。老片、冷门片要靠后，可以继续往下翻。');
    prog.append(tip);
    if (o.to < 400) {
      const more = el('button', 'btn ghost deep-btn', '继续深挖（第 ' + (o.to + 1) + '~' + (o.to + 200) + ' 页，约 8~10 分钟）');
      more.onclick = () => { more.remove(); deepScan(kw, Q, { from: o.to + 1, to: o.to + 200 }); };
      box.append(more);
    } else {
      prog.append(el('div', 'hint-line', '已经翻到第 ' + o.to + ' 页，再往后基本是几年前的库存，命中概率很低。'));
    }
  }
  setStatus('搜索「' + kw + '」 · 已显示 ' + Q.grid.children.length + ' 条');
}

/* ---------------- 详情 + 播放 ---------------- */
/* ---------------- 播放进度记忆（按片 + 线路 + 集） ---------------- */
const POS_KEY = 'tvbox2.pos.v1';
function posAll() { try { return JSON.parse(localStorage.getItem(POS_KEY) || '{}') || {}; } catch (e) { return {}; } }
function posGet(k) { const m = posAll(); return m[k] || null; }
function posSave(k, v) {
  const m = posAll();
  m[k] = v;
  const keys = Object.keys(m);
  if (keys.length > 400) {
    keys.sort((a, b) => (m[a].ts || 0) - (m[b].ts || 0));
    for (const x of keys.slice(0, keys.length - 400)) delete m[x];
  }
  try { localStorage.setItem(POS_KEY, JSON.stringify(m)); } catch (e) {}
}
function posDel(k) {
  const m = posAll();
  if (!m[k]) return;
  delete m[k];
  try { localStorage.setItem(POS_KEY, JSON.stringify(m)); } catch (e) {}
}
/* ---------------- 收藏 ---------------- */
const FAV_KEY = 'tvbox2.fav.v1';
function favAll() {
  try {
    const m = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
    return Array.isArray(m) ? m : [];
  } catch (e) { return []; }
}
function favWrite(list) { try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch (e) {} }
function favId(siteKey, vodId) { return String(siteKey) + '|' + String(vodId || ''); }
function favHas(siteKey, vodId) {
  const id = favId(siteKey, vodId);
  return favAll().some((x) => x.id === id);
}
function favToggle(site, it) {
  const list = favAll();
  const id = favId(site.key, it.id);
  const idx = list.findIndex((x) => x.id === id);
  if (idx >= 0) {
    list.splice(idx, 1);
    favWrite(list);
    return false;
  }
  list.unshift({
    id,
    siteKey: site.key,
    siteName: site.name,
    vodId: String(it.id || ''),
    name: it.name || '',
    pic: it.pic || '',
    year: it.year || '',
    area: it.area || '',
    typeName: it.typeName || '',
    remarks: it.remarks || '',
    ts: Date.now(),
  });
  favWrite(list);
  return true;
}
function favRemove(id) {
  favWrite(favAll().filter((x) => x.id !== id));
}

function fmtTime(t) {
  t = Math.max(0, Math.floor(t || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return (h ? (h + ':' + String(m).padStart(2, '0')) : String(m)) + ':' + String(s).padStart(2, '0');
}
function saveProgress() {
  const v = $('#player');
  if (!v || !S.cur || !S.cur.key) return;
  const t = v.currentTime || 0;
  const dur = v.duration || 0;
  if (!isFinite(t) || t < 5) return;
  if (dur && isFinite(dur) && t > dur - 25) { posDel(S.cur.key); return; }   // 快看完了就别再记
  posSave(S.cur.key, {
    t: Math.round(t), dur: isFinite(dur) ? Math.round(dur) : 0,
    epIdx: S.cur.epIdx || 0, epName: S.cur.epName || '', name: S.cur.name || '',
    lineIdx: S.cur.lineIdx || 0, ts: Date.now(),
    pic: S.cur.pic || '', siteKey: (S.cur.key || '').split('|')[0],
  });
}

async function openDetail(site, it, opt) {
  opt = opt || {};
  if (!opt.noPush) navPush();
  S.view = 'detail';
  S.curSiteKey = site && site.key;
  S.curItemId = it && it.id;
  const view = $('#view');
  clear(view);
  view.onscroll = null;
  view.classList.remove('home-view');
  view.append(el('div', 'loading', '正在读取详情…'));

  const r = await api.detail(site.api, it.id);
  clear(view);
  if (!r.ok) {
    view.append(el('div', 'empty', '详情读取失败：' + (r.error || '') + (r.preview ? ('（' + r.preview + '）') : '')));
    const back = el('button', 'btn', '← 返回上一页');
    back.onclick = () => navBack();
    view.append(back);
    return;
  }
  const d = r.item;
  if (adultBlocked(d)) {
    view.append(el('div', 'empty', '这个条目属于成人内容，已被内容屏蔽挡住。要查看请解除屏蔽：顶部搜索框输入 pin，再输入密码（密码在软件介绍里说明）。'));
    const bk = el('button', 'btn', '← 返回上一页');
    bk.onclick = () => navBack();
    view.append(bk);
    return;
  }
  const wrap = el('div', 'detail');

  const left = el('div');
  const poster = el('div', 'poster');
  if (d.pic) {
    const img = el('img');
    img.referrerPolicy = 'no-referrer';
    img.src = d.pic;
    img.onerror = () => { img.remove(); poster.append(el('div', 'ph', '🎬')); };
    poster.append(img);
  } else poster.append(el('div', 'ph', '🎬'));
  left.append(poster);
  const backBtn = el('button', 'btn', '← 返回上一页');
  backBtn.style.marginTop = '14px';
  backBtn.style.width = '100%';
  backBtn.onclick = () => navBack();
  left.append(backBtn);

  const right = el('div');
  right.append(el('div', 'd-title', d.name));
  const meta = el('div', 'd-meta');
  [d.year, d.area, d.typeName, d.score ? ('评分 ' + d.score) : '']
    .filter((x) => x && x !== '0' && x !== '评分 0')
    .forEach((x) => meta.append(el('span', null, x)));
  meta.append(el('span', 'site', site.name));
  right.append(meta);

  // 收藏按钮
  const favInfo = () => ({
    id: d.id || it.id, name: d.name || it.name, pic: d.pic || it.pic,
    year: d.year, area: d.area, typeName: d.typeName, remarks: d.remarks,
  });
  const favBtn = el('button', 'btn ghost fav-btn');
  const syncFav = () => {
    const on = favHas(site.key, d.id || it.id);
    favBtn.textContent = on ? '★ 已收藏' : '☆ 收藏';
    favBtn.classList.toggle('on', on);
  };
  favBtn.onclick = () => {
    const on = favToggle(site, favInfo());
    syncFav();
    toast(on ? '已加入收藏，首页可查看' : '已取消收藏');
  };
  syncFav();
  right.append(favBtn);

  // 主演：点名字直接按演员搜
  if (d.actor) {
    const castRow = el('div', 'cast-row');
    castRow.append(el('span', 'cast-label', '主演'));
    const names = d.actor.split(/[\s,，、\/|;；]+/).map((x) => x.trim()).filter((x) => x && x.length <= 18);
    names.slice(0, 10).forEach((nm) => {
      const tag = el('span', 'cast-name', nm);
      tag.title = '搜「' + nm + '」出演的作品';
      tag.onclick = () => { $('#q').value = nm; doSearch(nm); };
      castRow.append(tag);
    });
    right.append(castRow);
  }
  if (d.director) {
    const dirRow = el('div', 'cast-row');
    dirRow.append(el('span', 'cast-label', '导演'));
    const names = d.director.split(/[\s,，、\/|;；]+/).map((x) => x.trim()).filter((x) => x && x.length <= 18);
    names.slice(0, 3).forEach((nm) => {
      const tag = el('span', 'cast-name', nm);
      tag.onclick = () => { $('#q').value = nm; doSearch(nm); };
      dirRow.append(tag);
    });
    right.append(dirRow);
  }

  const pkey = site.key + '|' + (it.id || it.name);
  const rec = posGet(pkey);

  const playerBox = el('div', 'player-box');
  const video = el('video');
  video.id = 'player';
  video.controls = true;
  video.playsInline = true;
  playerBox.append(video);
  right.append(playerBox);

  const resumeTip = el('div', 'resume-tip');
  resumeTip.style.display = 'none';
  right.append(resumeTip);
  S.resumeTip = resumeTip;

  const lineRow = el('div', 'line-tabs');
  const epWrap = el('div', 'eps');
  right.append(lineRow);
  right.append(el('div', 'section-title', '选集'));
  right.append(epWrap);

  if (d.content) right.append(el('div', 'd-content', d.content));

  wrap.append(left, right);
  view.append(wrap);

  if (!d.sources || !d.sources.length) {
    epWrap.append(el('div', 'empty', '这个条目没有可播放的地址'));
    return;
  }

  // 播放预热：详情页一出来就把各线路的域先做 DNS + TLS 预连接。
  // 实测同一个 CDN 冷连接要 0.2 秒建连、TLS 握手 0.4~1.5 秒，而 manifest 本身只有 119 字节。
  // 点「线路」那一刻 hls.js 再去握手，这几秒就白等了；提前把管子接好，点下去只剩取数据。
  const warmed = new Set();
  for (const s of d.sources.slice(0, 6)) {
    const u0 = (((s.episodes || [])[0] || {}).url) || '';
    if (!u0 || String(u0).startsWith(MOD_SCHEME)) continue;
    let o = '';
    try { o = new URL(u0).origin; } catch (e) { continue; }
    if (!o || warmed.has(o)) continue;
    warmed.add(o);
    const lk = document.createElement('link');
    lk.rel = 'preconnect';
    lk.href = o;
    lk.crossOrigin = 'anonymous';
    document.head.append(lk);
    setTimeout(() => { try { lk.remove(); } catch (e) {} }, 60000);
  }
  let curEpIdx = 0;
  let curLine = 0;
  const playUrl = (url, ep, idx, lineIdx, resumeT) => {
    if (idx != null) curEpIdx = idx;
    if (lineIdx != null) curLine = lineIdx;
    const info = {
      key: pkey, epIdx: idx, epName: (ep && ep.name) || '', name: d.name || '',
      lineIdx: lineIdx || 0, resumeT: resumeT || 0, pic: d.pic || '',
    };
    // 模块的占位地址：真链要回主进程算，算出来再交给播放器
    if (url && String(url).startsWith(MOD_SCHEME)) {
      const cid = decodeURIComponent(String(url).slice(MOD_SCHEME.length));
      setStatus('正在解析这一集的地址…');
      return api.modResolve(cid).then((r) => {
        if (!r || !r.ok) {
          setStatus('解析失败：' + ((r && r.error) || '未知原因'));
          toast('这一集没解析出来：' + ((r && r.error) || '未知原因'), 5000);
          return;
        }
        return startPlay(video, r.url, info);
      }).catch((e) => {
        setStatus('解析失败');
        toast('这一集没解析出来：' + ((e && e.message) || e), 5000);
      });
    }
    // 有的站给的是它自己的网页播放页，直接丢给 video 只会“连不上”，先拦下来把话说清楚
    if (url && !/\.(m3u8|mp4|flv|webm|mkv)(\?|$)/i.test(url)) {
      setStatus('这条线路给的是网页播放地址，程序解不出来，换个线路试试');
      toast('「' + site.name + ' · ' + ((d.sources[lineIdx || 0] || {}).flag || '线路') + '」给的是网页地址，不是视频直链。点下面的「全部线路」换一条', 5000);
      return;
    }
    return startPlay(video, url, info);
  };

  // 有断点就默认续播（切到上次的线路和那一集）
  let startLine = 0;
  let startOpt = null;
  if (rec && rec.t > 5) {
    if (rec.lineIdx && rec.lineIdx < d.sources.length) startLine = rec.lineIdx;
    startOpt = { startIdx: rec.epIdx || 0, resumeT: rec.t, lineIdx: startLine };
    curEpIdx = rec.epIdx || 0;
  }
  // 跨站换源时带着当前进度进来（并支持指定换到哪条线路）
  if (opt.forceT > 5) {
    const sl = (opt.lineIdx != null && opt.lineIdx < d.sources.length) ? opt.lineIdx : 0;
    startLine = sl;
    startOpt = { startIdx: opt.epIdx || 0, resumeT: opt.forceT, lineIdx: sl };
    curEpIdx = opt.epIdx || 0;
  }
  curLine = startLine;

  const lineTabs = [];
  d.sources.forEach((src, si) => {
    const tab = el('div', 'chip' + (si === startLine ? ' active' : ''), src.flag);
    // 一眼标出“这站只给网页地址”，省得点了才发现播不了
    const firstEp = ((src.episodes || [])[0] || {}).url || '';
    if (firstEp && !String(firstEp).startsWith(MOD_SCHEME) && !/\.(m3u8|mp4|flv|webm|mkv)(\?|$)/i.test(firstEp)) {
      const w = el('span', 'bps slow', '网页地址');
      w.title = '这个站给的是它自己的播放页，不是视频直链，本程序解不出来';
      tab.append(w);
    }
    tab.onclick = () => {
      $$('.line-tabs .chip', lineRow).forEach((x) => x.classList.remove('active'));
      tab.classList.add('active');
      curLine = si;
      fillEps(src, epWrap, playUrl, { lineIdx: si, startIdx: curEpIdx });
    };
    lineTabs.push(tab);
    lineRow.append(tab);
  });

  // 整站只给网页播放页的（qq/优酷/B站/爱奇艺那种播放页），进来就说清楚，别等点了才报错
  const srcIsWeb = (s) => {
    const u = (((s.episodes || [])[0] || {}).url) || '';
    return !!u && !/\.(m3u8|mp4|flv|webm|mkv)(\?|$)/i.test(u);
  };
  if (d.sources.length && d.sources.every(srcIsWeb)) {
    const tip = el('div', 'muted', '这个站只提供网页播放页（腾讯/优酷/B站这类页面的地址），程序解不出视频直链。点下面的「全部线路」可以换其他站的同名片源。');
    tip.style.margin = '6px 0 0';
    lineRow.parentNode.insertBefore(tip, lineRow.nextSibling);
  }

  // 切线路但保留集数与进度
  const switchTo = (si, resumeT, epIdx) => {
    const src = d.sources[si];
    if (!src) return;
    $$('.line-tabs .chip', lineRow).forEach((x) => x.classList.remove('active'));
    if (lineTabs[si]) lineTabs[si].classList.add('active');
    curLine = si;
    curEpIdx = epIdx == null ? curEpIdx : epIdx;
    // 手动换了一次线路，把卡顿计数和一次性提示复位，但仍不会自动跨站跳
    S.stallSwitches = 0;
    S.stallHinted = false;
    S.stall = null;
    fillEps(src, epWrap, playUrl, { lineIdx: si, startIdx: curEpIdx, resumeT: resumeT || 0 });
  };

  // 卡顿处理：只在用户手动测过速的情况下，同片换一次线路
  S.stallSwitches = 0;
  S.altTried = false;
  const normName = (t) => (t || '').replace(/[\s·:：!！?？,，.。()（）\[\]【】\-—_]/g, '');
  // 换源看门狗：新源 20 秒还没播起来，就退回原来的站
  const watchFallback = (prevSite, prevIt, forceT, epIdx) => {
    const t0 = Date.now();
    const timer = setInterval(() => {
      if (S.view !== 'detail') { clearInterval(timer); return; }
      const v = document.querySelector('#player');
      if (v && (v.currentTime > 1.5 || v.readyState >= 3)) { clearInterval(timer); return; }
      if (Date.now() - t0 > 20000) {
        clearInterval(timer);
        toast('新源 20 秒没播起来，已退回原站点', 4000);
        openDetail(prevSite, prevIt, { noPush: true, forceT: forceT, epIdx: epIdx });
      }
    }, 1500);
  };
  const findAlt = async (name, siteKey) => {
    const sites = enabledSites().filter((s) => s.key !== siteKey);
    const target = normName(name);
    const kws = [name];
    const short = name.split(/[之：:·\-—_（(\[【]/)[0];
    if (short && short !== name) kws.push(short);
    if (short && short.length > 5) kws.push(short.slice(0, 4));
    let hits = [];
    for (const kw of [...new Set(kws)]) {
      const res = await Promise.all(sites.map(async (s) => ({ s, r: await api.page({ api: s.api, wd: kw, page: 1 }) })));
      for (const x of res) {
        if (!x.r || !x.r.ok) continue;
        for (const it2 of (x.r.items || [])) {
          if (adultBlocked(it2)) continue;
          const nm = normName(it2.name);
          if (!nm) continue;
          // 片名常带后缀（如「庆余年之风起沧州」），用包含关系匹配，长度差太大的不要
          const same = nm === target
            || (nm.length >= 4 && target.indexOf(nm) >= 0 && target.length - nm.length <= 8)
            || (target.length >= 4 && nm.indexOf(target) >= 0 && nm.length - target.length <= 4);
          if (same) hits.push({ s: x.s, it: it2, diff: Math.abs(nm.length - target.length) });
        }
      }
      if (hits.length >= 2) break;
    }
    hits.sort((a, b) => a.diff - b.diff);
    const seen = new Set();
    return hits.filter((h) => (seen.has(h.s.key) ? false : (seen.add(h.s.key), true)));
  };

  S.onStall = async (tNow) => {
    if (S.stallSwitches >= 1) return false;
    // 只有用户手动测过速、有真实速度数据时，才在同一部片里换一次线路；
    // 绝不跨站跳转 —— 跨站换片正是之前「卡住就来回跳」的根源。
    const hasBps = S.bpsOf && Object.keys(S.bpsOf).length > 0;
    if (!hasBps) {
      if (!S.stallHinted) {
        S.stallHinted = true;
        toast('当前线路偏慢，可点「🔍 测线路速度」看看其他线路；程序不会自动切', 4500);
      }
      return false;
    }
    const cand = d.sources.map((s, si) => ({ si, bps: S.bpsOf[si] }))
      .filter((x) => x.si !== curLine && x.bps > 0);
    if (!cand.length) return false;
    let best = cand[0];
    for (const c of cand) if (c.bps > best.bps) best = c;
    S.stallSwitches += 1;
    switchTo(best.si, Math.max(0, (tNow || 0) - 1), curEpIdx);
    toast('线路卡顿，已换到同片的「' + d.sources[best.si].flag + '」线路，进度保留', 3500);
    return true;
  };

  fillEps(d.sources[startLine], epWrap, playUrl, startOpt || { lineIdx: 0 });

  // 「测线路速度」：手动测速，只在本站各线路标签上标速度，绝不自动切换或跳转
  S.bpsOf = {};
  const lineTabsSafe = () => (typeof lineTabs !== 'undefined' && lineTabs ? lineTabs : []);
  // 测速失败的原因翻成人话，比一律写“连不上”有用得多
  const REASON_TAG = { web: '网页地址', notm3u8: '非m3u8', dns: '域名失效', reset: '连接被重置', refused: '拒绝连接', timeout: '超时', http4xx: '拒绝访问' };
  const reasonTag = (r) => REASON_TAG[r] || '连不上';
  const paintBps = (rows) => {
    const tabs = lineTabsSafe();
    rows.forEach((r) => {
      const tab = tabs[r.si];
      if (!tab) return;
      const old = tab.querySelector('.bps');
      if (old) old.remove();
      if (r.ok && r.bps > 0) {
        S.bpsOf[r.si] = r.bps;
        tab.append(el('span', 'bps ' + (r.bps >= 1 ? 'fast' : (r.bps >= 0.4 ? 'mid' : 'slow')),
          (r.bps >= 1 ? '快 ' : (r.bps >= 0.4 ? '' : '慢 ')) + r.bps.toFixed(1) + 'M'));
      } else {
        S.bpsOf[r.si] = -1;
        tab.append(el('span', 'bps slow', reasonTag(r.reason)));
        tab.title = r.error || '';
      }
    });
  };
  const fastBtn = el('button', 'btn fast-src-btn', '🔍 测线路速度');
  fastBtn.title = '手动测速：只标注各线路速度，不会自动切换，也不会跳到别的页面';
  lineRow.parentNode.insertBefore(fastBtn, lineRow.nextSibling);
  fastBtn.onclick = async () => {
    if (fastBtn.disabled) return;
    fastBtn.disabled = true;
    const oldTxt = fastBtn.textContent;
    try {
      const entries = d.sources.map((s, si) => ({ si, flag: s.flag, url: ((s.episodes || [])[0] || {}).url }))
        .filter((x) => x.url);
      if (!entries.length) { toast('没有可测速的线路', 3000); return; }
      fastBtn.textContent = '测速中…（共 ' + entries.length + ' 条）';
      const res = await api.speedTest(entries.map((x) => ({ key: String(x.si), url: x.url })));
      if (S.view !== 'detail') return;
      const rows = entries.map((x) => {
        const r = (res || []).find((y) => String(y.key) === String(x.si)) || {};
        return { si: x.si, flag: x.flag, ok: !!(r.ok && r.bps > 0), bps: r.bps || 0, reason: r.reason, error: r.error };
      });
      paintBps(rows);
      const okOnes = rows.filter((r) => r.ok).sort((a, b) => b.bps - a.bps);
      if (!okOnes.length) {
        const why = [...new Set(rows.map((r) => reasonTag(r.reason)))].join('、');
        toast('本站 ' + rows.length + ' 条线路都不可用（' + why + '）。点下面的「全部线路」换个站试试', 5000);
        return;
      }
      const best = okOnes[0];
      toast('测速完成：' + okOnes.length + '/' + rows.length + ' 条可用，最快是「' + best.flag + '」' + best.bps.toFixed(1) + 'M。点该线路即可切换，不会自动跳', 6000);
    } catch (e) {
      toast('测速失败：' + String((e && e.message) || e).slice(0, 60), 3500);
    } finally {
      fastBtn.disabled = false;
      fastBtn.textContent = oldTxt;
    }
  };

  // ---- 全部线路汇总：本站各线路 + 其他站同名片源线路，平铺成一个列表自己挑 ----
  const allBox = el('div', 'all-lines');
  const allHead = el('div', 'sec-title', '全部线路');
  const allTip = el('div', 'muted', '这里的线路来自本站各条线路和其他站点的同名片源。速度需要点按钮才测，测完按快慢排在上面；点哪一条就播哪一条，不会自动跳。');
  const allBar = el('div', 'row');
  const collectBtn = el('button', 'btn', '🔎 测速并排序');
  const allCount = el('span', 'muted', '正在汇集其他站点的线路…');
  allBar.append(collectBtn, allCount);
  const allList = el('div', 'all-line-list');
  allBox.append(allHead, allTip, allBar, allList);
  fastBtn.parentNode.insertBefore(allBox, fastBtn.nextSibling);

  let allRows = [];
  let allLoaded = false;
  const paintAll = (rows) => {
    clear(allList);
    if (!rows.length) { allList.append(el('div', 'muted', '没有可用的线路')); return; }
    rows.forEach((x) => {
      const b = el('button', 'btn all-line-item');
      const nameEl = el('span', 'all-line-name', (x.isCur ? '★ 本站 ' : '') + x.siteName + ' · ' + x.flag);
      const sp = el('span', 'all-line-speed');
      if (x.web) { sp.textContent = '网页地址'; sp.classList.add('slow'); sp.title = '这条线路给的是网页播放页，不是视频直链，程序解不出来'; }
      else if (x.reason) { sp.textContent = reasonTag(x.reason); sp.classList.add('slow'); sp.title = x.error || ''; }
      else if (x.bps == null) sp.textContent = '未测';
      else if (x.bps > 0) {
        sp.textContent = (x.bps >= 1 ? '快 ' : '慢 ') + x.bps.toFixed(1) + 'M';
        sp.classList.add(x.bps >= 1 ? 'fast' : (x.bps >= 0.4 ? 'mid' : 'slow'));
      } else { sp.textContent = '连不上'; sp.classList.add('slow'); }
      b.append(nameEl, sp);
      b.onclick = () => {
        const t = video.currentTime || 0;
        if (x.web) { toast('这条是「' + x.siteName + '」的网页播放页，不是视频直链，程序解不出来。换别的线路吧', 4500); return; }
        if (x.isCur) {
          switchTo(x.lineIdx, t, curEpIdx);
          setStatus('已切到本站线路「' + x.flag + '」');
        } else {
          openDetail(x.site, x.it, { noPush: true, forceT: t, epIdx: curEpIdx, lineIdx: x.lineIdx });
        }
      };
      allList.append(b);
    });
  };

  const gatherAll = async () => {
    const rows = [];
    d.sources.forEach((s, si) => {
      const eps = s.episodes || [];
      const ep = eps[Math.min(curEpIdx, eps.length - 1)] || eps[0];
      if (ep && ep.url) rows.push({ site, siteName: site.name, it, lineIdx: si, flag: s.flag, url: ep.url, isCur: true, bps: null, web: !/\.(m3u8|mp4|flv|webm|mkv)(\?|$)/i.test(ep.url) });
    });
    try {
      const hits = await findAlt(d.name, site.key);
      const jobs = hits.slice(0, 8).map((h) => (async () => {
        const rr = await api.detail(h.s.api, h.it.id);
        if (!rr.ok || !rr.item.sources) return [];
        const list = [];
        rr.item.sources.slice(0, 4).forEach((s, si) => {
          const eps = s.episodes || [];
          const ep = eps[Math.min(curEpIdx, eps.length - 1)] || eps[0];
          if (ep && ep.url && /\.m3u8/i.test(ep.url)) {
            list.push({ site: h.s, siteName: h.s.name, it: h.it, lineIdx: si, flag: s.flag, url: ep.url, isCur: false, bps: null });
          }
        });
        return list;
      })());
      const more = await Promise.all(jobs);
      more.forEach((l) => { l.forEach((x) => rows.push(x)); });
    } catch (e) { /* 汇总失败不影响本地线路 */ }
    const seen = {};
    allRows = rows.filter((x) => {
      const k = (x.url || '').split('?')[0];
      if (!k || seen[k]) return false;
      seen[k] = 1; return true;
    }).slice(0, 30);
    allLoaded = true;
    paintAll(allRows);
    allCount.textContent = '共 ' + allRows.length + ' 条（未测速）';
  };
  // 进详情后稍等再静默汇总（不测速、不跳转），先让片子播起来，别抢带宽
  setTimeout(() => { if (S.view === 'detail' && !allLoaded) gatherAll(); }, 3500);

  collectBtn.onclick = async () => {
    if (collectBtn.disabled) return;
    collectBtn.disabled = true;
    const oldTxt = collectBtn.textContent;
    try {
      if (!allLoaded) await gatherAll();
      if (!allRows.length) { toast('没有可测速的线路', 3000); return; }
      collectBtn.textContent = '测速中…（' + allRows.length + ' 条）';
      const res = await api.speedTest(allRows.map((x, i) => ({ key: String(i), url: x.url })));
      if (S.view !== 'detail') return;
      allRows.forEach((x, i) => {
        const r = (res || []).find((y) => String(y.key) === String(i)) || {};
        x.bps = (r.ok && r.bps > 0) ? r.bps : -1;
        x.reason = r.reason;
        x.error = r.error;
        if (r.ok && !x.web) x.web = false;
      });
      allRows.sort((a, b) => (b.bps > 0 ? b.bps : -1) - (a.bps > 0 ? a.bps : -1));
      paintAll(allRows);
      const okOnes = allRows.filter((x) => x.bps > 0);
      allCount.textContent = okOnes.length ? ('可用 ' + okOnes.length + '/' + allRows.length + '，最快在第一条') : ('全部连不上（' + allRows.length + ' 条）');
      toast(okOnes.length ? ('测速完成，最快：' + okOnes[0].siteName + ' · ' + okOnes[0].flag + ' ' + okOnes[0].bps.toFixed(1) + 'M，点它就播') : '所有线路都连不上', 5000);
    } catch (e) {
      toast('测速失败：' + String((e && e.message) || e).slice(0, 60), 3500);
    } finally {
      collectBtn.disabled = false;
      collectBtn.textContent = oldTxt;
    }
  };

  // 不再自动测速、不再自动切源：速度只在用户点「测线路速度」时获取，
  // 这样不会出现详情页里线路来回跳、甚至跳到别的片子上的情况。
}

function fillEps(src, wrapEl, playUrl, opt) {
  opt = opt || {};
  clear(wrapEl);
  const startIdx = (opt.startIdx != null && opt.startIdx < src.episodes.length) ? opt.startIdx : 0;
  src.episodes.forEach((ep, i) => {
    const b = el('div', 'ep' + (i === startIdx ? ' active' : ''), ep.name || ('第 ' + (i + 1) + ' 集'));
    b.onclick = () => {
      $$('.eps .ep', wrapEl).forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      playUrl(ep.url, ep, i, opt.lineIdx || 0, 0);
    };
    wrapEl.append(b);
  });
  const ep = src.episodes[startIdx];
  if (ep) playUrl(ep.url, ep, startIdx, opt.lineIdx || 0, (startIdx === (opt.startIdx || 0) ? (opt.resumeT || 0) : 0));
}

function startPlay(video, url, info) {
  info = info || {};
  if (S.player) { try { S.player.destroy(); } catch (e) {} S.player = null; }
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.preload = 'auto';
  setStatus('播放：' + url.slice(0, 90));

  S.cur = info;
  S.netRetry = 0;
  const resumeT = info.resumeT || 0;

  const applySeek = () => {
    if (resumeT > 3) {
      try { video.currentTime = resumeT; } catch (e) {}
      if (S.resumeTip) {
        S.resumeTip.style.display = '';
        clear(S.resumeTip);
        S.resumeTip.append(el('span', null, '已从上次看到的 ' + fmtTime(resumeT) + ' 继续播放' + (info.epName ? '（' + info.epName + '）' : '') + ' · '));
        const restart = el('span', 'resume-restart', '从头播');
        restart.onclick = () => {
          try { video.currentTime = 0; } catch (e) {}
          posDel(info.key);
          S.resumeTip.style.display = 'none';
        };
        S.resumeTip.append(restart);
      }
    } else if (S.resumeTip) {
      S.resumeTip.style.display = 'none';
    }
  };

  if (/\.m3u8/i.test(url) && window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({
      maxBufferLength: 60,
      maxMaxBufferLength: 240,
      backBufferLength: 30,
      maxStarvationDelay: 2,
      maxLoadingDelay: 2,
      // 起播优先：先上最低码率把画面顶出来，再交给 ABR 自动升清晰度。
      // 以前交给 ABR 自己挑，首片常常直接挑一个高码率分片，光等第一片就要三四秒。
      startLevel: 0,
      capLevelToPlayerSize: true,
      // 坏线路要快认错：以前 manifest 20 秒、分片 16 秒、还各重试 8 次，一条死链能耗掉一分多钟。
      manifestLoadingTimeOut: 8000,
      manifestLoadingMaxRetry: 2,
      levelLoadingTimeOut: 8000,
      levelLoadingMaxRetry: 3,
      fragLoadingTimeOut: 8000,
      fragLoadingMaxRetry: 3,
      fragLoadingRetryDelay: 400,
      enableWorker: true,
      abrEwmaDefaultEstimate: 1200000,
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(window.Hls.Events.ERROR, (_e, data) => {
      if (!data) return;
      if (!data.fatal) return;
      // 网络错误先原地重试一次，仍失败再走自动切源
      if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && (S.netRetry || 0) < 1) {
        S.netRetry = (S.netRetry || 0) + 1;
        setStatus('网络中断，正在重连…');
        try { hls.startLoad(); } catch (e) {}
        return;
      }
      setStatus('播放出错：' + (data.details || data.type));
      if (S.onStall) {
        const r = S.onStall(video.currentTime || 0);
        if (r && r.then) r.then((moved) => { if (!moved) S.stallSwitches = 99; });
        else if (!r) S.stallSwitches = 99;
      }
    });
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      applySeek();
      video.play().catch(() => {});
    });
    S.player = hls;
  } else {
    video.src = url;
    video.onloadedmetadata = () => applySeek();
    video.play().catch(() => {});
  }

  // 播放进度落盘：每 5 秒一次，暂停时立刻存，播完清掉
  if (S.saveTimer) clearInterval(S.saveTimer);
  S.saveTimer = setInterval(saveProgress, 5000);
  video.onpause = () => saveProgress();
  video.onended = () => { if (info.key) posDel(info.key); };

  // 卡顿检测：连续 2 次卡顿且持续时间超过 6 秒，就尝试换更快线路
  video.onwaiting = () => {
    const s = S.stall || (S.stall = { n: 0, at: Date.now() });
    s.n += 1;
    if (s.n === 1) { s.at = Date.now(); setStatus('缓冲中…'); }
  };
  video.onplaying = () => {
    const s = S.stall;
    if (!s) return;
    S.stall = null;
    setStatus('播放：' + url.slice(0, 90));
    if (s.n >= 2 && Date.now() - s.at > 6000 && S.onStall) {
      const r = S.onStall(video.currentTime || 0);
      if (r && r.then) r.then((moved) => { if (!moved) S.stallSwitches = 99; });
      else if (!r) S.stallSwitches = 99;
    }
  };
}

/* ---------------- 设置 ---------------- */
async function renderSettings(fromNav) {
  if (!fromNav) navPush();
  S.view = 'settings';
  const view = $('#view');
  clear(view);
  view.onscroll = null;
  view.classList.remove('home-view');
  buildNav(null);
  const topBar = el('div', 'top-bar');
  const backBtnTop = el('button', 'btn ghost back-sm', '← 返回');
  backBtnTop.onclick = () => navBack();
  topBar.append(backBtnTop);
  view.append(topBar);
  view.append(el('div', 'section-title', '界面主题'));
  const themeBox = el('div', 'theme-box');
  const themeLab = el('label', '', '配色');
  const themeSel = el('select');
  for (const t of THEMES) {
    const o = el('option', '', t.name);
    o.value = t.key;
    themeSel.append(o);
  }
  themeSel.value = themeKey(S.cfg && S.cfg.ui ? S.cfg.ui.theme : 'dark');
  const swatch = el('span', 'theme-swatch');
  const paintSwatch = (t) => {
    clear(swatch);
    for (const c of (t || THEMES[0]).colors) { const i = el('i'); i.style.background = c; swatch.append(i); }
  };
  paintSwatch(THEMES.find((t) => t.key === themeSel.value) || THEMES[0]);
  themeSel.onchange = async () => {
    const k = themeKey(themeSel.value);
    S.cfg.ui = S.cfg.ui || {};
    S.cfg.ui.theme = k;
    applyTheme(k);
    paintSwatch(THEMES.find((t) => t.key === k));
    await api.saveCfg(S.cfg);
    toast('主题已切换：' + THEMES.find((t) => t.key === k).name);
  };
  themeBox.append(themeLab, themeSel, swatch);
  view.append(themeBox);
  view.append(el('div', 'loading', '切换后立即生效并写入配置，下次启动还是这个配色。'));

  /* ---- 网络加速（内置内核） ---- */
  view.append(el('div', 'section-title', '网络加速'));
  const px = await api.proxyGet();
  const pxBox = el('div', 'theme-box');
  const pxOn = el('input');
  pxOn.type = 'checkbox';
  pxOn.checked = !!px.on;
  const pxOnLab = el('label', '', '启用网络加速（内置内核，随播放器一起开关）');
  pxOnLab.prepend(pxOn);

  const pxPort = el('input');
  pxPort.type = 'number';
  pxPort.value = px.port || 17897;
  pxPort.style.cssText = 'width:96px;padding:8px 10px;border-radius:10px;border:1px solid var(--line);background:var(--bg2);color:var(--txt)';
  const pxPortLab = el('label', '', '本地端口 ');
  pxPortLab.style.cssText = 'color:var(--dim)';
  pxPortLab.append(pxPort);

  const pxSub = el('input');
  pxSub.type = 'text';
  pxSub.placeholder = '订阅地址（clash 格式），填一次就行';
  pxSub.value = px.sub || '';
  pxSub.style.cssText = 'flex:1;min-width:420px;padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg2);color:var(--txt)';

  const pxSave = el('button', 'btn primary', '保存并应用');
  const pxTest = el('button', 'btn ghost', '测试连接');
  const pxStat = el('span', 'loading', '');
  const pxMsg = el('div', 'loading', '');

  pxBox.append(pxOnLab, pxPortLab, pxSave, pxTest, pxStat);
  pxBox.style.cssText += ';flex-wrap:wrap;gap:10px;align-items:center';
  view.append(pxBox);
  const pxSubRow = el('div');
  pxSubRow.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:10px';
  pxSubRow.append(pxSub);
  view.append(pxSubRow, pxMsg);

  const paintStat = (r) => {
    pxStat.textContent = r.on ? (r.core ? '● 内核运行中 · 端口 ' + (r.port || 17897) : '● 已开启（内核未运行）') : '○ 未启用';
    pxStat.style.color = r.core ? 'var(--ok, #48c774)' : 'var(--dim)';
  };
  paintStat({ ...px, core: px.core });
  pxMsg.textContent = px.hasCore
    ? '打开后播放器自己起内核，不用另开代理软件；关掉播放器内核跟着退出。'
    : '缺少内核文件 core\\mihomo.exe，内置加速不可用（把该文件放到播放器目录的 core 文件夹里）。';
  // 内核起不来必须写在这儿：不然首页只会显示「所有站点都没响应」，看不出根子在加速上
  try {
    const cs = await api.coreStatus();
    if (cs && !cs.running && px.on) {
      pxMsg.textContent = '内核没起来：' + (cs.error || '原因未知')
        + '。这期间播放器按直连走，被墙的站会连不上。点「测试连接」可重试。';
      pxMsg.style.color = '#e6a23c';
    }
  } catch (e) { /* 老版本主进程没有这个接口，忽略 */ }

  pxSave.onclick = async () => {
    pxSave.disabled = true;
    pxMsg.textContent = '正在应用…';
    const r = await api.proxySet({
      on: pxOn.checked,
      mode: 'builtin',
      addr: '',
      port: parseInt(pxPort.value, 10) || 17897,
      sub: pxSub.value.trim(),
    });
    pxSave.disabled = false;
    const now = await api.proxyGet();
    paintStat(now);
    pxMsg.textContent = r.ok
      ? (now.core ? '已启用，采集站请求走 127.0.0.1:' + now.port + '（立即生效，不用重启）' : '已保存，但内核没起来，检查订阅地址')
      : '保存失败：' + r.error;
    toast(r.ok && now.core ? '网络加速已开启' : (r.ok ? '已保存' : '保存失败'));
  };
  pxTest.onclick = async () => {
    pxMsg.textContent = '正在测速…（首次要等内核起来，10 秒左右）';
    const r = await api.proxyTest('');
    const lines = (r.results || []).map((x) => x.name + '：' + (x.status ? ('HTTP ' + x.status + '，' + x.ms + 'ms') : (x.error || '失败')));
    pxMsg.textContent = (r.ok ? '通了。' : '不通。') + ' ' + lines.join('；');
    const now = await api.proxyGet();
    paintStat(now);
    toast(r.ok ? '加速可用' : '加速不通');
  };

  /* ---- 找源：爬全网公开配置，测通了自动加 ---- */
  view.append(el('div', 'section-title', '找源（爬全网）'));
  const cwBox = el('div', 'theme-box');
  const cwRun = el('button', 'btn primary', '现在爬一遍');
  const cwStat = el('span', 'loading', '');
  cwBox.append(cwRun, cwStat);
  cwBox.style.cssText += ';flex-wrap:wrap;gap:10px;align-items:center';
  const cwList = el('div');
  cwList.style.cssText = 'margin-top:10px;display:flex;flex-direction:column;gap:6px';
  view.append(cwBox, cwList);
  view.append(el('div', 'loading', '做法：抓一批公开的 TVBox 配置清单 → 从里面正则捞采集接口 → 同一家站点只算一个（http/https、www、/at/xml 这些写法不重复计）→ 逐个试能不能返回条目 → 能返回的直接加进站点清单。内容跟别人雷同的会标黄，留不留你自己定。'));

  const paintCrawl = (data) => {
    clear(cwList);
    const added = (data && data.added) || [];
    if (!data || !data.time) { cwStat.textContent = '还没爬过。'; return; }
    cwStat.textContent = `上次：${fmtTime(data.time)} · 抓了 ${data.seeds} 个清单，捞出 ${data.found} 个候选，新增 ${added.length} 个可用源`;
    for (const a of added) {
      const row = el('div');
      row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 10px;border:1px solid var(--line);border-radius:10px;background:var(--bg2);font-size:13px';
      const dot = el('span', '', '●');
      dot.style.cssText = 'color:#48c774';
      const nm = el('span', '', a.name || a.host);
      nm.style.cssText = 'min-width:110px;color:var(--txt)';
      const apiTxt = el('span', '', a.api);
      apiTxt.style.cssText = 'flex:1;color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px';
      const meta = el('span', '', `${a.count} 条 · ${a.ms}ms`);
      meta.style.cssText = 'color:var(--dim);font-size:12px';
      const rm = el('button', 'btn ghost', '移除');
      rm.style.cssText += ';padding:4px 12px;font-size:12px';
      rm.onclick = async () => {
        const cur = S.cfg.sites || [];
        const i = cur.findIndex((s) => s.key === a.key || s.api === a.api);
        if (i >= 0) {
          // 记进 removedSites：不记的话下次启动 loadCfg 会按内置站点把它补回来
          const gone = cur[i];
          cur.splice(i, 1);
          if (gone && gone.key) {
            if (!Array.isArray(S.cfg.removedSites)) S.cfg.removedSites = [];
            if (S.cfg.removedSites.indexOf(gone.key) < 0) S.cfg.removedSites.push(gone.key);
          }
        }
        await api.saveCfg(S.cfg);
        toast('已移除 ' + (a.name || a.host));
        data.added = added.filter((x) => x !== a);
        paintCrawl(data);
      };
      row.append(dot, nm, apiTxt, meta, rm);
      if (a.dupOf) {
        const dup = el('span', '', '内容与 ' + a.dupOf + ' 雷同');
        dup.style.cssText = 'color:#e6a23c;font-size:12px';
        row.insertBefore(dup, rm);
      }
      cwList.append(row);
    }
  };

  paintCrawl(await api.crawlLast());
  api.onCrawlProgress((p) => {
    if (p.type === 'start') cwStat.textContent = '开始爬：先抓配置清单…';
    else if (p.type === 'seed') cwStat.textContent = `抓清单 ${p.done}/${p.total}，已捞到 ${p.found} 个候选接口…`;
    else if (p.type === 'test') cwStat.textContent = `测接口 ${p.done}/${p.total}，已通过 ${p.passed} 个…`;
    else if (p.type === 'done') {
      paintCrawl(p.data);
      if (p.data.added.length) toast(`找到 ${p.data.added.length} 个能用的新源，已加进播放器`);
    }
  });
  cwRun.onclick = async () => {
    cwRun.disabled = true;
    cwStat.textContent = '开始爬…（清单多，跑完要一两分钟）';
    const r = await api.crawlRun();
    cwRun.disabled = false;
    if (!r.ok) { cwStat.textContent = '没爬成：' + (r.error || '未知原因'); return; }
    paintCrawl(r);
    toast(r.added.length ? `加了 ${r.added.length} 个新源` : '这轮没找到新的可用源');
  };

  /* ---- 源巡检（爬一遍看谁还活着） ---- */
  view.append(el('div', 'section-title', '源巡检'));
  const ckInfo = await api.checkAutoGet();
  const dropInfo = await api.dropGet();
  const ckBox = el('div', 'theme-box');
  const ckAuto = el('input');
  ckAuto.type = 'checkbox';
  ckAuto.checked = ckInfo.auto !== false;
  const ckAutoLab = el('label', '', '每次打开播放器自动爬一遍');
  ckAutoLab.prepend(ckAuto);
  const ckRun = el('button', 'btn primary', '立即爬一遍');
  const ckStat = el('span', 'loading', '');
  const ckDrop = el('input');
  ckDrop.type = 'checkbox';
  ckDrop.checked = dropInfo.on !== false;
  const ckDropLab = el('label', '', `连续 ${dropInfo.fails} 轮没内容、且拖过 ${dropInfo.days} 天，就自动删掉这个源`);
  ckDropLab.prepend(ckDrop);
  ckBox.append(ckAutoLab, ckDropLab, ckRun, ckStat);
  ckBox.style.cssText += ';flex-wrap:wrap;gap:10px;align-items:center';
  const ckList = el('div');
  ckList.style.cssText = 'margin-top:10px;display:flex;flex-direction:column;gap:6px';
  view.append(ckBox, ckList);

  // 时间格式化。注意这里必须用函数声明（会提升），不能用 const 箭头函数：
  // 「找源」那块在它上面就调用了，const 会撞上暂时性死区直接抛错，把后面所有设置项一起带走。
  function fmtTime(t) {
    if (!t) return '还没爬过';
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  const paintCheck = async (data) => {
    clear(ckList);
    const items = (data && data.items) || [];
    if (!items.length) {
      ckStat.textContent = '还没爬过，点「立即爬一遍」看看哪些源还活着。';
      return;
    }
    const okN = items.filter((x) => x.ok).length;
    ckStat.textContent = `上次：${fmtTime(data.time)} · ${okN}/${items.length} 个源有内容`;
    let health = {};
    try { health = (await api.checkHealth()) || {}; } catch (e) { health = {}; }
    for (const it of items) {
      const row = el('div');
      row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 10px;border:1px solid var(--line);border-radius:10px;background:var(--bg2);font-size:13px';
      const dot = el('span', '', it.ok ? '●' : '○');
      dot.style.cssText = 'color:' + (it.ok ? '#48c774' : '#c05050');
      const nm = el('span', '', it.name || it.key);
      nm.style.cssText = 'min-width:120px;color:var(--txt)';
      const st = el('span', '', it.ok ? `${it.count} 条 · ${it.ms}ms` : (it.error || '不通'));
      st.style.cssText = 'flex:1;color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      // 连着几轮没内容就摆到明面上：再撑几轮它自己就没了
      const rec = health[it.key];
      if (rec && rec.fails > 0) {
        const w = el('span', '', `已连续 ${rec.fails}/${dropInfo.fails} 轮没内容`);
        w.style.cssText = 'color:#e6a23c;font-size:12px;white-space:nowrap';
        row.append(dot, nm, st, w);
      } else {
        row.append(dot, nm, st);
      }
      const site = (S.cfg.sites || []).find((s) => s.key === it.key);
      const btn = el('button', 'btn ghost', site && site.enabled === false ? '启用' : '停用');
      btn.style.cssText += ';padding:4px 12px;font-size:12px';
      btn.onclick = async () => {
        if (!site) return;
        site.enabled = site.enabled === false;
        await api.saveCfg(S.cfg);
        toast((site.name || site.key) + (site.enabled ? ' 已启用' : ' 已停用') + '，下次刷新生效');
        paintCheck(data);
      };
      row.append(btn);
      ckList.append(row);
    }
  };

  paintCheck(await api.checkGet());
  ckAuto.onchange = async () => {
    await api.checkAutoSet(ckAuto.checked);
    toast(ckAuto.checked ? '每次打开都会自动爬一遍' : '已关闭自动巡检');
  };
  ckDrop.onchange = async () => {
    const r = await api.dropSet(ckDrop.checked);
    if (!r || !r.ok) { toast('没存上：' + ((r && r.error) || '未知原因')); return; }
    toast(ckDrop.checked
      ? `开着：连续 ${dropInfo.fails} 轮没内容、且拖过 ${dropInfo.days} 天就自动删`
      : '已关闭自动删除，没内容的源会一直留着');
  };
  api.onCheckProgress((p) => {
    if (p.type === 'start') ckStat.textContent = '正在爬，逐个站试接口…';
    else if (p.type === 'one') ckStat.textContent = `正在爬：${p.done}/${p.total}，刚测完 ${p.item.name || p.item.key}`;
    else if (p.type === 'done') {
      paintCheck(p.data);
      if (p.dropped && p.dropped.length) {
        toast('已自动删掉 ' + p.dropped.length + ' 个长期没内容的源：'
          + p.dropped.map((x) => x.name || x.key).join('、'), 8000);
      }
    }
  });
  ckRun.onclick = async () => {
    ckRun.disabled = true;
    ckStat.textContent = '正在爬，逐个站试接口…（走加速的站会慢一点）';
    const r = await api.checkRun();
    ckRun.disabled = false;
    if (!r.ok) { ckStat.textContent = '没爬成：' + (r.error || '未知原因'); return; }
    paintCheck(r);
    toast(`爬完了：${r.okCount}/${r.total} 个源有内容`);
  };

  siteBlock();   // 接口列表放在最前面，进来就能关掉不用的站

  view.append(el('div', 'section-title', '演员索引'));
  view.append(el('div', 'loading', '采集站的搜索接口只认片名，不认演员名。这里把各站影片的主演信息抓到本地建索引，之后搜演员（如「周星驰」「汤姆·克鲁斯」）就能直接出作品。索引存在 data/actor-index.json。'));
  const idxStat = el('div', 'loading', '正在读取索引…');
  view.append(idxStat);
  const idxBtns = el('div');
  idxBtns.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-top:8px';
  const buildBtn = el('button', 'btn primary', '建立 / 继续索引');
  const rebuildBtn = el('button', 'btn ghost', '从头重建');
  const stopBtn = el('button', 'btn ghost', '停止');
  idxBtns.append(buildBtn, rebuildBtn, stopBtn);
  view.append(idxBtns);
  const idxProg = el('div', 'loading', '');
  idxProg.id = 'actor-prog';
  view.append(idxProg);

  const refreshStats = async () => {
    const s = await api.actorStats();
    const pages = (s.sites || []).reduce((a, x) => a + (x.donePages || 0), 0);
    const fullSites = (s.sites || []).filter((x) => x.complete).length;
    idxStat.textContent = '已收录 ' + s.films + ' 部影片 / ' + s.actors + ' 位演员；'
      + '各站已抓 ' + pages + ' 页' + (fullSites ? '，' + fullSites + ' 个站已抓到底' : '（每站约 220 页，越往后越老）')
      + (s.builtAt ? '；更新于 ' + new Date(s.builtAt).toLocaleString('zh-CN') : '')
      + (s.running ? '；索引进行中' : '');
  };
  buildBtn.onclick = async () => {
    const r = await api.actorBuild({ pagesPerSite: 200 });
    toast(r.started ? '索引任务已开始，可回首页继续用，进度在下方显示' : '索引已经在跑了', 3000);
    refreshStats();
  };
  rebuildBtn.onclick = async () => {
    const r = await api.actorBuild({ pagesPerSite: 200, restart: true });
    toast(r.started ? '已从头重建索引' : '索引已经在跑了', 3000);
    refreshStats();
  };
  stopBtn.onclick = async () => { const r = await api.actorStop(); toast(r.stopping ? '正在停止…' : '当前没有在跑的索引任务'); };
  refreshStats();
  if (ACTOR_PROG) idxProg.textContent = actorProgText(ACTOR_PROG);

  /* 接口列表：原来这里引用了一个没定义的 hint，一执行就抛错，整块压根没渲染出来。
     现在补上说明，并把「共几个 / 启用几个」和批量开关一起做出来。 */
  function siteBlock() {
    view.append(el('div', 'section-title', '接口（片源）'));
    view.append(el('div', 'loading', '一个接口就是一家采集站，名字和地址都能直接改。取消勾选「启用」后，这个站不参与首页聚合和搜索，但配置不会删，随时能再打开。改完点下面的「保存并同步」。'));

    const stat = el('div', 'loading', '');
    view.append(stat);

    const quick = el('div');
    quick.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin:8px 0 12px';
    const allOn = el('button', 'btn ghost', '全部启用');
    const allOff = el('button', 'btn ghost', '全部停用');
    quick.append(allOn, allOff);
    view.append(quick);

    const list = el('div', 'site-list');
    view.append(list);

    const rows = [];
    const paintStat = () => {
      const on = rows.filter((r) => r.enabled).length;
      stat.textContent = '共 ' + rows.length + ' 个接口，已启用 ' + on + ' 个' + (rows.length - on ? '，停用 ' + (rows.length - on) + ' 个' : '');
    };
    const draw = () => {
      clear(list);
      for (const r of rows) {
        const row = el('div', 'site-row');
        const nameIn = el('input'); nameIn.type = 'text'; nameIn.value = r.name; nameIn.title = '站点名';
        nameIn.oninput = () => { r.name = nameIn.value; };
        const apiIn = el('input'); apiIn.type = 'text'; apiIn.value = r.api; apiIn.title = '接口地址';
        apiIn.oninput = () => { r.api = apiIn.value; };
        const en = el('label', 'switch');
        const enCb = el('input'); enCb.type = 'checkbox'; enCb.checked = !!r.enabled;
        enCb.onchange = () => { r.enabled = enCb.checked; paintStat(); };
        en.append(enCb, document.createTextNode('启用'));
        const se = el('label', 'switch');
        const seCb = el('input'); seCb.type = 'checkbox'; seCb.checked = r.searchable !== false && r.searchable !== 0;
        seCb.onchange = () => { r.searchable = seCb.checked; };
        se.append(seCb, document.createTextNode('可搜索'));
        const del = el('button', 'btn ghost', '删除');
        del.onclick = () => { const i = rows.indexOf(r); if (i >= 0) rows.splice(i, 1); draw(); };
        row.append(nameIn, apiIn, en, se, del);
        list.append(row);
      }
      paintStat();
    };
    for (const s of (S.cfg.sites || [])) rows.push(Object.assign({}, s));
    draw();
    allOn.onclick = () => { rows.forEach((r) => { r.enabled = true; }); draw(); };
    allOff.onclick = () => { rows.forEach((r) => { r.enabled = false; }); draw(); };

  const btns = el('div');
    btns.style.marginTop = '16px';
    btns.style.display = 'flex';
    btns.style.gap = '10px';
    const addBtn = el('button', 'btn', '+ 新增站点');
    addBtn.onclick = () => {
      rows.push({ key: 's' + Date.now(), name: '新站点', api: '', enabled: true, searchable: true });
      draw();
    };
    const saveBtn = el('button', 'btn primary', '保存并同步');
    saveBtn.onclick = async () => {
      // 以前这里是重建对象，只挑 5 个字段写回去，forceBucket / forceSub / dropTypes
      // 这些「私享」「暗格」靠它们成型的扩展字段就被顺手抹掉了，两个大项直接消失。
      // 现在保留行里带的全部字段，只覆盖可编辑的那几个。
      S.cfg.sites = rows.map((r) => {
        const o = Object.assign({}, r);
        o.key = r.key || ('s' + Math.random().toString(36).slice(2, 8));
        o.name = (r.name || '').trim() || '未命名';
        o.api = (r.api || '').trim();
        o.enabled = !!r.enabled;
        o.searchable = !!r.searchable;
        return o;
      }).filter((r) => r.api);
      await api.saveCfg(S.cfg);
      toast('已保存，正在同步分类…');
      S.cats = null;
      await refreshCates(true);
      renderHome();
    };
    const cancelBtn = el('button', 'btn ghost', '放弃修改');
    cancelBtn.onclick = () => { S.cfg = null; boot(); };
    btns.append(addBtn, saveBtn, cancelBtn);
    view.append(btns);
  }

  // ---- 配置快照：换硬盘也不至于把站点、线路、订阅全丢了 ----
  view.append(el('div', 'section-title', '配置快照（防硬盘坏）'));
  view.append(el('div', 'loading', '每份快照只收「重建不出来」的东西：站点接口表、代理订阅、模块状态、本机预置站点。封面缓存、演员索引这些能重新生成的都不收，所以一份很小。每天第一次开机自动留一份；本机留最近 12 份，同时往另一块盘镜像最近 6 份——硬盘真挂了，本体那份也没了，得靠那边的。'));
  const snapBox2 = el('div', 'gh-box');
  const snapState = el('div', 'loading', '正在读取…');
  const snapRows = el('div');
  snapRows.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-top:10px';
  const snapBtns = el('div');
  snapBtns.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-top:10px';
  const snapMakeBtn = el('button', 'btn primary', '立即生成快照');
  const snapOpenBtn = el('button', 'btn ghost', '打开快照文件夹');
  snapBtns.append(snapMakeBtn, snapOpenBtn);
  snapBox2.append(snapState, snapBtns, snapRows);
  view.append(snapBox2);

  const fmtBytes = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  const loadSnaps = async () => {
    const r = await api.snapList();
    if (!r || !r.ok) { snapState.textContent = '快照目录读取失败'; return; }
    snapState.textContent = '快照位置：' + r.dir + (r.mirror ? '　镜像：' + r.mirror : '　（没找到第二块盘，只存本机）');
    snapRows.textContent = '';
    if (!r.items.length) { snapRows.append(el('div', 'empty', '还没有快照，点上面的「立即生成快照」')); return; }
    r.items.slice(0, 12).forEach((s) => {
      const row = el('div');
      row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 8px;border-radius:8px;background:rgba(255,255,255,.05)';
      row.append(el('span', null, s.at + '　v' + (s.version || '?') + '　' + s.files + ' 个文件　' + fmtBytes(s.bytes)));
      const rb = el('button', 'btn ghost', '恢复这份');
      rb.style.marginLeft = 'auto';
      rb.onclick = async () => {
        if (!confirm('用这份快照覆盖现在的站点、线路、订阅设置？恢复前会先自动存一份当前状态。')) return;
        rb.disabled = true; rb.textContent = '恢复中…';
        const rr = await api.snapRestore(s.id);
        rb.disabled = false; rb.textContent = '恢复这份';
        if (!rr || !rr.ok) { toast('恢复失败：' + ((rr && rr.error) || '未知原因')); return; }
        toast('已恢复 ' + rr.files + ' 个文件，重启后生效', 5000);
        loadSnaps();
      };
      row.append(rb);
      snapRows.append(row);
    });
  };
  loadSnaps();
  snapMakeBtn.onclick = async () => {
    snapMakeBtn.disabled = true; snapMakeBtn.textContent = '正在生成…';
    const r = await api.snapMake();
    snapMakeBtn.disabled = false; snapMakeBtn.textContent = '立即生成快照';
    if (!r || !r.ok) { toast('快照失败：' + ((r && r.error) || '未知原因')); return; }
    toast('已生成快照（' + r.files + ' 个文件）' + (r.mirror ? '，并镜像到 ' + r.mirror : ''), 5000);
    loadSnaps();
  };
  snapOpenBtn.onclick = () => { api.snapOpen(); };

  view.append(el('div', 'section-title', '在线更新（GitHub 同步）'));
  view.append(el('div', 'loading', '程序代码、分类逻辑、播放源列表都在 GitHub 仓库里。这里直接用 HTTP 下载源码包覆盖，不装 Git、不装任何别的软件。data 目录（配置、收藏、播放进度、演员索引）不动。仓库是公开的，不需要填令牌，直接点“检查更新”。'));
  const ghBox = el('div', 'gh-box');
  const ghRepo = el('input'); ghRepo.type = 'text'; ghRepo.placeholder = 'https://github.com/用户名/仓库名';
  const ghToken = el('input'); ghToken.type = 'password'; ghToken.placeholder = '访问令牌（公开仓库可留空）';
  const ghState = el('div', 'loading', '正在读取…');
  const ghBtns = el('div');
  ghBtns.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-top:10px';
  const checkBtn = el('button', 'btn primary', '检查更新');
  const applyBtn = el('button', 'btn ghost', '立即更新并重启');
  applyBtn.disabled = true;
  ghBtns.append(checkBtn, applyBtn);
  ghBox.append(ghRepo, ghToken, ghState, ghBtns);
  view.append(ghBox);

  api.ghStatus().then((s) => {
    ghRepo.value = s.repo || '';
    S.cfg.gh = Object.assign({}, S.cfg.gh || {}, { repo: s.repo, branch: s.branch, autoCheck: s.autoCheck });
    if (!S.cfg.gh.token && s.hasToken) { /* 已存过但读不到明文，保持占位提示 */ }
    ghToken.placeholder = s.hasToken ? '已保存令牌（留空则沿用）' : '访问令牌（公开仓库可留空）';
    ghState.textContent = '当前版本 ' + (s.localSha ? s.localSha.slice(0, 7) : '未知') + (s.localTime ? '（' + s.localTime + '）' : '') + '　分支 ' + s.branch + (s.hasToken ? '　已存令牌' : '　未存令牌');
  });
  const saveGh = async () => {
    const g2 = Object.assign({}, S.cfg.gh || {});
    g2.repo = ghRepo.value.trim();
    if (ghToken.value.trim()) g2.token = ghToken.value.trim();
    S.cfg.gh = g2;
    await api.saveCfg(S.cfg);
  };
  ghRepo.onchange = async () => { await saveGh(); toast('仓库地址已保存'); };
  ghToken.onchange = async () => { await saveGh(); toast(ghToken.value.trim() ? '令牌已保存到本机配置' : '令牌未修改'); };
  checkBtn.onclick = async () => {
    checkBtn.disabled = true;
    ghState.textContent = '正在从 GitHub 查询…';
    await saveGh();
    const r = await api.ghCheck();
    checkBtn.disabled = false;
    if (!r.ok) { ghState.textContent = '检查失败：' + r.error; return; }
    if (r.hasUpdate) {
      ghState.textContent = '发现新版本 ' + r.remoteSha.slice(0, 7) + (r.date ? '（' + r.date.replace('T', ' ').slice(0, 16) + '）' : '') + (r.message ? '：' + r.message : '');
      applyBtn.disabled = false;
    } else {
      ghState.textContent = '已经是最新的（' + (r.localSha ? r.localSha.slice(0, 7) : '未知') + '），远端最新 ' + r.remoteSha.slice(0, 7) + (r.date ? '（' + r.date.replace('T', ' ').slice(0, 16) + '）' : '');
      applyBtn.disabled = true;
    }
  };
  applyBtn.onclick = async () => {
    applyBtn.disabled = true;
    ghState.textContent = '正在下载并覆盖程序文件…';
    const r = await api.ghApply();
    if (!r.ok) { ghState.textContent = '更新失败：' + r.error; applyBtn.disabled = false; return; }
    ghState.textContent = '已更新到 ' + r.sha.slice(0, 7) + '（' + r.files + ' 个文件），正在重启…';
    await api.relaunch();
  };

  const info = el('div', 'loading');
  info.style.marginTop = '18px';
  api.info().then((i) => { info.textContent = '配置目录：' + i.dataDir + '　版本 ' + i.version; });
  view.append(info);

  // ---- 整包更新（重装级）：连内核一起换，换机重装用这个 ----
  view.append(el('div', 'section-title', '整包更新（重装级）'));
  view.append(el('div', 'loading', '上面的更新只换代码（src），几秒钟。整包更新会把 Electron 内核一起换掉，等于重装一遍，适合程序文件损坏或想彻底对齐远端。安装包在仓库 pkg\\ 目录里，切成几片下载、自动校验 sha256 再替换，本机 data 目录（收藏、进度、播放源配置）不会被动。注意：整包约 113MB，国内直连 GitHub 很慢，程序会自动走加速镜像，实测每秒 100KB 左右，大概 10~15 分钟，建议挂着别关。'));
  const pkBox = el('div', 'gh-box');
  const pkState = el('div', 'loading', '正在读取…');
  const pkBtns = el('div');
  pkBtns.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-top:10px';
  const pkCheckBtn = el('button', 'btn ghost', '检查安装包');
  const pkApplyBtn = el('button', 'btn primary', '下载整包并重装');
  pkApplyBtn.disabled = true;
  pkBtns.append(pkCheckBtn, pkApplyBtn);
  pkBox.append(pkState, pkBtns);
  view.append(pkBox);

  const showPack = (r) => {
    if (!r.ok) { pkState.textContent = '读取失败：' + r.error; return; }
    if (r.none) { pkState.textContent = '仓库里还没有安装包（pkg/pack.json 不存在）'; return; }
    if (r.hasUpdate) {
      pkState.textContent = '远端安装包 v' + r.remote + '（' + r.parts + ' 片，共 ' + r.sizeMB + ' MB，' + (r.built || '') + '），本机 ' + (r.local ? 'v' + r.local : '未重装过');
      pkApplyBtn.disabled = false;
    } else {
      pkState.textContent = '本机整包已是 v' + r.local + '，与远端一致';
      pkApplyBtn.disabled = true;
    }
  };
  api.ghPackCheck().then(showPack);
  pkCheckBtn.onclick = async () => {
    pkCheckBtn.disabled = true;
    pkState.textContent = '正在查询安装包…';
    const r = await api.ghPackCheck();
    pkCheckBtn.disabled = false;
    showPack(r);
  };
  if (api.onPackProgress) {
    api.onPackProgress((d) => { pkState.textContent = d.text || ''; });
  }
  pkApplyBtn.onclick = async () => {
    if (!confirm('将下载整包并覆盖程序文件，程序会退出后自动重启。收藏和播放进度保留。继续？')) return;
    pkApplyBtn.disabled = true;
    pkState.textContent = '正在准备…';
    const r = await api.ghPackApply();
    if (!r.ok) { pkState.textContent = '整包更新失败：' + r.error; pkApplyBtn.disabled = false; return; }
    pkState.textContent = '已下载 v' + r.version + '，程序即将退出并替换文件…';
  };

  // ---- 自愿赞助（不接任何支付接口，只是摆两张收款码） ----
  view.append(el('div', 'section-title', '自愿赞助'));
  view.append(el('div', 'loading', '这软件是自己写着用的，不收费、不挂广告、也没有会员。想请喝杯水就扫下面任意一张码，金额随意；不扫完全不影响任何功能，也不会有任何提示或限制。'));
  const sponsorBtn = el('button', 'btn ghost', '打开收款码');
  sponsorBtn.style.marginTop = '10px';
  sponsorBtn.onclick = () => openSponsor();
  view.append(sponsorBtn);
}

// 赞助弹层：两张码并排，点遮罩或按 Esc 关闭
function openSponsor() {
  const mask = el('div', 'mask');
  const box = el('div', 'modal');
  const head = el('div', 'modal-head');
  head.append(el('div', 'modal-title', '自愿赞助'));
  const close = el('button', 'btn ghost modal-x', '关闭');
  close.onclick = () => mask.remove();
  head.append(close);
  box.append(head);
  box.append(el('div', 'modal-note', '两张码二选一即可。这是收款码，不是付款请求——不给也照常用。'));

  const grid = el('div', 'qr-grid');
  const items = [
    { src: 'assets/sponsor-alipay-crop.jpg', name: '支付宝', tip: '支付宝「扫一扫」' },
    { src: 'assets/sponsor-wechat-crop.png', name: '微信支付', tip: '微信「扫一扫」' },
  ];
  for (const it of items) {
    const card = el('div', 'qr-card');
    const img = el('img', 'qr-img');
    img.src = it.src;
    img.alt = it.name;
    card.append(img);
    card.append(el('div', 'qr-name', it.name));
    card.append(el('div', 'qr-tip', it.tip));
    grid.append(card);
  }
  box.append(grid);
  mask.append(box);
  mask.onclick = (e) => { if (e.target === mask) mask.remove(); };
  document.body.append(mask);
  const onKey = (e) => {
    if (e.key === 'Escape') { mask.remove(); document.removeEventListener('keydown', onKey); }
  };
  document.addEventListener('keydown', onKey);
}

/* ---------------- 事件绑定 ---------------- */
let ACTOR_PROG = null;
function actorProgText(p) {
  if (!p) return '';
  if (p.finished) return ('索引已结束' + (p.stopped ? '（手动停止）' : '') + '：新增 ' + (p.added || 0) + ' 部，累计 ' + p.films + ' 部 / ' + p.actors + ' 位演员，用时 ' + p.elapsed + ' 秒');
  if (p.error) return '索引出错：' + p.error;
  if (p.siteFinished) return '『' + p.site + '』完成，累计 ' + p.films + ' 部 / ' + p.actors + ' 位演员';
  const tails = [];
  if (p.page) tails.push('第 ' + p.page + ' 页');
  if (p.pct != null) tails.push(p.pct + '%');
  tails.push('新增 ' + (p.added || 0));
  tails.push('累计 ' + p.films + ' 部');
  return '正在抓取『' + p.site + '』 ' + tails.join(' · ') + '（已用 ' + p.elapsed + ' 秒）';
}
if (window.api && api.onActorProgress) {
  api.onActorProgress((p) => {
    ACTOR_PROG = Object.assign({}, p);
    const box = $('#actor-prog');
    if (box) box.textContent = actorProgText(p);
    if (p.finished) toast(actorProgText(p), 4000);
  });
}
if ($('#btn-home')) $('#btn-home').onclick = () => { if (S.cfg) renderHome(); };
$('#btn-settings').onclick = () => { if (S.cfg) renderSettings(); };
if ($('#btn-resume')) $('#btn-resume').onclick = () => { if (S.cfg) renderResume(); };
$('#btn-sponsor').onclick = () => openSponsor();
$('#q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const kw = $('#q').value.trim();
    if (!kw) { toast('先输入关键词'); return; }
    if (!S.cfg) { toast('正在初始化，稍等'); return; }
    doSearch(kw);
    $('#view').scrollTop = 0;
  }
});

boot();


/* 调试用：把运行状态挂到 window 上，方便排查 */
window.__khS = S;

