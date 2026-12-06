// GitHub 在线更新：只用 Node 自带的 https + zlib，不依赖 git 或任何外部程序
const https = require('https');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

function parseRepo(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  let m = s.match(/^git@github\.com:([^\/]+)\/(.+)$/i);
  if (m) return { owner: m[1], repo: m[2].replace(/\.git$/i, '') };
  m = s.match(/github\.com[\/:]([^\/]+)\/([^\/?#]+)/i);
  if (m) return { owner: m[1], repo: m[2].replace(/\.git$/i, '') };
  m = s.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (m) return { owner: m[1], repo: m[2].replace(/\.git$/i, '') };
  return null;
}

function req(url, opts) {
  const o = opts || {};
  const depth = o._depth || 0;
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const headers = Object.assign({
      'User-Agent': 'TVBox2-Updater',
      'Accept': 'application/vnd.github+json',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
    }, o.headers || {});
    if (o.token) headers.Authorization = 'Bearer ' + o.token;
    const r = https.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || 443,
      path: u.pathname + u.search, method: 'GET', headers,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (depth > 8) { reject(new Error('重定向过多')); return; }
        const next = new URL(res.headers.location, u).toString();
        req(next, Object.assign({}, o, { _depth: depth + 1 })).then(resolve, reject);
        return;
      }
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.setTimeout(o.timeout || 30000, () => r.destroy(new Error('请求超时')));
    r.on('error', reject);
    r.end();
  });
}

async function fetchCommit(cfg) {
  const url = 'https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo + '/commits/' + encodeURIComponent(cfg.branch || 'main');
  const r = await req(url, { token: cfg.token });
  if (r.status === 401) throw new Error('token 无效或已过期');
  if (r.status === 404) throw new Error(cfg.token ? '仓库/分支不存在，或这个 token 没有该私有库的读取权限' : '仓库不存在或没有权限（私有库需要填 token）');
  if (r.status === 403) throw new Error('GitHub 拒绝访问（403），可能是 token 权限不足或请求被限流');
  if (r.status !== 200) throw new Error('GitHub 返回 HTTP ' + r.status);
  let j;
  try { j = JSON.parse(r.body.toString('utf8')); } catch (e) { throw new Error('GitHub 返回内容无法解析'); }
  const c = j.commit || {};
  return {
    sha: j.sha,
    message: String((c.message || '')).split('\n')[0],
    date: c.author && c.author.date ? c.author.date : '',
  };
}

async function downloadTarball(cfg) {
  const url = 'https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo + '/tarball/' + cfg.sha;
  const r = await req(url, { token: cfg.token, timeout: 180000 });
  if (r.status === 404) throw new Error('下载源码包失败（404），token 可能没有该库权限');
  if (r.status !== 200) throw new Error('下载源码包失败 HTTP ' + r.status);
  return r.body;
}

// 解析 tar（只处理普通文件，跳过 pax/GNU 扩展头）
function parseTar(buf) {
  const out = new Map();
  let off = 0;
  let longName = '';
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const nameRaw = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const sizeStr = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8) || 0;
    const type = String.fromCharCode(header[156] || 48);
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    let name = longName || (prefix ? prefix + '/' + nameRaw : nameRaw);
    if (!longName) name = prefix ? prefix + '/' + nameRaw : nameRaw;
    const bodyStart = off + 512;
    const body = buf.subarray(bodyStart, bodyStart + size);
    off = bodyStart + Math.ceil(size / 512) * 512;

    if (type === 'L') { longName = body.toString('utf8').replace(/\0.*$/, ''); continue; }
    if (type === 'x' || type === 'g') { longName = ''; continue; }
    longName = '';
    if (type !== '0' && type !== '') continue;
    out.set(name, body);
  }
  return out;
}

function extractTarGz(buf) {
  return parseTar(zlib.gunzipSync(buf));
}

