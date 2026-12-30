const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, ipcMain, session, shell, dialog } = require('electron');
const { AppStore } = require('./store');
const { resolveRoomInput, fetchRoomStatus, fetchManyRoomStatuses } = require('./liveService');

const fs = require('fs');
const { allowed, protectHost, lockNavigation } = require('./guard');
const { screen } = require('electron');
const SELF_CHECK=process.argv.includes('--self-test');
if (SELF_CHECK) {
  const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'livewall-check-'));
  app.setPath('userData',dir);app.setPath('sessionData',dir);
  app.commandLine.appendSwitch('mute-audio');
  setTimeout(()=>app.exit(2),45000).unref();
}
const IS_QA = SELF_CHECK || require.main !== module && Boolean(module.parent?.filename.endsWith('smoke.cjs'));
let closeReady = false, closing=false;
let boundsTimer;
// Enable uninterrupted multi-stream playback & prevent background pausing
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');

const PARTITION = 'persist:livewall';
let mainWindow = null;
let store = null;
let liveSession = null;
let auth = null;
const { createAuthManager } = require('./authManager');
const { createLoginWindow } = require('./loginWindow');
const { fetchBiliFollowing } = require('./followService');
const { createSubscriptionSync } = require('./youtubeFollowing');
const subscriptionSync = createSubscriptionSync((browser,url)=>browsers.openSubscriptions(browser,url));
const { createBrowserPlayback, gridFor, loginPlatform } = require('./browserPlayback');
let browsers;

async function applyProxySettings(settings) {
  if (!liveSession) return;
  const mode = settings?.proxyMode || 'system';
  try {
    if (mode === 'direct') {
      await liveSession.setProxy({ mode: 'direct' });
    } else if (mode === 'custom' && settings.customProxy) {
      await liveSession.setProxy({
        proxyRules: settings.customProxy.trim(),
        proxyBypassRules: 'localhost,127.0.0.1,<local>'
      });
    } else {
      await liveSession.setProxy({ mode: 'system' });
    }
  } catch (err) {
    console.error('[Proxy] Failed to apply proxy:', err.message);
  }
}

function setupWebviewGuards() {
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return;

    let editing=false;
    contents.on('ipc-message',(_e,channel,value)=>{if(channel==='lw:editing')editing=value===true});
    contents.on('did-start-navigation',(_e,_url,inPlace,main)=>{if(main&&!inPlace)editing=false});
    lockNavigation(contents,false,url=>{
      const platform=loginPlatform(url);
      if(platform && mainWindow && !mainWindow.isDestroyed())mainWindow.webContents.send('auth:requested',platform);
    });
    contents.setAudioMuted(true);
    contents.setBackgroundThrottling(false);
    // Forward essential global hotkeys even while focus is inside a stream webview
    contents.on('before-input-event', (inputEvent, input) => {
      if (input.type !== 'keyDown') return;
      const key = (input.key || '').toLowerCase();

      if(input.isAutoRepeat || input.isComposing || (editing && key!=='escape'&&key!=='f11'))return;
      if (!input.control && !input.alt && !input.meta && key!=='escape' && !/^f\d+$/.test(key)) return;
      const combo=[input.control&&'Ctrl', input.alt&&'Alt',input.shift&&'Shift',input.key.toUpperCase()].filter(Boolean).join('+');
      const custom=store.getAll().settings.shortcuts||{};
      const defaults={'toggle-fullscreen':'F11','toggle-master-mute':'Ctrl+M','toggle-sidebar':'Ctrl+B','cycle-audio-mode':'Ctrl+Shift+A',lock:'Ctrl+L',grid:'Ctrl+G',undo:'Ctrl+Z',reload:'Ctrl+R',retry:'Ctrl+Shift+R',search:'Ctrl+K',save:'Ctrl+S',dm:'Ctrl+D'};
      if(!Object.values({...defaults,...custom}).includes(combo) && !/^(Ctrl|Alt)\+[1-9]$/.test(combo) && key!=='escape')return;
      if(key!=='escape')inputEvent.preventDefault();
      mainWindow?.webContents.send('app:hotkey',combo);
    });
  });
}

