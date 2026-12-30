const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRenderer } = require('./helpers.cjs');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

class Element {
  constructor() {
    Object.assign(this, {dataset:{}, style:{}, attrs:{}, handlers:{}, parts:{}, sent:[]});
    const classes = new Set();
    this.classList = {
      toggle: (key, on) => on ? classes.add(key) : classes.delete(key),
      contains: key => classes.has(key)
    };
  }
  querySelector(selector) { return this.parts[selector] ??= new Element(); }
  querySelectorAll() { return []; }
  addEventListener(event, fn) { this.handlers[event] = fn; }
  emit(event, flags = {}) { this.handlers[event]?.(flags); }
  setAttribute(key, val) { this.attrs[key] = val; }
  appendChild(node) { node.parent = this; }
  remove() { this.removed = true; }
  send(channel, ...data) { this.sent.push([channel, ...data]); }
  setAudioMuted(muted) { this.muted = muted; this.muteCalls = (this.muteCalls || 0) + 1; }
  getWebContentsId() { return this.id; }
  playback(status) { this.emit('ipc-message', { channel:'tile-playback', args:[{status}] }); }
}

const room = i => ({
  id:'room-' + i, roomKey:String(i), platform:'bilibili', url:'https://live.bilibili.com/' + i, alias:'Room ' + i
});
async function harness(overrides = {}) {
  const guests = [], events = [], saves = [], layer = new Element();
  const { entry, modules } = await loadRenderer('tileManager.js', {
    ...overrides,
    window:{
      dispatchEvent(e) { events.push(e); },
      liveWall:{ async replaceSection(section) { saves.push(section); } }
    },
    location:{href:'file:///app/renderer/index.html'},
    requestAnimationFrame: fn => fn(),
    ResizeObserver: class { observe() {} },
    document:{
      createElement(tag) {
        const node = new Element();
        if (tag === 'webview') { guests.push(node); node.id = guests.length; }
        return node;
      },
      getElementById(){ return null; }
    }
  });
  modules['layoutEngine.js'].initLayoutEngine({
    canvas: { getBoundingClientRect: () => ({ width: 1280, height: 720 }) },
    onUpdate: entry.refreshAllTileRects
  });
  entry.initTileManager({ tilesLayer:layer, emptyState:new Element() });
  const { state } = modules['state.js'];
  return { api:entry, audio:modules['audioEngine.js'], state, ws:state.workspace, guests, events, saves, layer };
}

test('restoring browser focus keeps an unlocked solo mix until an actual guest click',async()=>{
  const {api,ws,guests}=await harness();
  api.openRoomsBatch([room(1),{...room(2),platform:'youtube',url:'https://www.youtube.com/@NASA/live'}]);
  await Promise.resolve();
  const [bili,yt]=ws.tiles;
  ws.audioMode='solo';
  ws.activeAudioTileId=bili.id;
  ws.audioLocked=false;
  yt.manualMuted=true;
  for(const guest of guests){guest.emit('dom-ready');guest.playback('playing')}
  const lastZ=yt.z;
  guests[1].emit('focus');
  assert.equal(ws.activeAudioTileId,bili.id);
  assert.equal(yt.manualMuted,true);
  assert.equal(yt.z,lastZ);
  guests[1].emit('ipc-message',{channel:'tile-interact',args:[]});
  assert.equal(ws.activeAudioTileId,yt.id);
  assert.equal(yt.manualMuted,false);
  assert.equal(guests[0].muted,true);
  assert.equal(guests[1].muted,false);
});

