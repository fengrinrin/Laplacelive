'use strict';
// Six synthetic panes by default. --live-only is the optional anonymous public probe.
// All cookies, settings, audio, and writes use an isolated disposable profile.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'laplacelive-milk-green-six-'));
app.setPath('userData',dir);app.setPath('sessionData',dir);
app.commandLine.appendSwitch('mute-audio');
const arg=key=>process.argv.find(v=>v.startsWith('--'+key+'='))?.split('=').slice(1).join('=');
const source=arg('package-dir')?path.resolve(arg('package-dir'),'resources/app'):path.resolve(__dirname,'..');
const version=require(path.join(source,'package.json')).version;
const {parseRoomInput,fetchRoomStatus}=require(path.join(source,'src/main/liveService.js'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const reports=path.join(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
fs.mkdirSync(reports,{recursive:true});
const liveOnly=process.argv.includes('--live-only');
const rooms=liveOnly?[parseRoomInput('6')]:Array.from({length:6},(_,i)=>({
  platform:'demo',demo:true,title:'示例 '+(i+1),roomKey:String(i+1),url:'demo:'+(i+1)
}));
if(!liveOnly){
  app.commandLine.appendSwitch('disable-background-networking');
  const offline=ss=>ss.webRequest.onBeforeRequest((req,done)=>done({cancel:!/^(file|about|blob|data|devtools):/.test(req.url)}));
  app.on('session-created',offline);
  app.whenReady().then(()=>{offline(session.defaultSession);offline(session.fromPartition('persist:livewall'));});
}
require(path.join(source,'src/main/main.js'));
const health=`(()=>{
 const v=document.querySelector('#movie_player video.html5-main-video, video');
 const p=document.querySelector('#movie_player');
 const pr=p?.getPlayerResponse?.()||window.ytInitialPlayerResponse;
 const s=pr?.playabilityStatus;
 const err=document.querySelector('.ytp-error-content-wrap,.yt-playability-error-supported-renderers');
 const r=v?.getBoundingClientRect();
 const reasonKey=/playback id|播放 ?id|再生 ?id/i.test(err?.innerText)?'playback-id':/try again|发生|發生|再試/i.test(err?.innerText)?'retry':/sign in|登录|登入|ログイン/i.test(err?.innerText)?'login':/browser|浏览器|瀏覽器/i.test(err?.innerText)?'browser':'';
 const resumed=parseInt(new URL(location.href).searchParams.get('t'))||0;
 const match=p?.closest('ytd-watch-flexy[video-id]')?.getAttribute('video-id')===new URL(location.href).searchParams.get('v');
 return {reasonKey,resumed,match,badge:p?.querySelector('.ytp-live-badge')?.getClientRects().length,start:v?.seekable?.length?v.seekable.start(0):null,code:String(s?.status||'').replace(/[^A-Z_]/g,'').slice(0,40),live:pr?.videoDetails?.isLive||pr?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails?.isLiveNow||false,ad:p?.classList.contains('ad-showing'),err:!!err?.innerText?.trim(),errVisible:!!err?.getBoundingClientRect()?.width,yt:p?.getPlayerState?.(),player:!!p,v:!!v,videoCount:document.querySelectorAll('video').length,w:Math.round(r?.width||0),time:Math.round(v?.currentTime||0),frames:v?.getVideoPlaybackQuality?.()?.totalVideoFrames||0,paused:v?.paused,ready:v?.readyState,media:v?.error?.code||0};
})()`;
async function test(){
 await app.whenReady();let win;
 for(let i=0;i<60&&!win;i++){await sleep(130);win=BrowserWindow.getAllWindows()[0]}
 const ev=src=>win.webContents.executeJavaScript(src,true);
 for(let i=0;i<60;i++){if(await ev('document.querySelector("#app")?.dataset.ready'))break;await sleep(120)}
 if(liveOnly){
   const ses=session.fromPartition('persist:livewall');
   const channels=['@NASA','@SkyNews','@DWNews','@euronews','@AlJazeeraEnglish','@france24_en','@EarthCam','@NBCNews','@news4tucson','@ABCNews','@CBSNews'];
   for(const handle of channels){
    const info=await fetchRoomStatus(ses,parseRoomInput(handle));
    if(info.state==='live' && info.videoId) rooms.push(parseRoomInput('https://www.youtube.com/watch?v='+info.videoId));
    if(rooms.length===6)break;
   }
   console.log('Confirmed live YouTube rooms',rooms.length-1);
 }
 const failures={};
 session.fromPartition('persist:livewall').webRequest.onErrorOccurred(d=>{
  const host=new URL(d.url).hostname;
  if(!/googlevideo\.com$|youtube\.com$/.test(host))return;
  const label=[host.endsWith('googlevideo.com')?'media':'site',d.resourceType,d.error].join(':');
  failures[label]=(failures[label]||0)+1;
 });
 await ev(`(async()=>{
  window.mod=await import('./js/tileManager.js');
  const {state}=await import('./js/state.js');
  state.workspace.audioMode='muted';state.settings.autoRetry=true;
  mod.openRoomsBatch(${JSON.stringify(rooms)}.map((r,i)=>({...r,defaultMode:'danmaku',id:'verification'+i})));
 })()`);
 const start=Date.now(),traces=[],seconds=Math.min(300,Number(arg('seconds'))||80);
 while(Date.now()-start<seconds*1000){
  await sleep(4000);
  const detail=await ev(`Promise.all([...document.querySelectorAll('.stream-tile')].map(async t=>{
    const g=t.querySelector('webview');
    const base={status:t.dataset.status,reason:t.querySelector('.tile-state-label').textContent};
    if(!g)return base;
    try{return {...base,id:g.getWebContentsId(),...await Promise.race([g.executeJavaScript(${JSON.stringify(health)}),new Promise(r=>setTimeout(()=>r({timeout:true}),1000))])}}catch{return base}
  }))`);
  const at=Math.round((Date.now()-start)/1000);
  traces.push({at,detail});
  const tag=(arg('run')||'').replace(/[^a-zA-Z0-9_-]/g,'');
  fs.writeFileSync(path.join(reports,'multi-'+version+'-'+(liveOnly?'public':'demo')+tag+'.json'),JSON.stringify({version,at,failures,traces},null,2));
  if(at%12<5)console.log(at,detail.map(v=>[v.status,v.code,v.frames,v.yt].join('/')).join(' '));
 }
 console.log('summary',JSON.stringify({failures,last:traces.at(-1)}));
}
test().then(()=>app.exit(0),()=>{console.error('Anonymous check could not finish');app.exit(1)});
setTimeout(()=>app.exit(2),340000);

