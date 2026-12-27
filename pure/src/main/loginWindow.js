'use strict';

const { BrowserWindow, WebContentsView, screen } = require('electron');
const path = require('path');
const { lockNavigation, allowed } = require('./guard');

const BILI_LOGIN = 'https://passport.bilibili.com/login';

function createLoginWindow(platform, events, {parent, session, hidden}) {
  if (platform !== 'bilibili') throw Error('Unsupported platform');
  const area = screen.getDisplayMatching(parent.getBounds()).workAreaSize;
  // Only the local strip has a preload. The remote view has neither a Node
  // bridge nor any of the player tweaks, shortcuts or content injections.
  const win = new BrowserWindow({
    show:false, parent, autoHideMenuBar:true, backgroundColor:'#f7faff',
    title:'哔哩哔哩登录 · LaplaceLive Pure',
    width:Math.min(940, area.width), height:Math.min(816, area.height),
    minWidth:Math.min(600,area.width), minHeight:Math.min(490,area.height),
    icon:path.join(__dirname,'../renderer/theme/icon.png'),
    webPreferences:{preload:path.join(__dirname,'../preload/loginBar.js'),
      sandbox:true,nodeIntegration:false,contextIsolation:true,spellcheck:false}
  });
  win.removeMenu();
  const local = win.webContents;
  local.setWindowOpenHandler(()=>({action:'deny'}));
  local.on('will-navigate', e => e.preventDefault());
  const view = new WebContentsView({webPreferences:{
    session, sandbox:true, nodeIntegration:false, contextIsolation:true,
    spellcheck:false,webSecurity:true,webviewTag:false,allowRunningInsecureContent:false
  }});
  const page = view.webContents;
  page.setAudioMuted(true);
  win.contentView.addChildView(view);
  function resize() {
    const [width,height] = win.getContentSize();
    view.setBounds({x:0,y:86,width,height:Math.max(1,height-86)});
  }
  resize();
  win.on('resize',resize);
  let ready = false, host = '', issue = '', busy = false, state = 'unknown', checked = false;
  function send() {
    if (ready && !local.isDestroyed()) local.send('login:view',{host,issue,busy,state,checked});
  }
  function problem(message) { issue = message; send(); }
  lockNavigation(page,platform,(_url,popup) => {
    if (!popup) problem('平台跳转受限，请从官方登录页重试。');
  });
  page.on('did-navigate',(_e,url)=>{
    if (!allowed(url,platform)) return;
    host = new URL(url).hostname;
    issue = '';
    send();
    if (host !== 'passport.bilibili.com') events.arrived();
  });
  page.on('did-fail-load',(_e,code,_desc,_url,main)=>{
    if (main && code !== -3) { host=''; problem('登录页加载失败，请检查网络或代理，然后重试。'); }
  });
  page.on('render-process-gone',()=>problem('登录页已停止响应，请重新打开。'));
  const start = () => {
    if (page.isDestroyed()) return;
    host = ''; issue = ''; checked = false; send();
    page.loadURL(BILI_LOGIN).catch(error => {
      if (!page.isDestroyed() && error.code !== 'ERR_ABORTED' && !issue) problem('无法打开登录页，请检查网络后重试。');
    });
  };
  local.ipc.on('login:action',(event, action)=>{
    if (event.sender !== local || event.senderFrame !== local.mainFrame) return;
    if (action === 'check' && !busy) {checked = true; events.check();}
    if (action === 'retry') start();
  });
  win.once('closed',()=>{
    ready = false;
    if (!page.isDestroyed()) page.close({waitForBeforeUnload:false});
    events.closed();
  });
  win.loadFile(path.join(__dirname,'../renderer/login.html')).then(()=>{
    if (win.isDestroyed()) return;
    ready = true; send();
    if (!hidden) win.show();
    start();
  }).catch(()=>{if(!win.isDestroyed())win.destroy()});
  return {
    focus(){
      if (hidden || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();win.focus();
    },
    update(snapshot){busy=snapshot.busy;state=snapshot.state;send();},
    finish(){if(!win.isDestroyed())win.destroy();}
  };
}
module.exports={createLoginWindow};
