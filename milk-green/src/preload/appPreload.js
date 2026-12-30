const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('liveWall', {
  commitImport: (commit)=>ipcRenderer.invoke('store:commitImport',commit),
  getMetrics: ()=>ipcRenderer.invoke('app:metrics'),
  onFlush: (cb)=>ipcRenderer.on('app:flush',async()=>{
    let ok = false;
    try {await cb();ok=true}finally{ipcRenderer.invoke('app:flushed',ok).catch(()=>{})}
  }),
  onNotice: cb=>ipcRenderer.on('app:notice',(_e,msg)=>cb(msg)),
  getStore: () => ipcRenderer.invoke('store:get'),
  updateStore: (patch, reply) => ipcRenderer.invoke('store:update', patch, reply),
  replaceSection: (section, value, reply) => ipcRenderer.invoke('store:replaceSection', { section, value, reply }),
  exportBackup: () => ipcRenderer.invoke('store:export'),
  importBackup: () => ipcRenderer.invoke('store:import'),

  parseRoomInput: (input) => ipcRenderer.invoke('room:parse', input),
  fetchRoomStatus: (room) => ipcRenderer.invoke('room:fetchStatus', room),
  fetchManyStatuses: (rooms) => ipcRenderer.invoke('room:fetchManyStatuses', rooms),

  openLogin: (platform) => ipcRenderer.invoke('auth:openLogin', platform),
  refreshAuth: () => ipcRenderer.invoke('auth:refresh'),
  fetchFollowing: () => ipcRenderer.invoke('following:bili'),
  syncSubscriptions: browser => ipcRenderer.invoke('following:youtube',browser),
  cancelSubscriptionSync: () => ipcRenderer.invoke('following:cancel'),
  showExtensionGuide: () => ipcRenderer.invoke('following:guide'),
  showExtension: () => ipcRenderer.invoke('following:extension'),
  openYouTube: (browser,action,urls=[]) => ipcRenderer.invoke('youtube:open',browser,action,urls),

  windowControl: (action) => ipcRenderer.invoke('window:control', action),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  getPaths: () => ipcRenderer.invoke('app:getPaths'),

  onHotkey: (cb) => {
    const handler = (_e, action) => cb(action);
    ipcRenderer.on('app:hotkey', handler);
    return () => ipcRenderer.removeListener('app:hotkey', handler);
  },
  onWindowState: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('window:state', handler);
    return () => ipcRenderer.removeListener('window:state', handler);
  },
  onAuthStatus: cb => ipcRenderer.on('auth:status',(_e,status)=>cb(status)),
  onAuthRequested: cb => ipcRenderer.on('auth:requested',(_e,platform)=>cb(platform))
});
