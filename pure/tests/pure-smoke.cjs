'use strict';
// Run Electron tests/pure-smoke.cjs [--package-dir=../dist/<bundle>].
// Disposable profile and local demo media only. No account or outside requests.
const {app, BrowserWindow, session, shell} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laplacelive-pure-'));
for (const key of ['userData','sessionData']) app.setPath(key,dir);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('disable-background-networking');
const target = process.argv.find(arg => arg.startsWith('--package-dir='));
const src = target ? path.resolve(target.slice(14),'resources/app') : path.resolve(__dirname,'..');
const out = require('./report-dir.cjs');
const standardScale=process.argv.includes('--standard-scale');
if(standardScale)app.commandLine.appendSwitch('force-device-scale-factor','1');
const prefix = standardScale?'scale100-':'pure-';
fs.mkdirSync(out, {recursive:true});
const checks = [], shots = [], metrics = {}, faults = [], issues = [];
let external = 0, visible = false, win;
const report = {version:require(path.join(src,'package.json')).version,
  packaged:!!target,isolated:true,offline:true,syntheticFollows:true,checks,shots,metrics,faults,issues};
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
const check = (condition,label) => {assert.ok(condition,label);checks.push(label);};
const test = (condition,label) => (condition?checks:issues).push(label);
const ev = source => win.webContents.executeJavaScript(source,true);
const qs = JSON.stringify;
async function until(label,predicate,max=12000) {
  for (const end=Date.now()+max;Date.now()<end;) {
    if (await (typeof predicate==='function'?predicate():ev(predicate))) return;
    await wait(80);
  }
  throw Error('Timed out: '+label);
}
async function shot(name,{keepToasts=false}={}) {
  const capture = () => win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
  await ev(`document.fonts.ready.then(()=>{if(!${keepToasts})q("#toast-container")?.replaceChildren()})`);
  await wait(350);
  await capture();
  win.webContents.invalidate();
  await wait(240);
  const img = await capture();
  assert.ok(!img.isEmpty(),name);
  const file = prefix+name+'.png';
  fs.writeFileSync(path.join(out,file),img.toPNG());
  shots.push(file);
}
async function pointer(selector) {
  await ev('q('+qs(selector)+')?.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"})');
  const hit = await ev('hit(q('+qs(selector)+'))');
  check(hit.ok,selector+' reachable by pointer at '+hit.view.join(' × '));
  for(const type of ['mouseMove','mouseDown','mouseUp']){
    win.webContents.sendInputEvent({type,x:hit.x,y:hit.y,button:'left',clickCount:1});
  }
  await wait(150);
  win.webContents.sendInputEvent({type:'mouseMove',x:2,y:2});
}
async function resize(w,h) {
  win.setSize(w,h);
  // Fractional Windows display scaling rounds both edges of a frameless window.
  // Check the requested size against the OS bounds, then the DOM against the actual viewport.
  await until('resize '+w,async()=>{
    const area=win.getContentBounds();
    const view=await ev('[innerWidth,innerHeight,devicePixelRatio]');
    metrics['size-'+w+'x'+h]={bounds:[area.width,area.height],view};
    return Math.abs(area.width-w)<=3 && Math.abs(area.height-h)<=3 &&
      Math.abs(view[0]-area.width)<=2 && Math.abs(view[1]-area.height)<=2;
  });
  await wait(310);
}
async function layout(page,{welcome=false,overlay=false}={}) {
  await wait(200);
  const m = await ev(`(()=>{
    const keys=['#topbar','#sidebar','.sidebar-tabs','#platform-filters','#status','#canvas',
      '.welcome','.welcome h1','.welcome-actions','.modal-backdrop:not(.hidden) .modal-card',
      '.modal-backdrop:not(.hidden) .modal-body','.pref-tabs','.tile-header'];
    const rects={}, overflow=[];
    for(const k of keys){
      for(const el of document.querySelectorAll(k)){
        if(!shown(el))continue;
        const {x,y,right,bottom,width,height}=el.getBoundingClientRect();
        rects[k]=[x,y,width,height,el.clientWidth,el.scrollWidth].map(Math.round);
        // Check the visible welcome controls and text against the canvas edges.
        const overflows=k!=='.welcome' && el.scrollWidth > el.clientWidth+2;
        if(x < -2 || y < -2 || right > innerWidth+2 || bottom > innerHeight+2 || overflows)overflow.push(k);
      }
    }
    const buttons=${overlay?'".modal-backdrop:not(.hidden) .modal-close,#btn-save-settings,.pref-tabs button,#account-follow,#account-subs,#theme-save,#theme-cancel,#theme-reset"':'"#topbar button,#quick-open-input,.sidebar-tab,.shelf button,#btn-open-auth,#status-lock,#master-mute"'} +
      (${welcome} ? ',#start-add,#try-demo,#welcome-follows' : '');
    const unreachable=[...document.querySelectorAll(buttons)].filter(el=>shown(el)&&!el.disabled&&!hit(el).ok)
      .map(el=>el.id||el.className);
    const tabs=[...document.querySelectorAll('.sidebar-tab')].filter(shown);
    const images=[...document.querySelectorAll('img')].filter(shown).filter(el=>!el.complete||el.naturalWidth===0);
    const sameRow=tabs.length===0||tabs.every(el=>Math.abs(el.offsetTop-tabs[0].offsetTop)<2);
    const view=[innerWidth,innerHeight];
    const rootFit=document.documentElement.scrollWidth<=innerWidth+1 && document.documentElement.scrollHeight<=innerHeight+1;
    return {view,rects,overflow,unreachable,sameRow,rootFit,missingImages:images.length};
  })()`);
  metrics[page]=m;
  test(m.rootFit && !m.overflow.length, page+' fits viewport and controls ('+m.overflow.join(',')+')');
  test(m.sameRow, page+' tabs stay on one line');
  test(!m.unreachable.length, page+' controls are unobstructed ('+m.unreachable.join(',')+')');
  test(!m.missingImages,page+' visible images loaded');
}

