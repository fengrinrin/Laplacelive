const path = require('path');
const {pathToFileURL} = require('url');
const demo = pathToFileURL(path.resolve(__dirname,'../renderer/demo/index.html')).href;
const domains = ['live.bilibili.com','www.youtube.com','youtube.com','m.youtube.com','youtu.be'];
const loginHosts = ['passport.bilibili.com','www.bilibili.com','m.bilibili.com','live.bilibili.com','account.bilibili.com'];
function allowed(src, login = false){
  try {
    const u = new URL(src);
    if (u.protocol === 'file:') return !login && u.href.split('?')[0]===demo && /^\?scene=[1-9]$/.test(u.search) && !u.hash;
    if (u.protocol!=='https:' || u.username || u.password || u.port) return false;
    if(login)return (login===true || login==='bilibili') && loginHosts.includes(u.hostname);
    // Viewing YouTube is allowed. Its login endpoints belong in a real browser.
    if (/(^|\.)youtube\.com$/.test(u.hostname) && /^\/(?:signin|login)(?:\/|$)/i.test(decodeURIComponent(u.pathname))) return false;
    return domains.includes(u.hostname);
  }catch {return false}
}
function lockNavigation(contents, login=false, blocked=()=>{}) {
  contents.setWindowOpenHandler(({url})=>{blocked(url,true);return {action:'deny'}});
  for(const event of ['will-navigate','will-redirect']){
    contents.on(event,(e,url,_inPlace,mainFrame)=>{
      if (mainFrame!==false && !allowed(url,login)) { e.preventDefault();blocked(url,false); }
    });
  }
}
function protectHost(win){
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',e=>e.preventDefault());
  wc.on('will-attach-webview',(e,prefs,params)=>{
    if(!allowed(params.src) || params.partition!=='persist:livewall')return e.preventDefault();
    Object.assign(prefs,{preload:path.join(__dirname,'../preload/webviewPreload.js'),nodeIntegration:false,
      nodeIntegrationInSubFrames:false,contextIsolation:true,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false});
  });
}
module.exports={allowed,lockNavigation,protectHost};