test('queue waits for a first frame and retries only the failed player', async () => {
  const { api, state, ws, guests } = await harness();
  state.settings.performanceMode = 'many';
  assert.equal(api.openRoomsBatch([room(1), room(2), room(3), room(2)]), 3);
  assert.equal(ws.layoutKind, 'grid');
  await Promise.resolve();
  assert.equal(guests.length, 2);
  assert.ok(guests.every(g => 'muted' in g.attrs));
  guests[0].emit('dom-ready');
  guests[0].emit('did-fail-load', {errorCode:-105,isMainFrame:false});
  assert.equal(api.getPlaybackStats()[0].status, 'first-frame');
  await Promise.resolve();
  assert.equal(guests.length, 2);
  guests[0].playback('playing');
  await Promise.resolve();
  assert.equal(guests.length, 3);
  guests[0].playback('paused');
  guests[1].emit('did-fail-load', {errorCode:-106,isMainFrame:true});
  assert.equal(api.getPlaybackStats()[1].status, 'failed');
  assert.equal(api.retryFailedTiles(), 1);
  await Promise.resolve();
  assert.equal(guests.length, 4);
  assert.equal(guests[1].removed, true);
  assert.ok(!guests[0].removed && !guests[2].removed);
  guests[1].playback('playing');
  assert.equal(api.getPlaybackStats()[1].status, 'loading');
  assert.equal(api.getPlaybackStats()[0].status, 'paused');
});

test('scene reuse remaps IDs even when another source claims the old ID', async () => {
  const { api, ws, guests } = await harness();
  api.openRoomsBatch([room(1), room(2)]);
  await Promise.resolve();
  guests.forEach(g => { g.emit('dom-ready'); g.playback('playing'); });
  const [a,b] = ws.tiles;
  api.restoreTilesFromList([
    { ...room(3), roomId:'room-3', id:a.id },
    { ...a, id:'new-a', volume:.4, mode:'pure', locked:true }
  ], {
    audioMode:'mix', previousAudioMode:'mix', activeAudioTileId:'new-a', audioLocked:true,
    masterVolume:.5, secondaryVolume:.1, mainTileId:a.id, layoutKind:'side', gap:8
  });
  await Promise.resolve();
  assert.equal(guests.length, 3);
  assert.ok(!guests[0].removed && guests[1].removed);
  assert.equal(guests[2].src, room(3).url);
  assert.equal(ws.tiles[1].id, a.id);
  assert.equal(ws.tiles[0].id, ws.mainTileId);
  assert.notEqual(ws.mainTileId, a.id);
  assert.equal(ws.activeAudioTileId, a.id);
  assert.equal(ws.tiles[1].locked, true);
  assert.equal(ws.audioLocked, true);
  assert.equal(ws.gap,8);
  assert.ok(guests[0].sent.some(([ch,v]) => ch === 'lw:set-volume' && v === .2));
  assert.ok(guests[0].sent.some(([ch,v]) => ch === 'lw:set-mode' && v === 'pure'));
  assert.equal(api.getPlaybackStats()[1].status, 'playing');
  api.openRoomOnCanvas(room(4));
  assert.equal(ws.activeAudioTileId, a.id);
  assert.ok(!ws.tiles.some(t => t.id === b.id));
});

test('waiting rooms wake on live reports, aliases do not reload, changes of URL do', async () => {
  const { api, state, ws, guests, saves } = await harness();
  const r = {...room(1),waitForLive:true,lastVolume:.25};
  state.rooms = [r];
  state.runtime.liveStatuses[r.id] = {state:'offline'};
  const tile = api.openRoomOnCanvas(r);
  assert.equal(tile.volume,.25);
  api.handleRoomStatus(r, {state:'unknown'});
  await Promise.resolve();
  assert.equal(guests.length,0);
  assert.equal(api.getPlaybackStats()[0].status,'waiting');
  state.runtime.liveStatuses[r.id] = {state:'live'};
  api.handleRoomStatus(r,{state:'live'});
  await Promise.resolve();
  assert.equal(guests.length,1);
  r.alias = 'Renamed';
  api.refreshRoomSource(r);
  await Promise.resolve();
  assert.equal(guests.length,1);
  assert.equal(ws.tiles[0].title,'Renamed');
  r.url = room(2).url;
  r.roomKey = room(2).roomKey;
  api.refreshRoomSource(r);
  await Promise.resolve();
  assert.equal(guests.length,2);
  assert.equal(guests[1].src, r.url);
  assert.equal(guests[0].removed,true);
  tile.volume = .7;
  api.closeTile(tile.id);
  assert.equal(r.lastVolume,.7);
  assert.ok(saves.includes('rooms'));
  assert.equal(ws.activeAudioTileId,null);
  assert.equal(ws.mainTileId,null);
});

