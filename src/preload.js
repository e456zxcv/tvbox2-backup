const { contextBridge, ipcRenderer } = require('electron');

// 站点参数：调用点有的传站点对象、有的只传 api 字符串，这里统一成 { api, kind, moduleId }
function apiArg(site) {
  const s = typeof site === 'string' ? { api: site } : (site || {});
  return { api: s.api, kind: s.kind, moduleId: s.moduleId };
}

contextBridge.exposeInMainWorld('api', {
  loadCfg: () => ipcRenderer.invoke('cfg:load'),
  saveCfg: (cfg) => ipcRenderer.invoke('cfg:save', cfg),
  pinHash: (pin, salt) => ipcRenderer.invoke('cfg:pinHash', { pin, salt }),
  cates: (site) => ipcRenderer.invoke('cms:cates', apiArg(site)),
  page: (p) => ipcRenderer.invoke('cms:page', p),
  detail: (site, id) => ipcRenderer.invoke('cms:detail', Object.assign(apiArg(site), { id })),
  modList: () => ipcRenderer.invoke('mod:list'),
  modResolve: (chapterId) => ipcRenderer.invoke('mod:resolve', { chapterId }),
  modProxyGet: () => ipcRenderer.invoke('mod:proxy:get'),
  modProxySet: (o) => ipcRenderer.invoke('mod:proxy:set', o || {}),
  modProxyTest: (o) => ipcRenderer.invoke('mod:proxy:test', o || {}),
  speedTest: (entries) => ipcRenderer.invoke('speed:test', { entries }),
  info: () => ipcRenderer.invoke('app:info'),
  picGet: (url) => ipcRenderer.invoke('pic:get', url),
  actorStats: () => ipcRenderer.invoke('actor:stats'),
  actorSearch: (kw) => ipcRenderer.invoke('actor:search', { kw }),
  actorBuild: (opts) => ipcRenderer.invoke('actor:build', opts || {}),
  actorStop: () => ipcRenderer.invoke('actor:stop'),
  onActorProgress: (cb) => ipcRenderer.on('actor:progress', (_e, p) => cb(p)),
  ghStatus: () => ipcRenderer.invoke('gh:status'),
  ghCheck: () => ipcRenderer.invoke('gh:check'),
  ghApply: () => ipcRenderer.invoke('gh:apply'),
  ghPackCheck: () => ipcRenderer.invoke('gh:packCheck'),
  ghPackApply: () => ipcRenderer.invoke('gh:packApply'),
  onPackProgress: (fn) => { ipcRenderer.on('gh:packProgress', (_e, d) => fn(d)); },
  relaunch: () => ipcRenderer.invoke('app:relaunch'),
});
