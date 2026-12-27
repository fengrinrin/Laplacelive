// Launch the real app with an isolated, scratch profile. No network, no account.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lw-integration-'));
app.setPath('userData',dir);app.setPath('sessionData',dir);
const out=require('./report-dir.cjs');
fs.mkdirSync(out,{recursive:true});
const results=[],exceptions=[];
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.on('web-contents-created',(_e,c)=>{
  c.on('console-message',({level,message:msg,lineNumber:line,sourceId:source})=>{
    const severity=({debug:0,info:1,warning:2,error:3})[level]??level;
    if(severity>1 && !msg.startsWith('%cElectron Security Warning'))console.log('Renderer',level,msg.slice(0,350),line,path.basename(source));
    if(severity>2&&msg!=='Failed to load resource: net::ERR_BLOCKED_BY_CLIENT')exceptions.push(msg.slice(0,180));
  });
});
app.whenReady().then(()=>{
  for(const ss of [session.defaultSession,session.fromPartition('persist:livewall')]){
    ss.webRequest.onBeforeRequest((d,cb)=>cb({cancel:! /^(file|data|about|blob|devtools):/.test(d.url)}));
  }
});
const target=process.argv.find(x=>x.startsWith('--package-dir='));
const source=target?path.resolve(target.slice(14),'resources/app'):path.join(__dirname,'..');
require(path.join(source,'src/main/main.js'));
let win;
const ev=code=>win.webContents.executeJavaScript(code,true);
const shot=async name=>{const capture=()=>win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});await delay(280);await capture();win.webContents.invalidate();await delay(220);await capture();await delay(200);const img=await capture();if(img.isEmpty())throw Error('Empty image');fs.writeFileSync(path.join(out,name+'.png'),img.toPNG())};
async function until(expr,timeout=12000){
  const end=Date.now()+timeout;
  while(Date.now()<end){if(await ev(expr))return;await delay(120)}
  throw Error('Timed out waiting for '+expr);
}
const check=(x,name)=>{assert.ok(x,name);results.push(name)};
async function main(){
  await app.whenReady();
  for(let i=0;i<80;i++){win=BrowserWindow.getAllWindows()[0];if(win)break;await delay(100)}
  assert.ok(win);
  win.setSize(1440,860);
  await until("document.querySelector('#app')?.dataset.ready==='true'");
  await ev(`(async()=>{window.$=id=>document.getElementById(id);window.click=s=>document.querySelector(s).click();})()`);
  await ev("click('#theme-open')");
  await shot('appearance-editor');
  check(await ev("[...document.querySelectorAll('.presets img')].every(img=>img.naturalWidth>=1920)"),'all preset images load');
  for(const name of ['forest','ember','iris','ocean']){
    await ev("click('button[data-preset="+name+"]')");
    await ev("click('button[data-mode="+(name==='forest'?'light':'dark')+"]');click('#theme-save')");
    await shot('appearance-'+name);
    check(await ev("document.documentElement.dataset.preset==='"+name+"'"),'persist '+name);
    await ev("click('#theme-toggle')");
  }
  await ev("click('button[data-mode=light]');click('#theme-plain');click('#theme-save')");
  check(await ev("getComputedStyle($('canvas-empty')).backgroundImage==='none'"),'solid background');
  await shot('appearance-solid');
  win.setSize(820,520);
  await ev("click('#theme-toggle')");
  await shot('appearance-compact-editor');
  check(await ev("document.querySelector('.theme-scroll').scrollHeight<=document.querySelector('.theme-scroll').clientHeight"),'minimum dialog fits');
  const input=(id,text)=>ev("$('"+id+"').value="+JSON.stringify(text)+";$('"+id+"').dispatchEvent(new Event('input'))");
  await input('theme-name','标'.repeat(30));
  await input('theme-subtitle','副'.repeat(56));
  await ev("click('#theme-save')");
  await delay(150);
  await shot('appearance-long-text');
  check(await ev("document.querySelector('.welcome').getBoundingClientRect().top >= $('canvas').getBoundingClientRect().top && $('welcome-follows').getBoundingClientRect().bottom <= $('canvas').getBoundingClientRect().bottom"),'longest text fits at minimum window');
  await ev("click('#theme-toggle');click('#theme-reset');click('#theme-save')");
  await shot('appearance-compact');
  check(!exceptions.length,'no page errors');
  console.log(results);
}
setTimeout(()=>app.exit(2),50000);
main().then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)});