test('cancelled queues never start, demo stays local, and chat requires opt-in', async () => {
  const { api,state,guests,events,ws } = await harness();
  api.openRoomsBatch([room(1),room(2),room(3)]);
  api.clearAllTiles();
  await Promise.resolve();
  assert.equal(guests.length,0);
  api.openRoomOnCanvas({platform:'demo',demo:true,roomKey:'1',url:'demo:1'});
  await Promise.resolve();
  const g = guests[0];
  assert.equal(g.src,'file:///app/renderer/demo/index.html?scene=1');
  g.emit('dom-ready');
  const chat = () => g.emit('ipc-message', {channel:'tile-chat',args:[[{text:'Hello',isSuperChat:true}]]});
  chat();
  assert.equal(events.filter(e=>e.type==='lw:chat').length,0);
  state.runtime.chatOpen = true;
  api.broadcastDanmakuPrefs();
  chat();
  const detail = events.find(e=>e.type==='lw:chat').detail;
  assert.equal(detail.text,'Hello');
  assert.equal(detail.id,ws.tiles[0].id);
  g.emit('ipc-message',{channel:'tile-stats',args:[{width:576,height:1024,total:90,dropped:1,fps:24}]});
  assert.equal(ws.tiles[0].aspectRatio, 576/1024);
  assert.equal(api.getPlaybackStats()[0].dropped,1);
});

test('preload leaves original pages alone and reports the first presented frame', () => {
  const handlers = {}, reports = [], lookups = [], listeners = {};
  let frame;
  const video = Object.assign(new Element(), {
    currentTime:0, readyState:2, paused:false, muted:true, volume:.36, videoWidth:1920, videoHeight:1080,
    requestVideoFrameCallback(fn) { frame = fn; return 1; }
  });
  const doc = {
    body:{}, title:'room', addEventListener(name,fn){listeners[name]=fn;},
    getElementById(){ return null; },
    querySelector(selector) {
      lookups.push(selector);
      if (selector.includes('video')) return video;
      return null;
    }
  };
  const ctx = vm.createContext({
    location:{hostname:'www.youtube.com'}, window:{addEventListener(){}}, document:doc,
    performance, AbortController, setTimeout(){}, clearTimeout(){},
    require: () => ({ipcRenderer: {
      on(name,callback){ handlers[name] = callback; },
      send(name,data){ reports.push([name,data]); },
      sendToHost(name,data){ reports.push([name,data]); }
    }})
  });
  const source = fs.readFileSync(path.join(__dirname,'../src/preload/webviewPreload.js'),'utf8');
  vm.runInContext(source,ctx);
  handlers['lw:config'](null,{mode:'original',hostAudioMuted:false,volume:1});
  assert.ok(!lookups.some(x => /dialog|button|chatframe/i.test(x)));
  assert.equal(video.muted,true);
  assert.equal(video.volume,.36);
  const statuses = () => reports.filter(([name]) => name === 'tile-playback').map(([,data])=>data.status);
  assert.deepEqual(statuses(),['first-frame']);
  frame();
  const playback = reports.find(([name,data]) => name==='tile-playback' && data.status==='playing')[1];
  assert.equal(playback.width,1920);
  assert.equal(playback.height,1080);
  handlers['lw:danmaku-prefs'](null,{opacity:0});
  assert.equal(vm.runInContext('prefs.opacity',ctx),0);
  listeners.focusin({target:{isContentEditable:true}});
  listeners.focusout();
  assert.deepEqual(reports.filter(([name])=>name==='lw:editing').map(([,v])=>v),[true,false]);
  video.emit('waiting');
  video.emit('playing');
  video.emit('pause');
  assert.deepEqual(statuses(),['first-frame','playing','buffering','playing','paused']);
  assert.ok(!source.includes('.click()'));
});

async function retryFixture(roomOptions = {}) {
  const callbacks = new Map();
  let index = 0;
  const env = await harness({
    setTimeout(fn,delay){callbacks.set(++index,{fn,delay});return index;},
    clearTimeout(id){callbacks.delete(id);}
  });
  const r = {...room(1),...roomOptions};
  env.state.rooms.push(r);
  const tile = env.api.openRoomOnCanvas(r);
  await Promise.resolve();
  const pending = () => [...callbacks.values()].filter(t=>t.delay!==220).map(t=>t.delay);
  async function fire(delay) {
    const entry = [...callbacks].find(([,t])=>t.delay===delay);
    assert.ok(entry,'No timer for '+delay+' ms, found '+pending());
    callbacks.delete(entry[0]);
    entry[1].fn();
    await Promise.resolve();
  }
  const fail = (code=-106) => env.guests.at(-1).emit('did-fail-load',{isMainFrame:true,errorCode:code});
  return {...env, tile, room:r, pending, fire, fail};
}

