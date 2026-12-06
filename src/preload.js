const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadCfg: () => ipcRenderer.invoke('cfg:load'),
  saveCfg: (cfg) => ipcRenderer.invoke('cfg:save', cfg),
  cates: (api) => ipcRenderer.invoke('cms:cates', { api }),
  page: (p) => ipcRenderer.invoke('cms:page', p),
  detail: (api, id) => ipcRenderer.invoke('cms:detail', { api, id }),
  speedTest: (entries) => ipcRenderer.invoke('speed:test', { entries }),
  info: () => ipcRenderer.invoke('app:info'),
  actorStats: () => ipcRenderer.invoke('actor:stats'),
  actorSearch: (kw) => ipcRenderer.invoke('actor:search', { kw }),
  actorBuild: (opts) => ipcRenderer.invoke('actor:build', opts || {}),
  actorStop: () => ipcRenderer.invoke('actor:stop'),
  onActorProgress: (cb) => ipcRenderer.on('actor:progress', (_e, p) => cb(p)),
  ghStatus: () => ipcRenderer.invoke('gh:status'),
  ghCheck: () => ipcRenderer.invoke('gh:check'),
  ghApply: () => ipcRenderer.invoke('gh:apply'),
  relaunch: () => ipcRenderer.invoke('app:relaunch'),
});
