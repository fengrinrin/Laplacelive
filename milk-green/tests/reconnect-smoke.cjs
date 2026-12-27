'use strict';
// Use Chromium's real video events, IPC, clock, renderer and store in an isolated app.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lw-reconnect-'));
for(const key of ['userData','sessionData'])app.setPath(key,dir);
app.commandLine.appendSwitch('mute-audio');
const target=process.argv.find(v=>v.startsWith('--package-dir='));
const root=target?path.resolve(target.slice(14),'resources/app'):path.join(__dirname,'..');
const visits={};
const fixture=`<html><body style="background:#172528">
 <div id="movie_player"><video class="html5-main-video" autoplay muted></video></div>
 <script>
 const v=document.querySelector('video'), canvas=document.createElement('canvas');
 canvas.width=320;canvas.height=180;
 const ctx=canvas.getContext('2d');
 let tick=0;
 v.srcObject=canvas.captureStream(12);
 setInterval(()=>{ctx.fillStyle='#237885';ctx.fillRect(++tick%310,80,10,20);},80);
 v.play();
 </script></body></html>`;
const doc=body=>new Response(body,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
app.whenReady().then(()=>{
  const live=session.fromPartition('persist:livewall');
  live.protocol.handle('https',req=>{
    const url=new URL(req.url),name=url.searchParams.get('v');
    if(!name || url.hostname!=='www.youtube.com')return Response.json({code:-101});
    visits[name]=(visits[name]||0)+1;
    if(name==='EmptyStart1' && visits[name]===1) return doc('<div id="movie_player"></div>');
    if(name==='Protected01')return doc('<div id="movie_player"><div class="ytp-error-content-wrap">Sign in to verify your age</div></div>');
    return doc(fixture);
  });
});
require(path.join(root,'src/main/main.js'));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function run(){
 await app.whenReady();
 let win;
 for(let i=0;i<80&&!win;i++){win=BrowserWindow.getAllWindows()[0];await wait(80)}
 const ev=s=>win.webContents.executeJavaScript(s,true);
 const until=async(s,ms=8000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await ev(s))return;await wait(100)}throw Error(s)};
 await until('document.querySelector("#app")?.dataset.ready');
 await ev(`(async()=>{
  const {state}=await import('./js/state.js');
  const mod=await import('./js/tileManager.js');
  state.settings.performanceMode='custom';state.settings.loadConcurrency=6;
  state.workspace.audioMode='muted';
  window.statuses=()=>mod.getPlaybackStats().map(s=>s.status);
  window.guests=()=>[...document.querySelectorAll('webview')];
  window.layout=()=>JSON.stringify(state.workspace.tiles.map(t=>[t.id,t.mode,t.volume,t.x,t.y,t.w,t.h]));
  const ids=['StableOne01','PlayerFault','EmptyStart1','Protected01','UserPaused1','FreezeMedia'];
  mod.openRoomsBatch(await Promise.all(ids.map(id=>window.liveWall.parseRoomInput('https://www.youtube.com/watch?v='+id))));
 })()`);
 await until('statuses().filter(s=>s==="playing").length===4 && statuses()[3]==="failed"');
 await ev(`(async()=>{
  window.old=guests();window.before=layout();
  await old[4].executeJavaScript("v.pause()");
  await old[1].executeJavaScript("v.pause(); v.srcObject=null; v.load(); document.querySelector('#movie_player').insertAdjacentHTML('beforeend','<div class=ytp-error-content-wrap>Something went wrong. Try again later.</div>')");
  await old[5].executeJavaScript("v.srcObject=null; v.load()");
 })()`);
 const trace=[];
 for(let i=0;i<34;i++){
  await wait(1000);
  const state=await ev('statuses()');
  trace.push(state);
  if(state.join(',')==='playing,playing,playing,failed,paused,playing' && visits.EmptyStart1===2 && visits.FreezeMedia===2)break;
 }
 const steady=await ev('guests().map((g,i)=>g===old[i])');
 const preserved=await ev('before===layout() && guests().every(g=>g.isAudioMuted())');
 const result={packaged:!!target,visits,trace,steady,preserved};
 const out=path.resolve(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
 fs.mkdirSync(out,{recursive:true});
 fs.writeFileSync(path.join(out,'reconnect.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify({visits,steady,preserved,last:trace.at(-1)}));
 assert.deepStrictEqual(steady,[true,false,false,true,true,false]);
 assert.deepStrictEqual(trace.at(-1),['playing','playing','playing','failed','paused','playing']);
 assert.ok(preserved);
}
setTimeout(()=>app.exit(3),53000);
run().then(()=>app.exit(0),error=>{console.error(error.message);app.exit(1)});
