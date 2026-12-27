'use strict';
// node_modules/.bin/electron tests/florist-smoke.cjs [--package-dir=../dist/<bundle>]
// --baseline exercises the shared controls before the theme is installed.
const {app, BrowserWindow, session, shell} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-florist-'));
for (const key of ['userData','sessionData']) app.setPath(key,dir);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('disable-background-networking');
const baseline = process.argv.includes('--baseline');
const target = process.argv.find(arg => arg.startsWith('--package-dir='));
const src = target ? path.resolve(target.slice(14),'resources/app') : path.resolve(__dirname,'..');
const out = path.resolve(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
const standardScale=process.argv.includes('--standard-scale');
if(standardScale)app.commandLine.appendSwitch('force-device-scale-factor','1');
const prefix = baseline ? 'baseline-' : standardScale?'scale100-':'florist-';
fs.mkdirSync(out, {recursive:true});
const checks = [], shots = [], metrics = {}, faults = [], issues = [];
let external = 0, visible = false, win;
const report = {version:require(path.join(src,'package.json')).version,
  baseline,packaged:!!target,isolated:true,offline:true,syntheticFollows:true,checks,shots,metrics,faults,issues};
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
  const hit = await ev('hit(q('+qs(selector)+'))');
  check(hit.ok,selector+' reachable by pointer at '+hit.view.join(' × '));
  for(const type of ['mouseMove','mouseDown','mouseUp']){
    win.webContents.sendInputEvent({type,x:hit.x,y:hit.y,button:'left',clickCount:1});
  }
  await wait(120);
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
        // Welcome art can intentionally project past its layout box. Check
        // the canvas clipping boundary plus each actual text/action group.
        const overflows=k!=='.welcome' && el.scrollWidth > el.clientWidth+2;
        if(x < -2 || y < -2 || right > innerWidth+2 || bottom > innerHeight+2 || overflows)overflow.push(k);
      }
    }
    const buttons=${overlay?'".modal-backdrop:not(.hidden) .modal-close,#btn-save-settings,.pref-tabs button,#account-follow,#account-subs,.flower-shifts button,#postcard-visit"':'"#topbar button,#quick-open-input,.sidebar-tab,.shelf button,#btn-open-auth,#status-lock,#master-mute"'} +
      (${welcome} ? ',#start-add,#try-demo,#florist-visit' : '');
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
  ['风铃花房','花店的午后，听风与花'],['弦月小筑','春日手帐 · 写给三月的信'],
  ['青山绘卷','窗台上的花束与猫'],['云间电台','今日主题 · 旅行时光'],
  ['茶室物语','晴天的第一杯茉莉茶'],['北极光观测站','等一场星光']
].map(([uname,title],i)=>({room_id:580000+i,uname,title,live_status:1,online:18561-1682*i}));
const local=/^(file:|data:|about:|blob:|devtools:)/;
const deny=ss=>ss.webRequest.onBeforeRequest((req,done)=>done({cancel:!local.test(req.url)}));
app.on('session-created',deny);
app.on('browser-window-created',(_e,w)=>{w.once('show',()=>{visible=true;});});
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
    if(url.hostname==='api.live.bilibili.com'&&url.pathname.endsWith('/get_info'))return Response.json({code:0,data:{room_id:25034104,live_status:1,title:'主题直播间测试'}});
    if(url.hostname==='live.bilibili.com'&&url.pathname==='/25034104')return new Response('<html><body>Offline</body></html>',{headers:{'Content-Type':'text/html'}});
    return new Response('',{status:404});
  });
  live.webRequest.onBeforeRequest((req,done)=>done({cancel:!local.test(req.url)&&!req.url.startsWith('https:')}));
});
require(path.join(src,'src/main/main.js'));

async function savedTheme(shift) {
  const {AppStore}=require(path.join(src,'src/main/store.js'));
  await until('theme saved '+shift, `state.settings.floristTheme===${qs(shift)} &&
    document.documentElement.dataset.bloom===${qs(shift)}`);
  const persisted=new AppStore(dir).getAll();
  check(persisted.settings.floristTheme===shift,'fresh store reads '+shift+' from the isolated profile');
}

// A pointer click can leave the toggle in :hover or :focus. Compare actual
// noninteractive surfaces, after settling, instead of the button's highlight.
async function samplePalette() {
  win.webContents.sendInputEvent({type:'mouseMove',x:2,y:2});
  await wait(300);
  return ev('colors()');
}