function createMainWindow() {
  const savedBounds = structuredClone(store.getAll().settings?.windowBounds) || { width: 1440, height: 860 };

  const visible = screen.getAllDisplays().some(d=>Number.isFinite(savedBounds.x)&&Number.isFinite(savedBounds.y)&&savedBounds.x+Math.min(savedBounds.width,400)>d.bounds.x&&savedBounds.x<d.bounds.x+d.bounds.width-100&&savedBounds.y>=d.bounds.y-10&&savedBounds.y<d.bounds.y+d.bounds.height-50);
  const area=screen.getPrimaryDisplay().workArea;
  if(!visible)Object.assign(savedBounds,{x:undefined,y:undefined,width:Math.min(savedBounds.width,area.width),height:Math.min(savedBounds.height,area.height)});
  closeReady=false;closing=false;
  mainWindow = new BrowserWindow({
    show: !IS_QA,
    icon:path.join(__dirname,'../renderer/florist/icon.png'),
    width: Math.max(820, savedBounds.width || 1440),
    height: Math.max(520, savedBounds.height || 860),
    x: typeof savedBounds.x === 'number' ? savedBounds.x : undefined,
    y: typeof savedBounds.y === 'number' ? savedBounds.y : undefined,
    minWidth: 820,
    minHeight: 520,
    backgroundColor: store.getAll().settings?.floristTheme==='night' ? '#191b2c' : '#fffcf4',
    frame: false,
    titleBarStyle: 'hidden',
    title: 'LaplaceLive · 明前奶绿 V1.1',
    webPreferences: {
      preload: path.join(__dirname, '../preload/appPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: false,
      spellcheck: false
    }
  });

  if (store.getAll().settings?.alwaysOnTop) {
    mainWindow.setAlwaysOnTop(true, 'floating');
  }

  protectHost(mainWindow);
  auth = createAuthManager({
    session:liveSession,
    createWindow:(platform,events)=>createLoginWindow(platform,events,{parent:mainWindow,session:liveSession,hidden:IS_QA}),
    notify:status=>{
      if(mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('auth:status',status);
    }
  });
  mainWindow.on('close',e=>{
    if(closeReady || mainWindow.webContents.isCrashed() || mainWindow.webContents.isLoadingMainFrame())return;
    e.preventDefault(); if(closing)return;
    closing=true;
    clearTimeout(boundsTimer);
    if(!mainWindow.isMaximized()&&!mainWindow.isFullScreen()){
      try{store.update({settings:{windowBounds:mainWindow.getBounds()}})}catch{}
    }
    mainWindow.webContents.send('app:flush');
    setTimeout(()=>{if(closing&&!closeReady){closeReady=true;mainWindow?.close()}},3500).unref();
  });
  const loaded=mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  if(SELF_CHECK)loaded.then(()=>require('./selfCheck').run(mainWindow)).catch(()=>app.exit(1));

  boundsTimer=null;
  const persistBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized() || mainWindow.isFullScreen()) return;
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const b = mainWindow.getBounds();
      try { store.update({settings:{windowBounds:b}}) }catch{ mainWindow.webContents.send('app:notice','保存窗口位置失败') }
    }, 500);
  };

  mainWindow.on('resize', persistBounds);
  mainWindow.on('move', persistBounds);

  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:state', { maximized: true, fullscreen: mainWindow.isFullScreen() }));
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:state', { maximized: false, fullscreen: mainWindow.isFullScreen() }));
  mainWindow.on('enter-full-screen', () => mainWindow?.webContents.send('window:state', { maximized: mainWindow.isMaximized(), fullscreen: true }));
  mainWindow.on('leave-full-screen', () => mainWindow?.webContents.send('window:state', { maximized: mainWindow.isMaximized(), fullscreen: false }));

  mainWindow.on('closed', () => {
    subscriptionSync.cancel();
    auth?.dispose();auth=null;
    mainWindow = null;
  });
}

