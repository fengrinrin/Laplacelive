// Standalone integration test for the player stack. No login or remote room.
// Run with node_modules/.bin/electron tests/player-smoke.cjs.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { protectHost, lockNavigation } = require('../src/main/guard.js');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lw-player-qa-')));
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');

async function run() {
  await app.whenReady();
  for (const browserSession of [session.defaultSession,session.fromPartition('persist:livewall')]) {
    browserSession.webRequest.onBeforeRequest((details,done) => {
      done({cancel: !/^(file:|data:|blob:|about:)/.test(details.url) || details.url.endsWith('/js/app.js')});
    });
  }
  app.on('web-contents-created', (_event, guest) => {
    if (guest.getType() !== 'webview') return;
    lockNavigation(guest);
    guest.setAudioMuted(true);
    guest.setBackgroundThrottling(false);
  });
  const win = new BrowserWindow({
    width:1280, height:780, show:false,
    webPreferences:{ contextIsolation:true, sandbox:true, webviewTag:true, backgroundThrottling:false }
  });
  protectHost(win);
  const evaluate = code => win.webContents.executeJavaScript(code);
  await win.loadFile(path.resolve(__dirname,'../src/renderer/index.html'));
  const preloadURL = pathToFileURL(path.resolve(__dirname,'../src/preload/webviewPreload.js')).href;
  await evaluate(`(async()=>{
    window.liveWall = {async replaceSection(){}};
    window.tiles = await import('./js/tileManager.js');
    const layout = await import('./js/layoutEngine.js');
    const { state } = await import('./js/state.js');
    window.ws = state.workspace;
    state.paths.webviewPreloadUrl = ${JSON.stringify(preloadURL)};
    const byId = id => document.getElementById(id);
    layout.initLayoutEngine({canvas:byId('canvas'), guides:byId('snap-guides'), shield:byId('drag-shield'), onUpdate:tiles.refreshAllTileRects});
    tiles.initTileManager({tilesLayer:byId('tiles-layer'), emptyState:byId('canvas-empty')});
    const demo = id => ({demo:true,platform:'demo',roomKey:String(id),url:'demo:'+id, title:'Sample '+id});
    tiles.openRoomsBatch([1,2,3,4].map(demo));
  })()`);
  async function waitForPlayback() {
    const deadline = Date.now()+20000;
    let results;
    do {
      await new Promise(resolve => setTimeout(resolve, 250));
      results = await evaluate('tiles.getPlaybackStats()');
      if (results.length === 4 && results.every(x => x.status==='playing' && x.width === 960 && x.height === 540)) return results;
    } while (Date.now() < deadline);
    throw new Error('Did not receive all media frames: '+JSON.stringify(results));
  }
  const stats = await waitForPlayback();
  const ids = () => evaluate("Array.from(document.querySelectorAll('webview'),g=>g.getWebContentsId())");
  const originalIds = await ids();
  await evaluate(`tiles.restoreTilesFromList(ws.tiles.map((t,i)=>({...t,id:'scene'+i,mode:'chat'})),{layoutKind:'side',audioMode:'mix',mainTileId:'scene2',activeAudioTileId:'scene0'})`);
  assert.deepEqual(await ids(), originalIds);
  const menuCheck = await evaluate(`(async()=>{
    const tile = document.querySelector('.stream-tile:not(.is-main)');
    tile.style.width = '150px';
    const button = tile.querySelector('.btn-tile-more');
    button.click();
    const menu = tile.querySelector('.tile-actions');
    const rect = menu.getBoundingClientRect();
    const fits = tile.querySelector('.tile-header').scrollWidth <= 150 && rect.width > 0 &&
      rect.left >= 0 && rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
    menu.querySelector('[data-action="lock"]').click();
    return fits && tile.classList.contains('is-locked') && !menu.matches(':popover-open');
  })()`);
  assert.equal(menuCheck,true);
  await evaluate("document.querySelector('.btn-tile-reload').click()");
  await waitForPlayback();
  const after = await ids();
  assert.notEqual(after[0],originalIds[0]);
  assert.deepEqual(after.slice(1), originalIds.slice(1));
  console.log(JSON.stringify({players:stats.length,dimensions:[stats[0].width,stats[0].height],reused:4,narrowMenu:true,reloaded:1}));
}
run().then(()=>app.exit(0),err=>{ console.error(err); app.exit(1); });