// 把仓库包里的 src/ 覆盖到目标目录：先写临时目录再整体替换，避免中途失败留下半套文件
function applySrcFromTarball(tarBuf, srcDir) {
  const files = extractTarGz(tarBuf);
  const pick = new Map();
  for (const [full, body] of files) {
    const i = full.indexOf('/');
    if (i < 0) continue;
    const rel = full.slice(i + 1);
    if (!rel.startsWith('src/')) continue;
    pick.set(rel.slice(4), body);
  }
  if (!pick.size) throw new Error('仓库里没有 src 目录，更新包结构不对');

  const tmp = srcDir + '.new';
  const bak = srcDir + '.bak';
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const [rel, body] of pick) {
    const target = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, body);
  }
  fs.rmSync(bak, { recursive: true, force: true });
  if (fs.existsSync(srcDir)) fs.renameSync(srcDir, bak);
  fs.renameSync(tmp, srcDir);
  fs.rmSync(bak, { recursive: true, force: true });
  return pick.size;
}

// ---------- 整包更新（重装级）：仓库 pkg\ 目录里放着切好片的安装包 ----------
const crypto = require('crypto');

function rawBase(cfg) {
  return 'https://raw.githubusercontent.com/' + cfg.owner + '/' + cfg.repo + '/' + (cfg.branch || 'main') + '/pkg/';
}

// 国内直连 raw 实测只有 1~40 KB/s，加速镜像约 150~200 KB/s，所以镜像优先、直连兜底。
// 只有不带 token（公开库）时才走镜像，避免令牌泄漏给第三方。
function pkgMirrors(cfg, rel) {
  const direct = rawBase(cfg) + rel;
  const list = [];
  if (!cfg.token) {
    list.push('https://ghfast.top/' + direct);
    list.push('https://gh-proxy.com/' + direct);
  }
  list.push(direct);
  return list.map((u) => u + (u.includes('?') ? '&' : '?') + 't=' + Date.now());
}

async function fetchPkgFile(cfg, rel, timeout) {
  let last = null;
  for (const u of pkgMirrors(cfg, rel)) {
    try {
      const r = await req(u, { token: cfg.token, timeout: timeout || 60000 });
      if (r.status === 200) return r;
      if (r.status === 404) { last = new Error('404'); continue; }
      last = new Error('HTTP ' + r.status);
    } catch (e) { last = e; }
  }
  if (last && last.message === '404') return null;
  throw new Error('读取 ' + rel + ' 失败：' + (last ? last.message : '未知错误'));
}

async function fetchPack(cfg) {
  const r = await fetchPkgFile(cfg, 'pack.json', 30000);
  if (!r) return null;
  let j;
  try { j = JSON.parse(r.body.toString('utf8')); } catch (e) { throw new Error('pack.json 无法解析'); }
  if (!j || !Array.isArray(j.parts) || !j.parts.length) return null;
  return j;
}

// 下载全部分片并按 sha256 校验，返回完整 zip 的 Buffer
async function downloadPack(cfg, pack, onProgress) {
  let done = 0;
  // 分片并行下载：单连接被限速时多连接能明显提速
  const jobs = pack.parts.map((name, i) => (async () => {
    const r = await fetchPkgFile(cfg, name, 900000);
    if (!r) throw new Error('第 ' + (i + 1) + '/' + pack.parts.length + ' 片不存在');
    done++;
    if (onProgress) onProgress({ index: done, total: pack.parts.length, name });
    return r.body;
  })());
  const chunks = await Promise.all(jobs);
  const buf = Buffer.concat(chunks);
  if (pack.size && buf.length !== Number(pack.size)) throw new Error('合并后大小不符（' + buf.length + ' / ' + pack.size + '）');
  if (pack.sha256) {
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (sha !== String(pack.sha256).toLowerCase()) throw new Error('分片合并后校验失败（sha256 不一致），可能下载不完整');
  }
  return buf;
}

module.exports = {
  parseRepo, fetchCommit, downloadTarball, extractTarGz, applySrcFromTarball, req,
  fetchPack, downloadPack,
};