function registerIPC() {
  let staged = null;
  function handle(name,callback){
    ipcMain.handle(name,(e,...args)=>{
      if(!mainWindow||e.sender!==mainWindow.webContents||e.senderFrame!==mainWindow.webContents.mainFrame)throw Error('IPC origin denied');
      return callback(e,...args);
    });
  }
  handle('app:flushed',(_e,success)=>{
    if(!closing)return;
    if(!success && dialog.showMessageBoxSync(mainWindow,{type:'warning',message:'保存画布失败',detail:'仍然退出将丢失本次尚未保存的更改。',buttons:['继续使用','仍然退出'],cancelId:0})===0){closing=false;return}
    closeReady=true; setImmediate(()=>mainWindow?.close());
  });
  handle('app:metrics',()=>{
    const list=app.getAppMetrics();
    return {cpu:list.reduce((n,m)=>n+(m.cpu?.percentCPUUsage||0),0),
      memory:list.reduce((n,m)=>n+(m.memory?.workingSetSize||0),0)/1024,processes:list.length};
  });
  handle('store:get', () => store.getAll());

  handle('store:update', async (_e, patch, reply) => {
    const updated = store.update(patch);
    if (patch?.settings && ('proxyMode' in patch.settings || 'customProxy' in patch.settings)) {
      await applyProxySettings(updated.settings);
    }
    if (patch?.settings && 'alwaysOnTop' in patch.settings && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(Boolean(patch.settings.alwaysOnTop), 'floating');
    }
    // Settings callers need normalized settings only. Legacy callers keep the full result.
    return reply === 'settings' ? { settings: updated.settings } : updated;
  });

  handle('store:replaceSection', (_e, { section, value, reply }) => {
    const saved = store.replaceSection(section, value);
    return reply === 'ack' ? true : saved;
  });

  handle('store:export', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: '导出 LaplaceLive 房间与场景备份',
      defaultPath: `livewall-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON Backup', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { canceled: true };
    const fs = require('fs');
    fs.writeFileSync(filePath, store.exportJSON(), 'utf-8');
    return { canceled: false, filePath };
  });

  handle('store:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: '导入 LaplaceLive 房间与场景备份',
      filters: [{ name: 'LaplaceLive Backup', extensions: ['json','bak','before-import','before-v2'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths || !filePaths[0]) return { canceled: true };
    const fs = require('fs');
    if(fs.statSync(filePaths[0]).size>16*1024*1024)throw Error('备份超出大小限制');
    const content = fs.readFileSync(filePaths[0], 'utf-8');
    const preview=store.previewImport(content);
    staged=content;
    return {canceled:false,summary:{groups:preview.groups.length,rooms:preview.rooms.length,scenes:preview.scenes.length,tiles:preview.workspace.tiles.length}};
  });
  handle('store:commitImport',async (_e,commit)=>{
    const raw=staged;staged=null;
    if(!commit||!raw)return {canceled:true};
    const data=store.importJSON(raw);
    await applyProxySettings(data.settings);
    mainWindow.setAlwaysOnTop(Boolean(data.settings.alwaysOnTop),'floating');
    return { canceled: false, data };
  });

  handle('room:parse', (_e, input) => resolveRoomInput(liveSession,input));

  handle('room:fetchStatus', async (_e, room) => {
    return fetchRoomStatus(liveSession, room);
  });

  handle('room:fetchManyStatuses', async (_e, rooms) => {
    return fetchManyRoomStatuses(liveSession, rooms, 4);
  });

  handle('auth:openLogin', (_e, platform) => auth.open(platform));
  handle('auth:refresh', () => auth.refresh());
  handle('following:bili', () => fetchBiliFollowing(liveSession));
  handle('following:youtube', (_e,browser) => subscriptionSync.start(browser));
  handle('following:cancel', () => subscriptionSync.cancel());
  // Portable packages have resources/app/src/main and a user-facing copy beside the EXE.
  const codeRoot = path.resolve(__dirname,'../..');
  const releaseRoot = path.basename(codeRoot)==='app' && path.basename(path.dirname(codeRoot))==='resources'
    ? path.resolve(codeRoot,'../..') : codeRoot;
  handle('following:guide', () => shell.openPath(path.join(releaseRoot,'YouTube 订阅插件安装说明.html')));
  handle('following:extension', () => {
    const shipped = path.join(releaseRoot,'youtube-follow');
    const local = path.join(codeRoot,'youtube-follow');
    return shell.openPath(fs.existsSync(path.join(shipped,'manifest.json')) ? shipped : local);
  });
  handle('youtube:open',(_e,browser,action,urls)=>browsers.request(browser,action,urls));

  handle('window:control', (_e, action) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (action === 'minimize') mainWindow.minimize();
    else if (action === 'maximize') {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    } else if (action === 'close') mainWindow.close();
    else if (action === 'toggle-fullscreen') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    } else if (action === 'toggle-always-on-top') {
      const next = !mainWindow.isAlwaysOnTop();
      mainWindow.setAlwaysOnTop(next, 'floating');
      store.update({ settings: { alwaysOnTop: next } });
      return next;
    }
    return {
      maximized: mainWindow.isMaximized(),
      fullscreen: mainWindow.isFullScreen(),
      alwaysOnTop: mainWindow.isAlwaysOnTop()
    };
  });

  handle('app:openExternal', (_e, url) => {
    if (allowed(url) && url.startsWith('https://')) {
      shell.openExternal(url).catch(() => {});
    }
  });

  handle('app:getPaths', () => ({
    browsers:browsers.options,
    webviewPreloadUrl: pathToFileURL(path.join(__dirname, '../preload/webviewPreload.js')).href,
    partition: PARTITION,
    notice:store.recoveryNotice||''
  }));
}

if(!app.requestSingleInstanceLock())app.quit();
else {
app.on('second-instance',()=>{if(mainWindow){if(mainWindow.isMinimized())mainWindow.restore();mainWindow.focus()}});
app.whenReady().then(async () => {
  const file = path.join(app.getPath('userData'),'livewall-data.json');
  if(fs.existsSync(file)&&!fs.existsSync(file+'.before-v2')){
    try{fs.copyFileSync(file,file+'.before-v2',fs.constants.COPYFILE_EXCL)}catch{dialog.showErrorBox('LaplaceLive','升级前备份失败，请检查数据目录写入权限。');app.quit();return}
  }
  store = new AppStore();
  liveSession = session.fromPartition(PARTITION);
  browsers=createBrowserPlayback({
    systemOpen:url=>shell.openExternal(url),
    rects:n=>{
      const display=screen.getDisplayMatching(mainWindow.getBounds());
      return gridFor(display.workArea,n).map(rect=>screen.dipToScreenRect(null,rect));
    }
  });

  if(SELF_CHECK){
    for(const ss of [session.defaultSession,liveSession]){
      ss.webRequest.onBeforeRequest((details,done)=>done({cancel:! /^(file:|data:|about:|blob:)/.test(details.url)}));
    }
  }
  liveSession.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  liveSession.setPermissionCheckHandler(()=>false);
  await applyProxySettings(store.getAll().settings);
  setupWebviewGuards();
  registerIPC();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

}