async function comparePalette() {
  const day=await samplePalette();
  await pointer('#theme-toggle');
  await shot('alternate');
  const night=await samplePalette();
  await pointer('#theme-toggle');
  let restored=await samplePalette();
  for(let retry=0;retry<3 && qs(day)!==qs(restored);retry++) restored=await samplePalette();
  const changed=qs(night)!==qs(day);
  const reset=qs(restored)===qs(day);
  test(changed,'theme toggle visibly changes the palette');
  test(reset,'second toggle returns to the original palette');
  if(!changed||!reset){
    const mismatched=Object.keys(day).filter(k=>qs(day[k])!==qs(restored[k]));
    report.paletteFailure={day,night,restored,mismatched};
    console.error('Palette comparison failed',qs(report.paletteFailure));
  }
}

async function postcard() {
  await ev(`window.canvasState=()=>{
    const w=state.workspace;
    return JSON.stringify([viewIDs(),w.mainTileId,w.layoutKind,w.activeAudioTileId,w.audioMode,w.audioLocked,
      w.masterVolume,w.secondaryVolume,w.tiles.map(t=>[t.id,t.roomId,t.url,t.x,t.y,t.w,t.h,t.volume,t.manualMuted,t.mode]),
      [...document.querySelectorAll('webview')].map(v=>v.isAudioMuted())]);
  };window.beforeCard=canvasState();`);
  await pointer('#brand');
  await until('postcard on playing canvas','shown(q("#modal-florist .postcard"))');
  check(await ev(`q('#postcard-title').textContent==='明前奶绿' &&
    q('[data-shift="day"]').getAttribute('aria-pressed')==='true'`),'postcard starts with the day clerk');
  await shot('postcard');
  await layout('postcard',{overlay:true});
  await pointer('[data-shift="sun"]');
  await until('day artwork stored',`state.settings.floristDay==='sun' &&
    getComputedStyle(q('.postcard')).backgroundImage.includes('/sun.png')`);
  check(await ev('canvasState()===beforeCard'),'sunny postcard keeps original players and mixer');
  await shot('sun-postcard');
  await pointer('[data-shift="night"]');
  await savedTheme('night');
  check(await ev(`q('#postcard-title').textContent==='明前奶黑' &&
    q('[data-shift="night"]').getAttribute('aria-pressed')==='true' &&
    q('[data-shift="day"]').getAttribute('aria-pressed')==='false' &&
    q('#theme-toggle').getAttribute('aria-label').includes('日间')`),'postcard and toolbar agree on the night shift');
  await shot('alternate-postcard');
  await layout('alternate-postcard',{overlay:true});
  await pointer('#modal-florist .modal-close');
  await until('postcard closed','!shown(q("#modal-florist"))');
  check(await ev(`canvasState()===beforeCard && viewIDs()===startIDs && !state.rooms.length &&
    players.getPlaybackStats().length===4 && players.getPlaybackStats().every(s=>s.status==='playing')`),
    'opening, switching and closing the postcard preserves the four players, selection, layout, volume and library');
  await pointer('#brand');
  await until('postcard reopens at night',`shown(q('#modal-florist .postcard')) &&
    q('#postcard-title').textContent==='明前奶黑'`);
  await pointer('[data-shift="day"]');
  await savedTheme('day');
  await pointer('#modal-florist .modal-close');
  check(await ev('canvasState()===beforeCard && !shown(q("#modal-florist"))'),'day restoration preserves the existing canvas');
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
  await pointer('#florist-visit');
  await until('a new room after clear',`state.workspace.tiles.length===1 && state.workspace.tiles[0].roomKey==='25034104'`);
  await pointer('#toast-container .toast.info button');
  await until('confirm before overwriting new room',`q('#confirm-dialog').open`);
  await pointer('#confirm-dialog button[value=cancel]');
  check(await ev(`state.workspace.tiles.length===1 && state.workspace.tiles[0].roomKey==='25034104'`),'cancelled undo keeps room opened after clearing');
  await checkLibrary('protected undo preserves the scene and favorite');
}

