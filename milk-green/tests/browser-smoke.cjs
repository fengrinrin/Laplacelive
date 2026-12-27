// Real hidden LaplaceLive and canvas players. Local moving video fixtures replace
// remote pages. Only external browser launches and placement are simulated.
'use strict';
const {app,BrowserWindow,session,webContents}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lw-browser-'));
for(const key of ['userData','sessionData'])app.setPath(key,dir);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('disable-background-networking');
const target=process.argv.find(a=>a.startsWith('--package-dir='));
const source=target?path.resolve(target.slice(14),'resources/app'):path.join(__dirname,'..');
const out=path.join(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
const reportName='youtube-'+require('../package.json').version;
fs.mkdirSync(out,{recursive:true});
const launched=[],placed=[],checks=[];
const api=require(path.join(source,'src/main/browserPlayback.js'));
const create=api.createBrowserPlayback;
let fail=false;
api.createBrowserPlayback=opts=>create({...opts,paths:{chrome:'chrome',msedge:'msedge'},
  run:async (id,args)=>{if(fail)throw Error('simulated');launched.push({id,args})},
  arrange:async(id,list)=>{placed.push(...list.map(j=>j.rect));return list.map((_,i)=>i)},
  systemOpen:async url=>launched.push({id:'system',args:[url]})
});
const {AppStore,DEFAULT_DATA}=require(path.join(source,'src/main/store.js'));
const {parseRoomInput}=require(path.join(source,'src/main/liveService.js'));
const old=structuredClone(DEFAULT_DATA);
old.settings.youtubeExternal=true;
old.settings.youtubeBrowser='msedge';
old.settings.pollIntervalSec=0;
old.settings.autoRetry=false;
old.rooms.push({...parseRoomInput('@NASA'),id:'fixture',alias:'Fixture',groupId:'default'});
old.workspace.tiles.push({...parseRoomInput('6'),id:'fixtureBili',volume:0.63});
const backup=JSON.stringify(old);
// Exercise both import and direct upgrade from a compatible data file.
const imported=new AppStore(dir).importJSON(backup);
assert.ok(imported.rooms.length===1 && imported.workspace.tiles.length===1);
fs.writeFileSync(path.join(dir,'livewall-data.json'),backup);
const fixture=`<!doctype html><meta charset="utf-8"><title>Offline fixture</title>
<style>body{margin:0;background:#102523}video{width:100vw;height:100vh}</style>
<div id="movie_player"><video class="html5-main-video" muted autoplay playsinline></video></div>
<script>
const c=document.createElement('canvas');c.width=320;c.height=180;
const ctx=c.getContext('2d'),v=document.querySelector('video');
v.srcObject=c.captureStream(15);
let frame=0;
setInterval(()=>{ctx.fillStyle='#16333b';ctx.fillRect(0,0,320,180);ctx.fillStyle='#70e4c3';ctx.fillRect(++frame%300,40,14,100)},65);
v.play().catch(()=>{});
</script>`;
const local=/^(file:|about:|data:|blob:)/;
const lock=ss=>ss.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!local.test(d.url)}));
app.on('session-created',lock);
app.whenReady().then(()=>{
  lock(session.defaultSession);
  const live=session.fromPartition('persist:livewall');
  // Every HTTPS request in this isolated session is served locally.
  live.protocol.handle('https',request=>{
    const url=new URL(request.url);
    if(url.hostname==='www.youtube.com' || url.hostname==='live.bilibili.com'){
      return new Response(fixture,{headers:{'Content-Type':'text/html; charset=utf-8'}});
    }
    if(url.hostname==='api.bilibili.com' && url.pathname==='/x/web-interface/nav'){
      return Response.json({code:-101,data:{isLogin:false}});
    }
    return new Response('',{status:404});
  });
  live.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!local.test(d.url)&&!d.url.startsWith('https:')}));
});
require(path.join(source,'src/main/main.js'));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const check=(label,ok)=>{assert.ok(ok,label);checks.push(label)};
let win;
const ev=code=>win.webContents.executeJavaScript(code,true);
async function until(code){
  for(let i=0;i<140;i++){if(await ev(code))return;await wait(75)}
  throw Error('timeout '+code);
}
async function run(){
  await app.whenReady();
  for(let i=0;i<50&&!win;i++){win=BrowserWindow.getAllWindows()[0];await wait(100)}
  win.setSize(1100,735);
  await until('document.querySelector("#app")?.dataset.ready==="true"');
  await ev(`(async()=>{
    window.by=id=>document.getElementById(id);
    window.click=id=>by(id).click();
    window.model=(await import('./js/state.js')).state;
    window.mod=await import('./js/tileManager.js');
    window.audio=await import('./js/audioEngine.js');
    window.views=()=>[...document.querySelectorAll('webview')];
    window.ws=model.workspace;
    window.playing=n=>views().length===n&&mod.getPlaybackStats().filter(s=>s.status==='playing').length===n;
    window.frameCounts=()=>Promise.all(views().map(v=>v.executeJavaScript("document.querySelector('video').getVideoPlaybackQuality().totalVideoFrames")));
    window.snapshot=()=>JSON.stringify({
      ids:views().map(v=>v.getWebContentsId()), muted:views().map(v=>v.isAudioMuted()),
      layout:ws.layoutKind, audio:[ws.audioMode,ws.audioLocked,ws.masterVolume,ws.activeAudioTileId],
      tiles:ws.tiles.map(t=>[t.id,t.url,t.x,t.y,t.w,t.h,t.volume,t.manualMuted,t.mode])
    });
  })()`);
  await until('playing(1)');
  check('startup restores the existing Bilibili canvas without launching a browser',launched.length===0);
  check('obsolete external-only preference is neutralized on import and upgrade',
    !imported.settings.youtubeExternal && await ev('!model.settings.youtubeExternal && !by("yt-external")'));
  await ev('document.querySelector(".room-card[data-room-id=fixture]").click()');
  await until('playing(2)');
  check('clicking a YouTube favorite uses the canvas even after an external-only upgrade',launched.length===0);
  await ev('by("quick-open-input").value="https://www.youtube.com/@Test123/live";by("quick-open-form").requestSubmit()');
  await until('playing(3)');
  check('pasted YouTube link opens a second internal player without browser login',launched.length===0);
  await ev(`(()=>{
    const y=ws.tiles.filter(t=>t.platform==='youtube');
    audio.setTileVolume(y[0].id,.43); audio.setTileVolume(y[1].id,.27);
    audio.selectAudio(y[0].id,{solo:true}); audio.toggleAudioLock();
    window.original=views();window.baseline=snapshot();
    window.intact=()=>playing(3) && original.every((v,i)=>v.isConnected&&v===views()[i]) && baseline===snapshot()
      && !document.querySelector('[data-status=external]') && !document.body.textContent.includes('恢复内播');
  })()`);
  const before=await ev('frameCounts()');
  await ev('click("btn-open-auth")');
  await until('!by("yt-split").disabled');
  check('Bilibili excluded from browser wall',await ev('mod.browserRooms().length===2'));
  check('embedded Google login explicitly unavailable',await ev("window.liveWall.openLogin('youtube')")===false);
  await ev('by("yt-browser").value="chrome";by("yt-browser").dispatchEvent(new Event("change"))');
  await until('model.settings.youtubeBrowser==="chrome" && !by("btn-login-yt").disabled');
  check('browser preference persists without reviving the obsolete switch',await ev('window.liveWall.getStore().then(s=>!s.settings.youtubeExternal && s.settings.youtubeBrowser==="chrome")'));
  await ev('by("toast-container").replaceChildren()');
  await wait(380);
  const capture=()=>win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
  await capture();win.webContents.invalidate();await wait(370);
  const shot=await capture();fs.writeFileSync(path.join(out,reportName+'.png'),shot.toPNG());
  await ev('click("btn-login-yt")');
  await until('!by("btn-login-yt").disabled');
  check('selected Chrome gets only official YouTube login',launched.length===1&&launched[0].id==='chrome'&&launched[0].args[0].startsWith('https://www.youtube.com/signin?'));
  check('login keeps all guests, WebContents IDs, volume, mute and layout',BrowserWindow.getAllWindows().length===1&&await ev('intact()'));
  await ev('click("yt-split")');
  await until('!by("yt-split").disabled');
  check('two real DIP rectangles passed to placement stub',placed.length===2&&placed.every(r=>r.width>0&&r.height>0));
  check('external split opens two additional windows and keeps both original YouTube players',
    launched.length===3&&launched.slice(1).every(l=>l.id==='chrome'&&l.args[0]==='--new-window')&&await ev('intact()'));
  await ev('document.querySelector("[data-close-modal=modal-auth]").click()');
  await ev('mod.watchInBrowser([model.rooms.find(r=>r.id==="fixture")])');
  check('explicit single-room browser copy keeps players and audio untouched',launched.length===4&&launched[3].id==='chrome'&&launched[3].args[0]==='https://www.youtube.com/@NASA/live'&&await ev('intact()'));
  fail=true;
  await ev('mod.watchInBrowser([model.rooms.find(r=>r.id==="fixture")])');
  check('browser failure keeps the same webviews and settings',await ev('intact()'));
  await wait(600);
  const after=await ev('frameCounts()');
  check('all original video fixture frame counters advanced after external actions',after.length===3&&after.every((v,i)=>v>before[i])&&await ev('intact()'));
  await ev(`audio.toggleAudioLock();views()[2].dispatchEvent(new Event('focus'))`);
  await wait(180);
  check('focus alone does not change unlocked listening selection', await ev('!ws.audioLocked&&ws.activeAudioTileId===ws.tiles[1].id'));
  const third=webContents.fromId(await ev('views()[2].getWebContentsId()'));
  for(const type of ['mouseMove','mouseDown','mouseUp'])third.sendInputEvent({type,x:35,y:35,button:'left',clickCount:1});
  await until('ws.activeAudioTileId===ws.tiles[2].id');
  check('trusted click on the other player still selects its audio', await ev('playing(3)&&views()[1].isAudioMuted()&&!views()[2].isAudioMuted()'));
  const result={packaged:!!target,simulatedBrowserLaunch:true,offlineVideoFixtures:true,before,after,checks};
  fs.writeFileSync(path.join(out,reportName+'.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
}
setTimeout(()=>app.exit(2),47000);
run().then(()=>app.exit(0),err=>{console.error(err.message,checks.length);app.exit(1)});