test('transient failures retry after 3, 10, and 30 seconds, then stop',async()=>{
  const {api,guests,fail,fire,pending} = await retryFixture();
  await fire(26000);
  await fire(3000);
  guests.at(-1).playback('playing');
  guests.at(-1).playback('buffering');
  await fire(15000);
  await fire(10000);
  guests.at(-1).emit('render-process-gone',{details:{reason:'crashed'}});
  await fire(30000);
  fail();
  assert.equal(guests.length,4);
  assert.deepEqual(pending(),[]);
  assert.equal(api.getPlaybackStats()[0].status,'failed');
  assert.equal(api.retryFailedTiles(),1);
  await Promise.resolve();
  fail();
  guests.at(-1).emit('dom-ready');
  assert.deepEqual(pending(),[3000]);
  await fire(3000);
  guests.at(-1).playback('playing');
  await fire(60000);
  fail();
  assert.deepEqual(pending(),[3000]);
});

test('pause, prompts, manual retry, close, preferences and source changes cancel automatic recovery',async()=>{
  const cases = [
    f=>f.guests[0].playback('paused'),
    f=>f.guests[0].playback('ended'),
    f=>f.guests[0].emit('ipc-message',{channel:'tile-protected',args:[true]}),
    f=>f.api.handleRoomStatus(f.room,{state:'offline'}),
    f=>f.api.closeTile(f.tile.id),
    f=>{f.state.settings.autoRetry=false;f.api.broadcastDanmakuPrefs();},
    f=>f.api.retryFailedTiles(),
    f=>f.api.refreshRoomSource({...room(2),id:f.room.id}),
    f=>f.api.restoreTilesFromList([{...f.tile,mode:'original'}]),
    f=>f.api.mountTile(f.tile).el.querySelector('.tile-cancel-retry').emit('click')
  ];
  for(const cancel of cases){
    const f = await retryFixture();
    f.fail();
    assert.deepEqual(f.pending(),[3000]);
    cancel(f);
    await Promise.resolve();
    assert.ok(!f.pending().includes(3000),String(cancel));
  }
});

test('missing video, platform errors and original mode do not trigger automatic retries',async()=>{
  for(const original of [true,false]){
    const f = await retryFixture({defaultMode:original?'original':'pure'});
    f.guests[0].emit('dom-ready');
    await f.fire(20000);
    assert.deepEqual(f.pending(),[]);
    f.fail(original?-106:-202);
    assert.deepEqual(f.pending(),[]);
  }
});

test('account completion only reloads eligible players from the authenticated platform',async()=>{
  const {api,state,guests,ws}=await harness();
  state.settings.performanceMode='custom';
  state.settings.loadConcurrency=8;
  api.openRoomsBatch([room(1),room(2),room(3),{...room(4),defaultMode:'original'},
    {...room(5),platform:'youtube',url:'https://www.youtube.com/watch?v=example0123'},room(6)]);
  await Promise.resolve();
  assert.equal(guests.length,6);
  for(const guest of guests)guest.playback('playing');
  guests[1].playback('paused');
  guests[2].emit('ipc-message',{channel:'tile-protected',args:[true]});
  guests[5].playback('ended');
  const ids=ws.tiles.map(t=>t.id);
  assert.equal(api.applyAccountToTiles('bilibili'),1);
  await Promise.resolve();
  assert.equal(guests.length,7);
  assert.ok(guests[0].removed);
  assert.ok(guests.slice(1).every(g=>!g.removed));
  assert.deepEqual(ws.tiles.map(t=>t.id),ids);
  guests.at(-1).playback('playing');
});

