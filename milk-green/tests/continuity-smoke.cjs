// Explicit online regression. Fresh Electron profile + separate browser profile.
// Keep the real app, real IPC and public stream, replace only the OS launcher
// to start/close a muted, anonymous browser on a disposable Windows desktop.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lw-continuity-'));
for(const name of ['userData','sessionData'])app.setPath(name,tmp);
app.commandLine.appendSwitch('mute-audio');
const target=process.argv.find(a=>a.startsWith('--package-dir='));
const source=target?path.resolve(target.slice(14),'resources/app'):path.join(__dirname,'..');
const version=require(path.join(source,'package.json')).version;
const out=path.resolve(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
fs.mkdirSync(out,{recursive:true});
const helper=path.join(out,'TestBrowserContinuity.exe');
const browser=process.argv.includes('--chrome')?'chrome':'msedge';
const api=require(path.join(source,'src/main/browserPlayback'));
const create=api.createBrowserPlayback;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const report={version,packaged:!!target,browser,publicStream:'@NASA',authenticated:false,launches:0,opened:false,closed:false,samples:[]};
let doneCode=null;
api.createBrowserPlayback=opts=>create({...opts,paths:{[browser]:browser},
  systemOpen:async()=>{throw Error('unexpected browser')},
  run:async (exe,args)=>{
    assert.equal(exe,browser);assert.deepEqual(args,['https://www.youtube.com/@NASA/live']);
    assert.equal(++report.launches,1);
    const child=spawn(helper,[browser,args[0]],{windowsHide:true,stdio:['ignore','pipe','ignore']});
    child.once('error',()=>{doneCode=-1});
    child.once('close',code=>{doneCode=code});
    createInterface({input:child.stdout}).on('line',line=>{
      if(line==='OPEN')report.opened=true;
      if(line==='CLOSED')report.closed=true;
    });
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject)});
  }
});
require(path.join(source,'src/main/main.js'));
let win;
const ev=code=>win.webContents.executeJavaScript(code,true);
async function until(fn,timeout=18000){
  const end=Date.now()+timeout;
  while(Date.now()<end){if(await fn())return;await sleep(160)}
  throw Error('deadline');
}
async function sample(stage){
  const result=await ev('takeSample()');
  if(!result){
    const status=await ev('mod.getPlaybackStats()[0]?.status');
    report.samples.push({stage,status,missing:true});
    console.log(stage,'missing player',status);
    return;
  }
  report.samples.push({stage,...result});
  console.log(stage,JSON.stringify(result));
  return result;
}
async function run(){
  await app.whenReady();
  await until(()=>(win=BrowserWindow.getAllWindows()[0]));
  assert.ok(!win.isVisible());
  await until(()=>ev('document.querySelector("#app")?.dataset.ready==="true"'));
  await ev(`(async()=>{
    window.model=(await import('./js/state.js')).state;
    window.mod=await import('./js/tileManager.js');
    model.settings.autoRetry=false;
    model.workspace.audioMode='muted';
    document.getElementById('quick-open-input').value='@NASA';
    document.getElementById('quick-open-form').requestSubmit();
    window.takeSample=async()=>{
      const view=document.querySelector("webview");
      if(!view)return null;
      const details=await view.executeJavaScript(\`(()=>{
        const v=document.querySelector('video'),p=document.getElementById('movie_player');
        if(!v)return {};
        const q=v.getVideoPlaybackQuality();
        return {time:+v.currentTime.toFixed(2),frames:q.totalVideoFrames-q.droppedVideoFrames,
          paused:v.paused,width:v.videoWidth,height:v.videoHeight,ad:!!p?.classList.contains('ad-showing'),
          live:!!(p?.getVideoData?.()?.isLive||p?.classList.contains('ytp-live')||v.duration===Infinity),
          origin:performance.timeOrigin};
      })()\`);
      return {id:view.getWebContentsId(),status:mod.getPlaybackStats()[0].status,muted:view.isAudioMuted(),...details};
    };
  })()`);
  await until(()=>ev('takeSample().then(s=>s?.status==="playing"&&s.frames>25&&!s.ad&&s.live).catch(()=>false)'),45000);
  assert.equal(report.launches,0);
  const before=await sample('canvas');
  await ev("document.querySelector('.btn-tile-ext').click()");
  await until(()=>doneCode!==null||report.opened,24000);
  assert.ok(report.opened);
  await sleep(1800);
  assert.equal(report.closed,false);
  await sample('browser-open');
  await until(()=>doneCode!==null,18000);
  assert.equal(doneCode,0);
  assert.ok(report.closed);
  await sample('browser-closed');
  await sleep(5500);
  await sample('5.5s-after-close');
  report.steady=report.samples.every((s,i,arr)=>s.status==='playing'&&s.muted&&!s.paused&&!s.ad&&s.live&&s.origin===before.origin&&s.id===before.id&&(!i||(s.frames>arr[i-1].frames&&s.time>arr[i-1].time)));
  assert.ok(report.steady);
}
const save=code=>{
  report.exit=code;
  fs.writeFileSync(path.join(out,'continuity-'+browser+(target?'-'+version:'-source')+'.json'),JSON.stringify(report,null,2));
  app.exit(code);
};
setTimeout(()=>save(2),110000);
run().then(()=>save(0),async err=>{
  console.log('failed',err.name,err.stack?.split('\n').filter(l=>l.includes('continuity-smoke.cjs')).map(l=>l.slice(-16)),{doneCode});
  try{await sample('failure')}catch{}
  save(1);
});

