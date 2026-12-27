// Optional, anonymous public player test. No personal profile and no captured media.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lw-platform-'));
app.setPath('userData',dir);app.setPath('sessionData',dir);
app.commandLine.appendSwitch('mute-audio');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
require('../src/main/main.js');
async function test(){
 await app.whenReady();let win;
 for(let i=0;i<60&&!win;i++){await sleep(130);win=BrowserWindow.getAllWindows()[0]}
 const ev=src=>win.webContents.executeJavaScript(src,true);
 for(let i=0;i<60;i++){if(await ev('document.querySelector("#app")?.dataset.ready'))break;await sleep(120)}
 await ev(`(async()=>{
  window.mod=await import('./js/tileManager.js');
  const {state}=await import('./js/state.js');
  state.workspace.audioMode='muted';
  state.settings.autoRetry=false;
  const inputs=['@NASA','6'];
  const rooms=await Promise.all(inputs.map(v=>window.liveWall.parseRoomInput(v)));
  mod.openRoomsBatch(rooms.map((r,i)=>({...r,defaultMode:'pure',id:'verification'+i})));
 })()`);
 const traces=[];
 for(let i=0;i<15;i++){
   await sleep(1400);
   const current=await ev('mod.getPlaybackStats().map(({status,width,height,fps,total})=>({status,width,height,fps,total}))');
   traces.push(current);
   if(i>=5&&current.every(s=>s.status==='playing'||s.status==='ended'||s.status==='failed'))break;
 }
 const info=await ev(`Promise.all([...document.querySelectorAll('webview')].map(async g=>{
   try {return await g.executeJavaScript(\`(()=>{
     const v=document.querySelector('video');
     const r=v?.getBoundingClientRect();
     return {host:location.hostname,hasVideo:!!v,readyState:v?.readyState,mediaError:v?.error?.code||0,
       adapted:!!document.getElementById('lw-platform-style'),viewport:[innerWidth,innerHeight],
       videoRect:r?[r.x,r.y,r.width,r.height].map(Math.round):null,
       player:!!document.querySelector('#live-player,#movie_player,.live-player-mounter'),chat:!!document.querySelector('#chat-history-list,iframe#chatframe'),
       loginPrompt:!!document.querySelector('.yt-playability-error-supported-renderers,.passport-login-container'),
       isAdvertisement:!!document.querySelector('#movie_player.ad-showing')};
   })()\`)}catch{return {failed:true}}
 }))`);
 const modes=[];
 for(const mode of ['chat','danmaku','original','pure']){
   await ev(`for(const el of document.querySelectorAll('.stream-tile'))el.querySelector('[data-mode="${mode}"]').click()`);
   await sleep(1700);
   const views=await ev(`Promise.all([...document.querySelectorAll('webview')].map(async g=>{
     try{return {muted:g.isAudioMuted(),...await g.executeJavaScript(\`(()=>{
      const v=document.querySelector('video');
      const chat=document.querySelector('#chatframe,#aside-area-vm,.aside-area');
      const rect=el=>el?[el.getBoundingClientRect().width,el.getBoundingClientRect().height].map(Math.round):null;
      return {video:rect(v),chat:rect(chat),time:Math.round((v?.currentTime||0)*10)/10,
        frames:v?.getVideoPlaybackQuality?.().totalVideoFrames||0,
        styling:!!document.getElementById('lw-platform-style'),chatDoc:!!chat?.contentDocument?.body,
        chatList:!!(chat?.contentDocument?.querySelector('yt-live-chat-item-list-renderer #items')||document.querySelector('#chat-history-list,.chat-history-list,.chat-history-panel'))}
     })()\`)}}catch{return {error:true}}
   }))`);
   modes.push({mode,views});
 }
 const out=path.resolve(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
 fs.mkdirSync(out,{recursive:true});
 const result={time:new Date(),info,traces,modes};fs.writeFileSync(path.join(out,'platform.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify({info,last:traces.at(-1)}));
}
test().then(()=>app.exit(0),()=>{console.error('Anonymous check could not finish');app.exit(1)});
setTimeout(()=>app.exit(2),43000);