const feeds = [
  ['星轨电台','聊聊今晚的流星雨'],['夜航纪实','城市的夜景与镜头'],
  ['青山绘卷','速写入门 · 林间小径'],['云间电台','旅行时光'],
  ['风帆俱乐部','海风与航线'],['北极光观测站','追寻极光']
].map(([uname,title],i)=>({room_id:580000+i,uname,title,live_status:1,online:18561-1682*i}));

function localVideo() {
  return new Response(`<!doctype html><meta charset="utf-8"><title>星轨电台</title>
    <style>body{margin:0;background:#0d1726}video{width:100vw;height:100vh}</style>
    <video muted autoplay playsinline></video><script>
      const canvas=document.createElement('canvas');
      canvas.width=960;canvas.height=540;
      const ctx=canvas.getContext('2d');
      setInterval(()=>{
        ctx.fillStyle='#132e55';ctx.fillRect(0,0,960,540);
        ctx.fillStyle='#61c1ff';ctx.fillRect((performance.now()/5)%960,200,80,140);
      },65);
      document.querySelector('video').srcObject=canvas.captureStream(15);
    </script>`,{headers:{'Content-Type':'text/html; charset=utf-8'}});
}
const local=/^(file:|data:|about:|blob:|devtools:)/;
const deny=ss=>ss.webRequest.onBeforeRequest((req,done)=>done({cancel:!local.test(req.url)}));
app.on('session-created',deny);
app.on('browser-window-created',(_e,w)=>{w.once('show',()=>{visible=true;w.hide();});});
app.on('web-contents-created',(_e,w)=>{
  w.on('console-message',({level,message:msg,lineNumber:line,sourceId:source})=>{
    const severity=({debug:0,info:1,warning:2,error:3})[level]??level;
    if (severity>=3 && !/ERR_BLOCKED_BY_CLIENT|ERR_UNKNOWN_URL_SCHEME/.test(msg))
      faults.push({source:path.basename(source||'').split('?')[0],line});
  });
});
shell.openExternal=async()=>{external++;};
app.whenReady().then(()=>{
  deny(session.defaultSession);
  const live=session.fromPartition('persist:livewall');
  live.protocol.handle('https',req=>{
    const url=new URL(req.url);
    if(url.hostname==='api.bilibili.com'&&url.pathname.endsWith('/nav'))return Response.json({code:0,data:{isLogin:true}});
    if(url.hostname==='api.live.bilibili.com'&&url.pathname.endsWith('/xfetter/GetWebList'))return Response.json({code:0,data:{rooms:feeds}});
    if(url.hostname==='live.bilibili.com' && feeds.some(row=>url.pathname==='/'+row.room_id))return localVideo();
    return new Response('',{status:404});
  });
  live.webRequest.onBeforeRequest((req,done)=>done({cancel:!local.test(req.url)&&!req.url.startsWith('https:')}));
});
require(path.join(src,'src/main/main.js'));

