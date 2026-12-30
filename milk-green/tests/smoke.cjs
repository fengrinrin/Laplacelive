// Launch the real app with an isolated, scratch profile. No network, no account.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lw-integration-'));
app.setPath('userData',dir);app.setPath('sessionData',dir);
const out=path.join(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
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
  await ev(`(async()=>{window.$=id=>document.getElementById(id);window.click=s=>document.querySelector(s).click();window.mod=await import('./js/tileManager.js');window.st=(await import('./js/state.js')).state;window.ws=st.workspace;window.ids=()=>[...document.querySelectorAll('webview')].map(v=>v.getWebContentsId());})()`);
  await shot('01-welcome');
  check(await ev('ws.tiles.length===0 && !st.rooms.length'),'isolated empty profile');
  const point = await ev("(()=>{const b=$('try-demo'),r=b.getBoundingClientRect();const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);return {x,y,hit:b.contains(document.elementFromPoint(x,y))}})()");
  check(point.hit,'welcome action reachable by pointer');
  for(const type of ['mouseMove','mouseDown','mouseUp'])win.webContents.sendInputEvent({type,x:point.x,y:point.y,button:'left',clickCount:1});
  await until('ws.tiles.length===4');
  const waitPlaying=n=>until('mod.getPlaybackStats().filter(x=>x.status==="playing").length==='+n,30000);
  await waitPlaying(4);
  await until('mod.getPlaybackStats().every(x=>x.width>0&&x.height>0)');
  await until("$('stat-label').textContent.includes('4 / 4')");
  check(await ev('mod.getPlaybackStats().every(x=>x.width===960&&x.height===540)'),'4 live video elements reporting 960x540');
  await ev("$('toast-container').replaceChildren();window.orig=ids()");
  await shot('02-four');
  await ev("click('#btn-toggle-sidebar')");
  await shot('02-canvas');
  const beforeDrag=await ev("ws.mainTileId");
  const points=await ev(`[...document.querySelectorAll('.stream-tile')].slice(0,2).map((t,i)=>{const r=t.getBoundingClientRect();return {x:Math.round(r.left+(i?r.width/2:68)),y:Math.round(r.top+(i?r.height/2:17))}})`);
  const move=(type,point)=>win.webContents.sendInputEvent({type,...point,button:'left',clickCount:1,...(type==='mouseMove'?{modifiers:['leftButtonDown']}:{})});
  move('mouseDown',points[0]);await delay(100);
  move('mouseMove',{x:points[0].x+22,y:points[0].y+12});await delay(80);
  move('mouseMove',points[1]);await delay(150);move('mouseUp',points[1]);await delay(170);
  check(beforeDrag!==await ev('ws.mainTileId'),'pointer drag swaps two running views');
  await ev("window.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}))".replace('window.dispatchEvent','document.body.dispatchEvent'));
  check(beforeDrag===await ev('ws.mainTileId'),'keyboard layout undo');
  await ev("click('#btn-fullscreen')");
  await until("$('app').classList.contains('fullscreen-mode')");
  await ev("click('#btn-toggle-sidebar')");
  await until("$('sidebar').getBoundingClientRect().width>100 && $('app').classList.contains('reveal-rooms')",3000);
  check(await ev("$('sidebar').getBoundingClientRect().width>0 && getComputedStyle($('sidebar')).display!=='none'"),'room library can be revealed in fullscreen');
  await ev("click('#toggle-chat')");
  await until("$('chat-panel').offsetWidth>100",3000);
  check(await ev("$('chat-panel').offsetWidth>0"),'chat panel can be revealed in fullscreen');
  await ev("click('#chat-close');click('#btn-fullscreen')");
  await until("!$('app').classList.contains('fullscreen-mode')");
  await delay(280);
  await ev("click('#btn-toggle-sidebar')");await delay(300);
  await ev("click('#launch-layout');click('[data-kind=side]')");
  await shot('03-layout');
  await ev("click('#launch-mix');click('[data-audio-mode=all]');click('#mix-rows .mix-row:nth-child(2) button:nth-child(4)');click('#master-mute');click('#master-mute')");
  check(await ev("ws.audioMode==='all' && ws.tiles[1].manualMuted && document.querySelectorAll('.audio-active').length===3"),'master mute respects manual mute');
  await ev("click('[data-audio-mode=mix]');click('#lock-mix');click('#mix-rows .mix-row:nth-child(3) button:first-child')");
  check(await ev('ws.audioLocked && ws.activeAudioTileId!==ws.mainTileId'),'main picture and locked audio independent');
  await shot('04-mixer');
  await ev(`click('#launch-mix');click('[data-tab=scenes]');$('scene-name-input').value='四屏预览';click('#btn-save-scene')`);
  await until("document.querySelector('.act-apply')!==null");
  await ev("click('#launch-layout');click('[data-kind=grid]');click('#launch-layout');click('.act-apply')");
  await until("ws.layoutKind==='side'");
  check(await ev("JSON.stringify(orig)===JSON.stringify(ids())"),'same sources retain WebContents through scene restore');
  await ev("$('toast-container').replaceChildren()");
  await shot('05-scene');
  await ev("click('#stats')");
  await shot('06-monitor');
  await ev("click('#btn-open-settings');click('.pref-tabs button:nth-child(2)')");
  await shot('07-settings');
  await ev("click('.pref-tabs button:first-child');$('set-rail').checked=true;click('#btn-save-settings')");
  await until("st.settings.rail===true");
  win.setSize(820,520);
  await ev("click('[data-tab=rooms]');click('#launch-layout');click('[data-kind=grid]');click('#launch-layout');$('toast-container').replaceChildren()");
  await shot('08-small');
  check(await ev("document.querySelector('#topbar').scrollWidth<=innerWidth && [...document.querySelectorAll('.tile-header')].every(h=>h.scrollWidth<=h.clientWidth+1)"),'820px toolbar and compact tile buttons fit');
  await ev("click('#toggle-chat')");
  check(await ev("$('canvas').getBoundingClientRect().right<=$('chat-panel').getBoundingClientRect().left+1"),'no chat overlap on narrow screen');
  await ev("click('#toggle-chat');click('#btn-toggle-sidebar');click('#btn-toggle-sidebar')");
  win.setSize(1280,760);
  await ev(`click('#btn-add-room');$('rf-input').value='123456';$('rf-alias').value='离线验证';$('rf-open-now').checked=false;click('#room-form button[type=submit]')`);
  await until('st.rooms.length===1');
  await delay(600);
  check(await ev("st.rooms[0].roomKey==='123456' && st.runtime.liveStatuses[st.rooms[0].id]?.state==='unknown'"),'disabled network yields unknown status');
  await ev("click('#batch-add');$('batch-text').value='@demo123\\nhttps://live.bilibili.com/123456\\n123457';click('#batch-form button[type=submit]')");
  await until("st.rooms.length===3");
  await delay(500);await ev("$('toast-container').replaceChildren()");
  await shot('09-library');
  const perf=[];
  for(const n of [1,4,6,9]){
    await ev(`mod.clearAllTiles();mod.openRoomsBatch(Array.from({length:${n}},(_,i)=>({demo:true,platform:'demo',roomKey:String(i+1),url:'demo:'+(i+1),title:'样片 '+(i+1),defaultMode:'pure'})))`);
    const then=Date.now();await waitPlaying(n);
    const ready=Date.now()-then;
    // A hidden host can stop compositing a newly attached WebView even while
    // the demo clock advances. Request a real paint before the sampling window.
    win.webContents.invalidate();
    await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
    await ev('window.liveWall.getMetrics()');await delay(4250);
    await until('mod.getPlaybackStats().every(x=>x.fps>0 && x.total>0)',12000);
    await ev('window.previousPresented=mod.getPlaybackStats().map(x=>x.total-x.dropped)');
    await until('mod.getPlaybackStats().every((x,i)=>x.total-x.dropped>window.previousPresented[i])',12000);
    check(await ev('mod.getPlaybackStats().every(x=>x.status==="playing" && x.fps>0)'),n+' players still reporting moving frames');
    const m=await ev('window.liveWall.getMetrics()');
    perf.push({n,ready,workingSetMB:Math.round(m.memory),cpuPct:+m.cpu.toFixed(2),samples:await ev('mod.getPlaybackStats().map(s=>({width:s.width,height:s.height,fps:s.fps,dropped:s.dropped}))')});
    if(n===9)await shot('10-nine');
  }
  await ev('click(".act-apply")');await waitPlaying(4);
  const count=await ev('ws.tiles.length');
  check(count===4,'restore scene from nine tiles');
  await ev("click('#master-mute');click('#win-close')");
  await new Promise(resolve=>win.isDestroyed()?resolve():win.once('closed',resolve));
  const data=JSON.parse(fs.readFileSync(path.join(dir,'livewall-data.json'),'utf8'));
  check(data.workspace.audioMode==='muted'&&data.workspace.tiles.length===4&&data.rooms.length===3,'final change flushed on immediate close');
  check(exceptions.length===0,'no page script errors');
  const summary={test:'LaplaceLive isolated Electron integration',packaged:!!target,results,perf,exceptions};
  fs.writeFileSync(path.join(out,target?'package-smoke.json':'smoke.json'),JSON.stringify(summary,null,2));
  console.log(JSON.stringify({count:results.length,results,perf:perf.map(({samples,...rest})=>rest)}));
}
app.on('before-quit',e=>e.preventDefault());
setTimeout(()=>{console.error('suite timeout');app.exit(1)},95000);
main().then(()=>app.exit(0),async e=>{
  console.error(e.stack);
  if(win&&!win.isDestroyed()){
    try {console.log(await ev("document.body.textContent.slice(-550)"));await shot('failure')}catch{}
  }
  app.exit(1);
});