const youtubeRoom = {
  platform:'youtube',roomKey:'video:Abc123Def45',
  url:'https://www.youtube.com/watch?v=Abc123Def45',defaultMode:'pure'
};
test('YouTube first-frame timeout retries only unprotected videos and respects auto-retry settings', async()=>{
  for (const kind of ['automatic','protected','disabled','original','upcoming','replay']) {
    const f=await retryFixture({...youtubeRoom,defaultMode:kind==='original'?'original':'pure'});
    if(kind==='disabled') f.state.settings.autoRetry=false;
    f.guests[0].emit('dom-ready');
    if(kind==='protected') f.guests[0].emit('ipc-message',{channel:'tile-protected',args:[true]});
    if(kind==='upcoming'||kind==='replay') f.state.runtime.liveStatuses[f.tile.roomId]={state:'offline',broadcastState:kind};
    await f.fire(20000);
    const retry=kind==='automatic'||kind==='replay';
    assert.deepEqual(f.pending(),retry?[3000]:[],kind);
    if(retry) {
      f.guests[0].playback('playing');
      assert.deepEqual(f.pending(),[]);
      assert.equal(f.guests.length,1);
    }
  }
});
test('YouTube player errors recover a replay near its last position and keep the original canonical address', async()=>{
  const f=await retryFixture(youtubeRoom);
  const g=f.guests[0];
  g.emit('dom-ready');
  g.playback('playing');
  g.emit('ipc-message',{channel:'tile-stats',args:[{resumeAt:77,resumeVideoId:'Abc123Def45'}]});
  g.emit('ipc-message',{channel:'tile-stats',args:[{resumeAt:400,resumeVideoId:'XXXXXXXXXXX'}]});
  g.emit('ipc-message',{channel:'tile-playback',args:[{status:'failed',reason:'player',networkError:true}]});
  f.api.handleRoomStatus(f.room,{state:'offline',broadcastState:'replay'});
  await f.fire(3000);
  assert.equal(f.guests[1].src,youtubeRoom.url+'&t=75s');
  assert.equal(f.tile.url,youtubeRoom.url);
  f.guests[1].playback('playing');
  await f.fire(30000);
  f.fail();
  assert.deepEqual(f.pending(),[3000]);
  f.api.retryFailedTiles();
  await Promise.resolve();
  assert.equal(f.guests.at(-1).src,youtubeRoom.url);
});
test('a late ready event cannot reset confirmed playback or hide an explicit platform error', async()=>{
  const f=await retryFixture(youtubeRoom);
  const g=f.guests[0];
  g.playback('playing');
  g.emit('dom-ready');
  assert.equal(f.api.getPlaybackStats()[0].status,'playing');
  g.emit('ipc-message',{channel:'tile-playback',args:[{status:'failed',reason:'restricted'}]});
  assert.deepEqual(f.pending(),[]);
  assert.match(f.api.mountTile(f.tile).el.querySelector('.tile-state-label').textContent,/验证/);
});

test('volume drags share one message per guest and reapply mute on navigation', async () => {
  const {api, audio, ws, guests}=await harness();
  api.openRoomsBatch([room(1),room(2)]);
  await Promise.resolve();
  ws.audioMode='solo'; ws.activeAudioTileId=ws.tiles[0].id;
  for (const g of guests) {g.emit('dom-ready');g.playback('playing');}
  audio.syncAllAudio();
  const baseline=guests.map(g=>g.muteCalls);
  for (const g of guests) g.sent.length=0;
  for (let i=1;i<=20;i++) audio.setLevel('masterVolume',i/100);
  for (const [i,g] of guests.entries()) {
    assert.equal(g.muteCalls,baseline[i]);
    const updates=g.sent.filter(([ch])=>ch==='lw:set-volume'||ch==='lw:set-host-muted');
    assert.equal(updates.length,20);
    assert.deepEqual(updates.at(-1),['lw:set-volume',0.2,!!i]);
    g.emit('did-start-navigation',{isMainFrame:true});
    assert.equal(g.muted,true);
    g.emit('dom-ready');
    assert.equal(g.muted,!!i);
  }
  audio.toggleMasterMute();
  assert.ok(guests.every(g=>g.muted));
  audio.toggleMasterMute();
  assert.equal(guests[0].muted,false);
  assert.equal(guests[1].muted,true);
});
