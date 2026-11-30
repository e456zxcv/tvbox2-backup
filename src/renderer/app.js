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

/* ---------------- 分类规则 ---------------- */
const SKIP = /(解说|演员|明星|资讯|新闻|预告|花絮|福利|片花|榜单|未分类|专题)/;
const BUCKETS = [
  { name: '伦理片', re: /伦理|写真|三级|里番|成人|情色/ },
  { name: '电影', re: /电影|影院/ },
  { name: '电视剧', re: /电视剧|连续剧|电视|剧集|国产剧|美剧|韩剧|日剧|港剧|台剧|泰剧/ },
  { name: '动漫', re: /动漫|动画|番剧|漫画|漫剧/ },
  { name: '短剧', re: /短剧|微剧|竖屏/ },
  { name: '纪录片', re: /纪录|记录|纪实/ },
  { name: '综艺', re: /综艺|真人秀|脱口秀/ },
  { name: '体育', re: /体育|赛事|足球|篮球|台球/ },
  { name: '少儿', re: /少儿|儿童|亲子|幼教|益智/ },
];
const ORDER = ['电影', '伦理片', '电视剧', '动漫', '综艺', '纪录片', '短剧', '体育', '少儿'];
const SUBS = {
  电影: [
    { name: '动作', re: /动作/ }, { name: '喜剧', re: /喜剧/ }, { name: '爱情', re: /爱情|言情/ },
    { name: '科幻', re: /科幻/ }, { name: '恐怖', re: /恐怖|惊悚/ }, { name: '剧情', re: /剧情/ },
    { name: '战争', re: /战争/ }, { name: '犯罪', re: /犯罪/ }, { name: '悬疑', re: /悬疑/ },
    { name: '动画', re: /动画|动漫/ }, { name: '古装', re: /古装|武侠/ },
  ],
  伦理片: [
    { name: '韩国伦理', re: /^韩国/ }, { name: '日本伦理', re: /^日本/ },
    { name: '西方伦理', re: /^西方|^欧美/ }, { name: '港台三级', re: /^港台|三级/ },
    { name: '写真热舞', re: /^写真|热舞|图集/ }, { name: '里番动漫', re: /^里番/ },
    { name: '伦理片', re: /^伦理(片)?$/ }, { name: '其他伦理', re: /伦理|三级|写真/ },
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
  体育: [{ name: '足球', re: /足球/ }, { name: '篮球', re: /篮球/ }, { name: '网球', re: /网球/ }, { name: '台球', re: /台球|斯诺克/ }, { name: '其他', re: /其他|综合/ }, { name: 'UFC', re: /UFC|MMA|格斗|拳击|搏击/i }],
  纪录片: [{ name: '纪录片', re: /纪录|记录|纪实/ }],
  少儿: [{ name: '少儿', re: /少儿|儿童|亲子/ }],
};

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
function collectLeaves(classes) {
  const byId = new Map(classes.map((c) => [c.id, c]));
  const parents = new Set(classes.filter((c) => String(c.pid) !== '0').map((c) => c.pid));
  const out = [];
  for (const leaf of classes) {
    if (!leaf.id || !leaf.name) continue;
    if (parents.has(leaf.id)) continue;
    const chain = ancestry(leaf, byId);
    if (chain.some((c) => SKIP.test(c.name))) continue;
    let bucket = null;
    for (const c of chain) { const b = bucketOf(c.name); if (b) { bucket = b; break; } }
    if (!bucket) continue;
    out.push({ id: leaf.id, bucket, sub: subOf(bucket, leaf.name) });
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
};
const enabledSites = () => (S.cfg ? S.cfg.sites.filter((s) => s.enabled) : []);
const siteByKey = (k) => (S.cfg ? S.cfg.sites.find((s) => s.key === k) : null);

/* ---------------- 启动 ---------------- */
async function boot() {
  S.cfg = await api.loadCfg();
  renderHome();
  // 后台拉分类
  refreshCates(false);
}

async function refreshCates(silent = true) {
  const sites = enabledSites();
  setStatus('正在同步 ' + sites.length + ' 个站点的分类…');
  await Promise.all(sites.map(async (s) => {
    const r = await api.cates(s.api);
    S.catesOk[s.key] = r;
  }));
  S.cats = buildCats();
  const bad = Object.entries(S.catesOk).filter(([, v]) => !v.ok);
  setStatus('分类就绪：' + sites.length + ' 个站点' + (bad.length ? ('，' + bad.length + ' 个不可用：' + bad.map(([k]) => (siteByKey(k) || {}).name || k).join('、') + '（' + (bad[0][1].error || '') + '）') : ''));
  if (!silent) renderHome();
}

function buildCats() {
  const out = new Map();
  for (const s of enabledSites()) {
    const r = S.catesOk[s.key];
    if (!r || !r.ok) continue;
    for (const leaf of collectLeaves(r.classes)) {
      if (!out.has(leaf.bucket)) out.set(leaf.bucket, { subs: new Map(), sites: new Set() });
      const b = out.get(leaf.bucket);
      b.sites.add(s.key);
      if (!b.subs.has(leaf.sub)) b.subs.set(leaf.sub, new Map());
      const m = b.subs.get(leaf.sub);
      if (!m.has(s.key)) m.set(s.key, []);
      m.get(s.key).push(leaf.id);
    }
  }
  return out;
}

/* ---------------- 首页 ---------------- */
function renderHome() {
  S.view = 'home';
  const view = $('#view');
  clear(view);
  setStatus('分类就绪：' + ((S.cfg && S.cfg.sites) ? S.cfg.sites.filter((s) => s.enabled !== false).length : 0) + ' 个站点');

  const head = el('div', 'section-title', '分类浏览');
  head.append(el('span', 'hint', '按类型进入，聚合全部启用站点'));
  view.append(head);

  const cards = el('div', 'cards');
  if (!S.cats) {
    cards.append(el('div', 'loading', '分类加载中…'));
  } else {
    for (const name of ORDER) {
      const b = S.cats.get(name);
      if (!b) continue;
      const card = el('div', 'cat-card');
      card.append(el('div', 'n', name));
      card.append(el('div', 'm', catMetaText(name, b)));
      card.onclick = () => renderBucket(name, '全部');
      cards.append(card);
    }
    if (!cards.children.length) cards.append(el('div', 'empty', '还没有可用的分类，去「站点设置」检查接口'));
  }
  view.append(cards);

  const t2 = el('div', 'section-title', '最近更新');
  t2.append(el('span', 'hint', '各站点首页第一页'));
  view.append(t2);
  const grid = el('div', 'grid');
  grid.id = 'latest-grid';
  view.append(grid);
  grid.append(el('div', 'loading', '加载中…'));

  loadLatest(grid);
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
const ADULT_RE = /伦理|写真|成人|无码|無码|有码|三级|情色|色情|裸|私拍|自慰|乱伦|激情|露点|约啪|porn|sex/i;
function adultModeOn() { return !!(S.cfg && S.cfg.ui && S.cfg.ui.adultMode === true); }
function adultBlocked(it) {
  if (!adultModeOn()) return false;
  return ADULT_RE.test((it.name || '') + ' ' + (it.typeName || ''));
}

function movieCard(it, site, onClick, hint) {
  const card = el('div', 'movie');
  const thumb = el('div', 'thumb');
  if (it.pic) {
    const img = el('img');
    img.loading = 'eager';
    img.referrerPolicy = 'no-referrer';
    img.src = it.pic;
    img.onerror = () => { img.remove(); thumb.append(el('div', 'ph', '🎬')); };
    thumb.append(img);
  } else thumb.append(el('div', 'ph', '🎬'));
  if (it.remarks) thumb.append(el('div', 'tag', it.remarks));
  if (hint) thumb.append(el('div', 'tag tag-hit', hint));
  card.append(thumb);
  card.append(el('div', 'name', it.name));
  const meta = el('div', 'meta');
  if (it.typeName) meta.append(el('span', null, it.typeName));
  meta.append(el('span', 'site', site.name));
  card.append(meta);
  if (it.actor && hint) card.append(el('div', 'cast-line', '主演：' + it.actor.slice(0, 26)));
  card.onclick = onClick;
  return card;
}

/* ---------------- 分类列表 ---------------- */
function catMetaText(name, b) {
  const extra = name === '综艺' ? 4 : (name === '体育' ? 1 : 0);
  return b.sites.size + ' 个源 · ' + b.subs.size + ' 个子分类' + (extra ? ' + ' + extra + ' 个类型聚合' : '');
}
function subListFor(bucket) {
  const b = S.cats.get(bucket);
  const ruleOrder = (SUBS[bucket] || []).map((x) => x.name);
  const forced = bucket === '体育' ? ['UFC'] : (bucket === '综艺' ? ['音综', '游综', '真人秀', '脱口秀'] : []);
  const names = [...new Set([...ruleOrder, ...b.subs.keys(), ...forced])];
  if (bucket === '伦理片') {
    // 伦理片再加一层"按来源站点"的细分
    const siteKeys = [];
    for (const [, m] of b.subs) for (const k of m.keys()) if (!siteKeys.includes(k)) siteKeys.push(k);
    return names.concat(siteKeys.map((k) => '@site:' + k));
  }
  return names;
}

function renderBucket(bucket, sub) {
  S.view = 'bucket';
  const b = S.cats.get(bucket);
  if (!b) return;
  const view = $('#view');
  clear(view);

  // 大类卡片行（可返回切换）
  const cards = el('div', 'cards');
  for (const name of ORDER) {
    const bb = S.cats.get(name);
    if (!bb) continue;
    const card = el('div', 'cat-card' + (name === bucket ? ' active' : ''));
    card.append(el('div', 'n', name));
    card.append(el('div', 'm', catMetaText(name, bb)));
    card.onclick = () => renderBucket(name, '全部');
    cards.append(card);
  }
  view.append(cards);

  const chips = el('div', 'chips');
  const allChip = el('div', 'chip' + (sub === '全部' ? ' active' : ''), '全部');
  allChip.onclick = () => renderBucket(bucket, '全部');
  chips.append(allChip);
  for (const name of subListFor(bucket)) {
    const isSite = name.startsWith('@site:');
    const siteKey = isSite ? name.slice(6) : null;
    const siteObj = isSite ? siteByKey(siteKey) : null;
    const chip = el('div', 'chip' + (sub === name ? ' active' : ''), isSite ? ('来源·' + (siteObj ? siteObj.name : siteKey)) : name);
    const m = isSite ? null : b.subs.get(name);
    if (m) chip.append(el('span', 'c', String(m.size)));
    chip.onclick = () => renderBucket(bucket, name);
    chips.append(chip);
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
  for (const sn of subsToUse) {
    const m = b.subs.get(sn) || new Map();
    for (const [siteKey, typeIds] of m) {
      const site = siteByKey(siteKey);
      if (!site || !site.enabled) continue;
      for (const tid of typeIds) out.push({ site, typeId: tid });
    }
  }
  return out;
}

async function loadListMore() {
  const L = S.list;
  if (!L || L.loading || L.done) return;
  L.loading = true;
  L.page += 1;
  const targets = listTargets(L.bucket, L.sub);
  L.more.textContent = '';
  L.more.append(spinner(), document.createTextNode(' 加载第 ' + L.page + ' 页…'));

  const results = await Promise.all(targets.map(async (t) => ({
    t, r: await api.page({ api: t.site.api, typeId: t.typeId, page: L.page }),
  })));

  let added = 0;
  for (const { t, r } of results) {
    if (!r.ok) continue;
    for (const it of (r.items || [])) {
      if (adultBlocked(it)) continue;
      const key = t.site.key + ':' + it.id;
      if (L.seen.has(key)) continue;
      L.seen.add(key);
      if (L.bucket === '伦理片') {           // 各站常有同片，按片名去重
        const nm = (it.name || '').replace(/\s+/g, '');
        if (L.seenName.has(nm)) continue;
        L.seenName.add(nm);
      }
      L.grid.append(movieCard(it, t.site, () => openDetail(t.site, it)));
      added += 1;
    }
  }
  // 是否还有下一页：所有成功站点中任一 page < pagecount
  const anyMore = results.some(({ r }) => r.ok && (r.page || 1) < (r.pagecount || 1));
  const fail = results.filter(({ r }) => !r.ok).length;

  L.more.textContent = '';
  if (!added && !L.grid.children.length && adultModeOn()) {
    L.done = true;
    L.loading = false;
    L.more.append(el('div', 'empty', '成人模式已开启，该分类的条目已被过滤（可在设置里关闭）'));
    setStatus('分类：' + L.bucket + ' / ' + L.sub + ' · 成人模式已屏蔽该类内容');
    return;
  }
  if (!added && !anyMore) {
    L.done = true;
    L.more.append(el('div', 'empty', L.grid.children.length ? '已加载全部' : ((!fail && adultModeOn()) ? '成人模式已开启，该分类的条目已被过滤（可在设置里关闭）' : '这个分类没有内容' + (fail ? ('（' + fail + ' 个源失败）') : ''))));
  } else {
    L.more.append(el('div', 'loading', '滚动继续加载 · 已显示 ' + L.grid.children.length + ' 条'));
  }
  L.loading = false;
  if (anyMore) L.done = false;
  const subLabel = L.sub.startsWith('@site:') ? ('来源·' + ((siteByKey(L.sub.slice(6)) || {}).name || L.sub.slice(6))) : L.sub;
  setStatus('分类：' + L.bucket + ' / ' + subLabel + ' · 已显示 ' + L.grid.children.length + ' 条');
}

function spinner() {
  const s = el('span', 'spinner');
  return s;
}

function attachScroll() {
  const view = $('#view');
  view.onscroll = () => {
    if (view.scrollTop + view.clientHeight >= view.scrollHeight - 400) {
      if (S.view === 'bucket' && S.list) loadListMore();
      if (S.view === 'bucket' && S.kw) loadKwMore();
      if (S.view === 'search' && S.search) loadSearchMore();
    }
  };
}

/* ---------------- 关键词聚合（站点没有该分类时，按片名关键词跨站聚合） ---------------- */
function kwConfFor(bucket, sub) {
  if (bucket === '体育' && sub === 'UFC') {
    return {
      label: 'UFC',
      terms: ['UFC', 'MMA', '终极格斗', '格斗', '拳击'],
      re: /UFC|MMA|格斗|拳|终极|搏击|综合格斗/i,
      hint: '采集站没有 UFC 赛事专区，这个分类按关键词聚合，并只保留片名含 UFC / MMA / 格斗 / 拳 / 终极 的条目',
    };
  }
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
async function doSearch(kw) {
  const sites = enabledSites().filter((s) => s.searchable !== false && s.searchable !== 0);
  S.view = 'search';
  S.search = { kw, page: 0, loading: false, done: false, seen: new Set() };
  const view = $('#view');
  clear(view);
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

async function loadSearchMore() {
  const Q = S.search;
  if (!Q || Q.loading || Q.done) return;
  Q.loading = true;
  Q.page += 1;
  const sites = enabledSites().filter((s) => s.searchable !== false && s.searchable !== 0);
  Q.more.textContent = '';
  Q.more.append(spinner(), document.createTextNode(' 搜索第 ' + Q.page + ' 页…'));

  const res = await Promise.all(sites.map(async (s) => ({ s, r: await api.page({ api: s.api, wd: Q.kw, page: Q.page }) })));
  let added = 0;
  for (const { s, r } of res) {
    if (!r.ok) continue;
    for (const it of (r.items || [])) {
      if (adultBlocked(it)) continue;
      const key = it.name + '|' + (it.id || '');
      if (Q.seen.has(key)) continue;
      Q.seen.add(key);
      const nk = Q.kw.replace(/[\s·.\-_,，、/]+/g, '');
      const actHit = it.actor && it.actor.replace(/[\s·.\-_,，、/]+/g, '').includes(nk);
      Q.grid.append(movieCard(it, s, () => openDetail(s, it), actHit ? '主演命中' : null));
      added += 1;
    }
  }
  const anyMore = res.some(({ r }) => r.ok && (r.page || 1) < (r.pagecount || 1));
  Q.more.textContent = '';
  if (!added && !anyMore) {
    Q.done = true;
    Q.more.append(el('div', 'empty', Q.grid.children.length ? '没有更多结果了' : '没有搜到结果'));
  } else {
    Q.more.append(el('div', 'loading', '滚动继续加载 · 已显示 ' + Q.grid.children.length + ' 条'));
  }
  Q.loading = false;
  if (anyMore) Q.done = false;
  setStatus('搜索「' + Q.kw + '」 · 已显示 ' + Q.grid.children.length + ' 条');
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
  });
}

async function openDetail(site, it) {
  S.view = 'detail';
  const view = $('#view');
  clear(view);
  view.onscroll = null;
  view.append(el('div', 'loading', '正在读取详情…'));

  const r = await api.detail(site.api, it.id);
  clear(view);
  if (!r.ok) {
    view.append(el('div', 'empty', '详情读取失败：' + (r.error || '') + (r.preview ? ('（' + r.preview + '）') : '')));
    const back = el('button', 'btn', '返回');
    back.onclick = () => renderHome();
    view.append(back);
    return;
  }
  const d = r.item;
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
  const backBtn = el('button', 'btn', '← 返回');
  backBtn.style.marginTop = '14px';
  backBtn.style.width = '100%';
  backBtn.onclick = () => (S.view === 'detail' ? renderHome() : null);
  left.append(backBtn);

  const right = el('div');
  right.append(el('div', 'd-title', d.name));
  const meta = el('div', 'd-meta');
  [d.year, d.area, d.typeName, d.score ? ('评分 ' + d.score) : '']
    .filter((x) => x && x !== '0' && x !== '评分 0')
    .forEach((x) => meta.append(el('span', null, x)));
  meta.append(el('span', 'site', site.name));
  right.append(meta);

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
  const playUrl = (url, ep, idx, lineIdx, resumeT) => startPlay(video, url, {
    key: pkey, epIdx: idx, epName: (ep && ep.name) || '', name: d.name || '',
    lineIdx: lineIdx || 0, resumeT: resumeT || 0,
  });

  // 有断点就默认续播（切到上次的线路和那一集）
  let startLine = 0;
  let startOpt = null;
  if (rec && rec.t > 5) {
    if (rec.lineIdx && rec.lineIdx < d.sources.length) startLine = rec.lineIdx;
    startOpt = { startIdx: rec.epIdx || 0, resumeT: rec.t, lineIdx: startLine };
  }

  d.sources.forEach((src, si) => {
    const tab = el('div', 'chip' + (si === startLine ? ' active' : ''), src.flag);
    tab.onclick = () => {
      $$('.line-tabs .chip', lineRow).forEach((x) => x.classList.remove('active'));
      tab.classList.add('active');
      fillEps(src, epWrap, playUrl, { lineIdx: si });
    };
    lineRow.append(tab);
  });
  fillEps(d.sources[startLine], epWrap, playUrl, startOpt || { lineIdx: 0 });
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
  setStatus('播放：' + url.slice(0, 90));

  S.cur = info;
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
      maxMaxBufferLength: 120,
      manifestLoadingTimeOut: 25000,
      manifestLoadingMaxRetry: 6,
      levelLoadingMaxRetry: 6,
      fragLoadingMaxRetry: 8,
      abrEwmaDefaultEstimate: 800000,
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(window.Hls.Events.ERROR, (_e, data) => {
      if (data && data.fatal) setStatus('播放出错：' + (data.details || data.type));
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

  // 进度落盘：每 5 秒一次，暂停时立刻存，播完清掉
  if (S.saveTimer) clearInterval(S.saveTimer);
  S.saveTimer = setInterval(saveProgress, 5000);
  video.onpause = () => saveProgress();
  video.onended = () => { if (info.key) posDel(info.key); };
}

/* ---------------- 设置 ---------------- */
function renderSettings() {
  S.view = 'settings';
  const view = $('#view');
  clear(view);
  view.onscroll = null;
  view.append(el('div', 'section-title', '内容过滤'));
  const adultBox = el('div', 'adult-box');
  const adultLab = el('label', 'switch');
  const adultCb = el('input');
  adultCb.type = 'checkbox';
  adultCb.checked = adultModeOn();
  const adultTxt = el('span', 'adult-txt', adultModeOn() ? '开（已在屏蔽）' : '关（正常显示）');
  adultCb.onchange = async () => {
    S.cfg.ui = S.cfg.ui || {};
    S.cfg.ui.adultMode = adultCb.checked;
    await api.saveCfg(S.cfg);
    adultTxt.textContent = adultCb.checked ? '开（已在屏蔽）' : '关（正常显示）';
    toast(adultCb.checked ? '成人模式已开启：列表与搜索将屏蔽成人向条目' : '成人模式已关闭：成人向条目正常展示');
  };
  adultLab.append(adultCb, document.createTextNode('成人模式'));
  adultBox.append(adultLab, adultTxt);
  view.append(adultBox);
  view.append(el('div', 'loading', '开启时，分类列表、最近更新、搜索结果里片名或分类含「伦理 / 写真 / 成人 / 无码 / 三级 / 情色」等字样的条目会被过滤掉；关闭则全部展示。切换后立即保存。'));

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

  view.append(el('div', 'section-title', '站点设置'));
  view.append(hint);

  const list = el('div', 'site-list');
  view.append(list);

  const rows = [];
  const draw = () => {
    clear(list);
    for (const r of rows) {
      const row = el('div', 'site-row');
      const nameIn = el('input'); nameIn.type = 'text'; nameIn.value = r.name;
      nameIn.oninput = () => { r.name = nameIn.value; };
      const apiIn = el('input'); apiIn.type = 'text'; apiIn.value = r.api;
      apiIn.oninput = () => { r.api = apiIn.value; };
      const en = el('label', 'switch');
      const enCb = el('input'); enCb.type = 'checkbox'; enCb.checked = !!r.enabled;
      enCb.onchange = () => { r.enabled = enCb.checked; };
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
  };
  for (const s of S.cfg.sites) rows.push(Object.assign({}, s));
  draw();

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
    S.cfg.sites = rows.map((r) => ({
      key: r.key || ('s' + Math.random().toString(36).slice(2, 8)),
      name: (r.name || '').trim() || '未命名',
      api: (r.api || '').trim(),
      enabled: !!r.enabled,
      searchable: !!r.searchable,
    })).filter((r) => r.api);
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

  const info = el('div', 'loading');
  info.style.marginTop = '18px';
  api.info().then((i) => { info.textContent = '配置目录：' + i.dataDir + '　版本 ' + i.version; });
  view.append(info);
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
$('#btn-home').onclick = () => { if (S.cfg) renderHome(); };
$('#btn-settings').onclick = () => { if (S.cfg) renderSettings(); };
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