async function run() {
  await app.whenReady();
  await until('window',()=>win=BrowserWindow.getAllWindows()[0]);
  await resize(1440,860);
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
    window.colors=()=>Object.fromEntries(['body','#app','#sidebar','#topbar','#canvas'].map(k=>{
      const s=getComputedStyle(q(k));
      return [k,{text:s.color,background:s.backgroundColor,border:s.borderBottomColor}];
    }));
  })()`);
  check(await ev('state.workspace.tiles.length===0 && state.rooms.length===0'),'isolated profile starts with empty workspace');
  await until('offline account feed','q("#follow-count")?.textContent==="6"');
  if(!baseline) {
    test(await ev('shown(q(".florist-brand"))'),'themed brand visible');
    check(await ev(`!q('#brand img') && shown(q('#brand .wordmark')) &&
      q('#brand .wordmark').textContent.trim()==='LaplaceLive' &&
      getComputedStyle(q('#brand .wordmark')).maskImage.includes('wordmark.svg')`),
      'toolbar brand shows the LaplaceLive wordmark without an image');
    check(await ev(`shown(q('#florist-visit .clerk')) &&
      getComputedStyle(q('#florist-visit .clerk')).backgroundImage.includes('/icon.png')`),
      'room shortcut keeps the daytime clerk artwork');
    check(await ev(`shown(q('#topbar #quick-clear')) && q('#quick-clear').disabled &&
      shown(q('#status #btn-clear-canvas')) && q('#btn-clear-canvas').disabled`),
      'empty canvas disables quick clear and keeps the footer clear control');
    test(await ev('hit(q("#florist-visit")).ok'),'room shortcut visible');
    test(await ev('hit(q("#theme-toggle")).ok'),'theme control visible');
  }
  await shot('welcome');
  await layout('welcome',{welcome:true});
  if(!baseline && await ev('hit(q("#theme-toggle")).ok')){
    await comparePalette();
    check(await ev(`document.title.includes('LaplaceLive') &&
      q('#brand .wordmark').textContent==='LaplaceLive' &&
      getComputedStyle(q('h1.wordmark')).maskImage.includes('wordmark.svg')`),'artwork and Latin wordmark installed');
    check(await ev(`Promise.all(['icon.png','day.png','sun.png','night.png','night-clerk.png','wordmark.svg']
      .map(async file=>{const img=new Image();img.src='./florist/'+file;await img.decode();return img.naturalWidth>0})).then(a=>a.every(Boolean))`),'all local illustrations and icons decode');
    await pointer('#brand');
    await pointer('[data-shift="sun"]');
    await until('sun illustration preference',`state.settings.floristDay==='sun'`);
    const {AppStore}=require(path.join(src,'src/main/store.js'));
    check(new AppStore(dir).getAll().settings.floristDay==='sun','sunny illustration persists in a fresh store');
    await pointer('#modal-florist .modal-close');
    await pointer('#theme-toggle');
    await savedTheme('night');
    await pointer('#theme-toggle');
    await savedTheme('day');
    check(await ev(`getComputedStyle(q('#canvas-empty')).backgroundImage.includes('/sun.png')`),'toolbar returns to the selected daytime illustration');
    await shot('sun');
    await pointer('#brand');
    await pointer('[data-shift="day"]');
    await until('cafe restored',`state.settings.floristDay==='day'`);
    await pointer('#modal-florist .modal-close');
    await pointer('#welcome-follows');
    check(await ev('shown(q("#tab-following")) && shown(q("#canvas-empty"))'),'welcome opens following without changing the canvas');
    await pointer('[data-tab=rooms]');
    for(const [w,h] of [[1650,635],[820,810]]){
      await resize(w,h);
      await layout('welcome-'+w+'x'+h,{welcome:true});
      await shot('welcome-'+w+'x'+h);
    }
  }
  for(const [w,h] of [[1280,720],[1090,660],[960,600]]){
    await resize(w,h);
    await layout('welcome-'+w,{welcome:true});
  }
  await resize(820,520);
  await shot('compact-welcome');
  await layout('compact-welcome',{welcome:true});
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
  if(!baseline) await postcard();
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
  await ev('q("#scene-name-input").value="午后茶会"');
  await pointer('#btn-save-scene');
  await until('scene cards','shown(q(".act-apply"))');
  await shot('scene');
  await pointer('#follow-tab');
  if(!baseline && await ev('hit(q("#theme-toggle")).ok')){
    await pointer('#theme-toggle');
    await shot('alternate-four');
    await pointer('#theme-toggle');
  }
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
  if(!baseline) await quickClear();
  await ev('players.clearAllTiles(); q("[data-tab=rooms]").click()');
  await wait(300);
  if(!baseline){
    const favorites=await ev('state.rooms.map(r=>r.id)');
    await pointer('#florist-visit');
    await until('official room address','state.workspace.tiles.some(t=>t.platform==="bilibili"&&t.url==="https://live.bilibili.com/25034104")');
    check(!external,'shortcut opened the correct in-app room without launching a browser');
    const original=await ev('state.workspace.tiles[0].id');
    await pointer('#brand');
    await until('postcard locates existing room','shown(q("#modal-florist")) && q("#postcard-visit").textContent.includes("定位")');
    await pointer('#postcard-visit');
    await until('postcard returns to canvas','!shown(q("#modal-florist"))');
    assert.deepEqual(await ev('state.rooms.map(r=>r.id)'),favorites,'official room shortcut leaves favorites unchanged');
    check(await ev(`state.workspace.tiles.length===1 && state.workspace.tiles[0].id===${qs(original)}`),
      'postcard reuses the existing channel without duplicating or favoriting it');
  }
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
setTimeout(()=>finish(Error('timeout')),85000);
run().then(()=>finish(),async error=>{
  if(win&&!win.isDestroyed())await shot('failure').catch(()=>{});
  finish(error);
});
