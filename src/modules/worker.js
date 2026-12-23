'use strict';
/**
 * 模块执行线程
 *
 * 模块里的网络请求是同步的（execFileSync 调 curl），放在主进程会卡住整个界面，
 * 所以单独开线程跑，线程里爱怎么阻塞怎么阻塞。
 */

const { parentPort, workerData } = require('worker_threads');
const { ModuleRuntime } = require('./runtime.js');

const rt = new ModuleRuntime(workerData || {});

parentPort.on('message', async (msg) => {
  const rid = msg && msg.rid;
  const op = msg && msg.op;
  const a = (msg && msg.args) || {};
  try {
    let data;
    if (op === 'ping') data = 'pong';
    else if (op === 'list') data = rt.list(true);
    else if (op === 'cates') data = await rt.cates(a.moduleId);
    else if (op === 'page') data = await rt.page(a.moduleId, a.opts || {});
    else if (op === 'detailRaw') data = await rt.detailRaw(a.moduleId, a.sourceId);
    else if (op === 'resolve') data = await rt.resolveMedia(a.moduleId, a.dramaId, a.chapter);
    else throw new Error('未知操作：' + op);
    parentPort.postMessage({ rid, ok: true, data });
  } catch (e) {
    parentPort.postMessage({ rid, ok: false, error: String((e && e.message) || e) });
  }
});