const mode=id=>'#modal-theme button[data-mode='+id+']';
const preset=id=>'#modal-theme button[data-preset='+id+']';
async function openTheme(selector){
  await pointer(selector);
  await until('theme editor via '+selector,'shown(q("#modal-theme")) && shown(q("#theme-preview"))');
}
async function saveTheme(){
  await pointer('#theme-save');
  await until('theme saved','!shown(q("#modal-theme")) && !!saved()');
}
async function editWelcome(){
  check(await ev(`root.dataset.mode==='dark' && root.dataset.preset==='ocean' &&
    background().includes('/ocean.webp')`),'default dark ocean on first launch');
  const original=await ev('colors()');
  await openTheme('#theme-open');
  await shot('theme');
  await layout('theme',{overlay:true});
  for(const id of ['iris','forest','ember','ocean']){
    await pointer(preset(id));
    check(await ev(`root.dataset.preset==='${id}' && background().includes('/${id}.webp') &&
      getComputedStyle(q('#theme-preview')).backgroundImage.includes('/${id}.webp')`),
      id+' preset previews on both surfaces');
  }
  await pointer(mode('system'));
  check(await ev(`root.dataset.mode===(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light') &&
    q('#modal-theme [data-mode=system]').getAttribute('aria-pressed')==='true'`),'system mode follows media query');
  await pointer(mode('light'));
  await pointer(preset('iris'));
  await shot('theme-light');
  check(await ev('root.dataset.mode==="light"') && qs(await ev('colors()'))!==qs(original),'light preview visibly changes surfaces');
  await pointer('#theme-cancel');
  await until('cancel restores original appearance',`root.dataset.mode==='dark' && root.dataset.preset==='ocean' &&
    background().includes('/ocean.webp') && !shown(q('#modal-theme'))`);
  check(!await ev('saved()'),'cancel leaves the fresh profile untouched');
  await openTheme('#brand');
  await pointer(preset('forest'));
  await pointer(mode('light'));
  await saveTheme();
  check(await ev('saved().mode==="light" && saved().preset==="forest"'),'preset and mode saved');
  await shot('light');
  await openTheme('#theme-toggle');
  await pointer('#theme-plain');
  check(await ev(`background()==='none' && q('#theme-focus').disabled && q('#theme-shade').disabled`),
    'plain background disables image controls');
  await pointer('#theme-plain');
  // Exercise the real file input path with an in-memory, generated PNG.
  await ev(`(async()=>{
    const c=document.createElement('canvas'); c.width=320;c.height=180;
    const ctx=c.getContext('2d'),g=ctx.createLinearGradient(0,0,320,180);
    g.addColorStop(0,'#0b1f3d');g.addColorStop(1,'#218e91');
    ctx.fillStyle=g;ctx.fillRect(0,0,320,180);
    ctx.fillStyle='#ffc067';ctx.beginPath();ctx.arc(235,67,27,0,Math.PI*2);ctx.fill();
    const blob=await new Promise(done=>c.toBlob(done,'image/png'));
    const dt=new DataTransfer();
    dt.items.add(new File([blob],'sample.png',{type:'image/png'}));
    const input=q('#theme-bg-file');
    input.files=dt.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await until('local background decoded',`!q('#theme-save').disabled && background().includes('data:image/webp')`);
  await ev(`for(const [id,value] of Object.entries({name:'观星计划',subtitle:'夜航直播间',accent:'#f27755',shade:'31',focus:'right'})){
    const input=q('#theme-'+id);input.value=value;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }`);
  check(await ev(`q('#theme-preview strong').textContent==='观星计划' && q('#theme-preview span').textContent==='夜航直播间' &&
    getComputedStyle(q('#theme-preview')).backgroundImage.includes('data:image/webp') &&
    saved().name==='LaplaceLive' && !saved().wallpaper`),'custom image and text preview do not commit drafts');
  await saveTheme();
  check(await ev(`saved().name==='观星计划' && saved().subtitle==='夜航直播间' && saved().preset==='forest' &&
    saved().accent==='#f27755' && saved().shade===31 && saved().focus==='right' &&
    saved().wallpaper.startsWith('data:image/webp;base64,')`),'custom text, accent, crop, shade and bounded WebP saved');
  const loaded=new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
  win.webContents.reload();
  await loaded;
  await initPage();
  check(await ev(`root.dataset.mode==='light' && root.dataset.preset==='forest' &&
    q('.welcome h1').textContent==='观星计划' && q('#welcome-line').textContent==='夜航直播间' &&
    background().includes(saved().wallpaper) && root.style.getPropertyValue('--focus')==='right'`),
    'reload restores local wallpaper, mode, text and crop');
  await shot('custom');
  await openTheme('#theme-toggle');
  await pointer('#theme-bg-remove');
  check(await ev('background().includes("/forest.webp")'),'remove returns to the underlying preset');
  await pointer('#theme-reset');
  check(await ev('root.dataset.mode==="dark" && !!saved().wallpaper'),'reset does not commit before saving');
  await saveTheme();
  check(await ev(`saved().mode==='dark' && saved().preset==='ocean' && !saved().wallpaper &&
    q('.welcome h1').textContent==='LaplaceLive' && background().includes('/ocean.webp')`),
    'reset restores defaults and drops custom image');
}

async function editDuringPlayback(){
  await ev(`window.canvasState=()=>JSON.stringify([viewIDs(),state.workspace.tiles.map(t=>[t.id,t.url,t.volume,t.manualMuted]),
    state.workspace.layoutKind,state.workspace.activeAudioTileId,state.workspace.audioMode,
    [...document.querySelectorAll('webview')].map(v=>v.isAudioMuted())]);
    window.originalCanvas=canvasState();`);
  await openTheme('#brand');
  await pointer(preset('ember'));
  check(await ev('canvasState()===originalCanvas'),'preview preserves player instances and audio');
  for(const type of ['keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Escape'});
  await until('escape dismisses draft','!shown(q("#modal-theme")) && root.dataset.preset==="ocean"');
  await openTheme('#theme-toggle');
  await pointer(mode('light'));
  await pointer(preset('iris'));
  await saveTheme();
  await shot('light-four');
  check(await ev(`canvasState()===originalCanvas && saved().preset==='iris' && saved().mode==='light'`),
    'saving a new theme preserves all players and mixer');
  await openTheme('#brand');
  await pointer(mode('dark'));
  await pointer('#theme-reset');
  await saveTheme();
  check(await ev(`canvasState()===originalCanvas && saved().preset==='ocean' &&
    players.getPlaybackStats().filter(p=>p.status==='playing').length===4`),'reset keeps four players running');
}

async function quickClear() {
  // Save one synthetic favorite so the library check cannot pass on an empty list.
  await pointer('#follow-list .follow-star');
  await until('favorite saved',`state.rooms.length===1 && q('#follow-list .follow-star').disabled &&
    !!q('#toast-container .toast.success')`);
  const {AppStore}=require(path.join(src,'src/main/store.js'));
  const readLibrary=()=>{
    const {rooms,scenes}=new AppStore(dir).getAll();
    return {rooms,scenes};
  };
  const library=readLibrary();
  check(library.rooms.length===1 && library.scenes.length===1 && library.scenes[0].tiles.length===4,
    'isolated profile contains one favorite and a saved four-player scene');
  const rendererLibrary=()=>ev('JSON.stringify([state.rooms,state.scenes])');
  const before=await rendererLibrary();
  const checkLibrary=async label=>{
    assert.deepEqual(readLibrary(),library,label+' on disk');
    check(await rendererLibrary()===before,label+' in memory and on disk');
  };
  const sources=()=>ev('state.workspace.tiles.map(t=>[t.id,t.url])');
  const four=await sources();
  check(four.length===4 && await ev(`!q('#quick-clear').disabled && hit(q('#status #btn-clear-canvas')).ok &&
    !q('#btn-clear-canvas').disabled`),'toolbar and footer clear controls enabled on four-player canvas');
  await ev('q("#toast-container").replaceChildren()');
  await pointer('#quick-clear');
  check(await ev('!q("dialog[open], .modal-backdrop:not(.hidden)")'),'quick clear skips confirmation');
  await until('empty canvas and undo toast',`!state.workspace.tiles.length && !q('webview') &&
    shown(q('#canvas-empty')) && shown(q('#toast-container .toast button'))`);
  check(await ev(`q('#quick-clear').disabled && q('#btn-clear-canvas').disabled &&
    q('#toast-container .toast button').textContent.trim()==='撤销'`),
    'one click closes all four players, disables clear controls and offers undo');
  await shot('quick-clear',{keepToasts:true});
  check(await ev(`getComputedStyle(q('#toast-container .toast')).opacity==='1'`),'undo is clearly visible on the cleared canvas');
  await checkLibrary('quick clear preserves the scene and favorite');
  await pointer('#toast-container .toast button');
  await until('undo restores four playing videos',`document.querySelectorAll('webview').length===4 &&
    players.getPlaybackStats().filter(s=>s.status==='playing'&&s.width>0&&s.height>0).length===4`,24000);
  assert.deepEqual(await sources(),four,'undo restores the original tile IDs and sources');
  check(await ev(`!q('#quick-clear').disabled && !q('#btn-clear-canvas').disabled &&
    !shown(q('#canvas-empty'))`),'undo restores all four original players and re-enables both clear controls');
  await checkLibrary('undo preserves the scene and favorite');
  await pointer('#btn-clear-canvas');
  await until('footer confirmation',`q('#confirm-dialog').open`);
  await pointer('#confirm-dialog button[value=cancel]');
  assert.deepEqual(await sources(),four,'cancelling footer clear preserves the four players');
  await pointer('#quick-clear');
  await pointer('#follow-list .follow-watch');
  await until('a new room after clear',`state.workspace.tiles.length===1 && state.workspace.tiles[0].roomId===state.rooms[0].id`);
  await pointer('#toast-container .toast.info button');
  await until('confirm before overwriting new room',`q('#confirm-dialog').open`);
  await pointer('#confirm-dialog button[value=cancel]');
  check(await ev(`state.workspace.tiles.length===1 && state.workspace.tiles[0].roomId===state.rooms[0].id`),'cancelled undo keeps room opened after clearing');
  await checkLibrary('protected undo preserves the scene and favorite');
}

async function run() {
  await app.whenReady();
  await until('window',()=>win=BrowserWindow.getAllWindows()[0]);
  await resize(1440,860);
  await initPage();
  check(await ev(`q('#brand b').textContent==='LaplaceLive' && q('#brand em').textContent==='PURE' &&
    q('.welcome h1').textContent==='LaplaceLive' && !q('#sidebar > button, #brand img, #sidebar [data-room-id], #canvas-empty a') &&
    [...document.querySelectorAll('#canvas-empty button')].every(b=>['start-add','try-demo','welcome-follows','theme-open'].includes(b.id))`),
    'neutral brand and welcome controls without a dedicated channel entry');
  check(await ev(`q('#quick-clear').disabled && q('#btn-clear-canvas').disabled`),'clear controls disabled on empty canvas');
  await shot('welcome');
  await layout('welcome',{welcome:true});
  await editWelcome();
  await pointer('#welcome-follows');
  check(await ev('shown(q("#tab-following")) && shown(q("#canvas-empty"))'),'welcome opens following without adding rooms');
  await pointer('[data-tab=rooms]');
  await exerciseCanvas();
}

async function initPage() {
  await until('startup','document.getElementById("app")?.dataset.ready==="true"');
  await ev(`(async()=>{
    window.q=s=>document.querySelector(s);
    window.shown=el=>!!el?.offsetWidth && !!el.offsetHeight && getComputedStyle(el).visibility!=='hidden' && +getComputedStyle(el).opacity>0;
    window.hit=el=>{
      const r=el?.getBoundingClientRect();
      const x=Math.round((r?.left||0)+(r?.width||0)/2),y=Math.round((r?.top||0)+(r?.height||0)/2);
      return {x,y,ok:shown(el)&&el.contains(document.elementFromPoint(x,y)),view:[innerWidth,innerHeight]};
    };
    window.state=(await import('./js/state.js')).state;
    window.players=await import('./js/tileManager.js');
    window.viewIDs=()=>[...document.querySelectorAll('webview')].map(w=>w.getWebContentsId()).join('.');
    window.root=document.documentElement;
    window.saved=()=>JSON.parse(localStorage.getItem('laplacelive-pure.theme.v1'));
    window.background=()=>getComputedStyle(q('#canvas-empty')).backgroundImage;
    window.colors=()=>Object.fromEntries(['body','#app','#sidebar','#topbar','#canvas'].map(k=>{
      const s=getComputedStyle(q(k));
      return [k,{text:s.color,background:s.backgroundColor,border:s.borderBottomColor}];
    }));
  })()`);
  check(await ev('state.workspace.tiles.length===0 && state.rooms.length===0'),'isolated profile starts with empty workspace');
  await until('offline account feed','q("#follow-count")?.textContent==="6"');
}

async function exerciseCanvas() {
  for(const [w,h] of [[1650,635],[820,810],[1280,720],[1090,660],[960,600]]){
    await resize(w,h);
    await layout('welcome-'+w,{welcome:true});
  }
  await resize(820,520);
  await shot('compact-welcome');
  await layout('compact-welcome',{welcome:true});
  await openTheme('#brand');
  await shot('compact-theme');
  await layout('compact-theme',{overlay:true});
  await pointer('#theme-cancel');
  await resize(1440,860);
  await pointer('#start-add');
  await until('add room','shown(q("#modal-room"))');
  await pointer('#modal-room .modal-close');
  await pointer('#try-demo');
  await until('four players','players.getPlaybackStats().filter(s=>s.status==="playing"&&s.width>0&&s.height>0).length===4',24000);
  await until('playback footer','q("#stat-label").textContent.includes("4 / 4")');
  await ev('window.startIDs=viewIDs()');
  await shot('four');
  await layout('four');
  await editDuringPlayback();
  await pointer('#follow-tab');
  await until('following cards','document.querySelectorAll(".follow-card").length===6 && shown(q("#tab-following"))');
  await shot('following');
  await pointer('#launch-mix');
  await until('mixer','shown(q("#fly-mix"))');
  await shot('mixer');
  check(await ev('q("#fly-mix").scrollWidth<=q("#fly-mix").clientWidth+2 && hit(q("#mix-master")).ok'),'mixer fits and master volume is accessible');
  await pointer('#launch-mix');
  await pointer('#btn-open-auth');
  await until('account panel','shown(q("#modal-auth"))');
  await shot('account');
  await layout('account',{overlay:true});
  await pointer('#modal-auth .modal-close');
  await pointer('#btn-open-settings');
  await until('settings','shown(q("#modal-settings"))');
  await shot('settings');
  await layout('settings',{overlay:true});
  await pointer('.pref-tabs button:nth-child(2)');
  check(await ev('q(".pref-tabs button:nth-child(2)").classList.contains("active")'),'settings tab navigation works');
  await pointer('#modal-settings .modal-close');
  await pointer('[data-tab=scenes]');
  await ev('q("#scene-name-input").value="夜航联播"');
  await pointer('#btn-save-scene');
  await until('scene cards','shown(q(".act-apply"))');
  await shot('scene');
  await pointer('#follow-tab');
  await resize(820,520);
  await shot('compact-four');
  await layout('compact-four');
  await pointer('#btn-open-settings');
  await shot('compact-settings');
  await layout('compact-settings',{overlay:true});
  await pointer('#modal-settings .modal-close');
  await pointer('#toggle-chat');
  await wait(340);
  test(await ev('shown(q("#chat-panel")) && q("#canvas").getBoundingClientRect().right<=q("#chat-panel").getBoundingClientRect().left+2'),'narrow chat avoids the canvas');
  await pointer('#toggle-chat');
  check(await ev('viewIDs()===startIDs && players.getPlaybackStats().every(x=>x.status==="playing")'),'theme, settings and resizing preserve all players');
  await resize(1440,860);
  await quickClear();
  test(!external,'no browser launched');
  test(!faults.length,'no page errors');
  test(!visible,'all windows remained hidden');
}
function finish(error) {
  report.ok=!error&&!issues.length;
  if(error)report.error=error.message.slice(0,180);
  fs.writeFileSync(path.join(out,prefix+'smoke.json'),qs(report,null,2));
  console.log(qs({ok:report.ok,checks:checks.length,shots,issues,faults,error:report.error}));
  app.exit(report.ok?0:1);
}
setTimeout(()=>finish(Error('timeout')),135000);
run().then(()=>finish(),async error=>{
  if(win&&!win.isDestroyed())await shot('failure').catch(()=>{});
  finish(error);
});


