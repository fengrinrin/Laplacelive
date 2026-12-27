// Anonymous compatibility check. Uses the actual app and isolated profile.
// No account input, cookies exported, page HTML, URLs with query strings or screenshots.
'use strict';
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lw-guest-'));
for(const key of ['userData','sessionData'])app.setPath(key,dir);
app.commandLine.appendSwitch('mute-audio');
const target=process.argv.find(a=>a.startsWith('--package-dir='));
const source=target?path.resolve(target.slice(14),'resources/app'):path.join(__dirname,'..');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(label,fn){
  const end=Date.now()+18000;
  while(Date.now()<end){if(await fn())return;await wait(150)}
  throw Error('Timeout: '+label);
}
require(path.join(source,'src/main/main.js'));
const summary={isolated:true,packaged:!!target};
async function run(){
  await app.whenReady();
  let win;
  await until('host',()=>win=BrowserWindow.getAllWindows()[0]);
  const ev=code=>win.webContents.executeJavaScript(code);
  await until('bootstrap',()=>ev('document.querySelector("#app")?.dataset.ready==="true"'));
  assert.equal(win.isVisible(),false);
  await ev('document.getElementById("btn-open-auth").click()');
  await until('Bilibili status',()=>ev('!document.getElementById("auth-status-bili").textContent.includes("…")'));
  const ss=session.fromPartition('persist:livewall');
  const state=await ev('document.getElementById("auth-status-bili").textContent');
  const bili=summary.bili={guest:state==='未登录',form:false,redirect:false,bar:false};
  await ev('document.getElementById("btn-login-bili").click()');
  let child;
  await until('child',()=>child=BrowserWindow.getAllWindows().find(w=>w!==win));
  assert.equal(child.isVisible(),false);
  const remote=child.contentView.children[0].webContents;
  assert.ok(remote.session===ss);
  await require('./guest-login-probe.cjs')({remote,child,bili,until,assert});
  child.close();
  await until('dismissed',()=>child.isDestroyed()&&remote.isDestroyed());
  await until('post-cancel probe',()=>ev('!document.getElementById("btn-check-auth").disabled && document.getElementById("auth-status-bili").textContent==="未登录"'));
  bili.cancelled=true;
  console.log('bili',bili);
  await new Promise(resolve=>{win.once('closed',resolve);win.close()});
  console.log('Host closed');
  const out=path.join(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'guest-login-'+require('../package.json').version+'.json'),JSON.stringify(summary,null,2));
  assert.ok(summary.bili.guest && summary.bili.cancelled);
}
app.on('before-quit',e=>e.preventDefault());
process.on('uncaughtException',e=>{console.error('Exception', e.name);app.exit(1)});
app.on('quit',()=>console.log('Quit event'));
setTimeout(()=>app.exit(2),68000);
run().then(()=>app.exit(0),e=>{console.log('Guest test error',e.name,e.stack?.split('\n').filter(s=>s.includes('guest-login-probe')).map(s=>s.slice(-14)),summary);app.exit(1)});


