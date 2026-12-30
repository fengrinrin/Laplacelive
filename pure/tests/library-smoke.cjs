// Run with electron tests/library-smoke.cjs. The renderer and input events
// are real. The feed is synthetic, storage isolated, and network disabled.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'laplace-library-'));
for (const name of ['userData', 'sessionData']) app.setPath(name, tmp);
app.commandLine.appendSwitch('disable-background-networking');

async function exercise() {
  const $ = selector => document.querySelector(selector);
  const check = (ok, name) => { if (!ok) throw Error(name); };
  const tick = () => new Promise(resolve => setTimeout(resolve, 60));
  let auth;
  window.liveWall = {
    replaceSection: async (_, value) => value,
    refreshAuth: async () => auth({platform:'bilibili', state:'signed-in'}),
    onAuthStatus: fn => { auth = fn; },
    fetchFollowing: async () => ({state:'ok', rooms:Array.from({length:500}, (_,i) => ({
      platform:'bilibili', name:'关注' + i, title:'节目' + i, url:'https://live.bilibili.com/' + (i+801)
    }))})
  };
  const { state } = await import('./js/state.js');
  const { initSidebar, renderRoomList, getFilteredRooms } = await import('./js/sidebar.js');
  const { initFollowing } = await import('./js/following.js');
  state.settings.pollIntervalSec = 0;
  state.rooms = Array.from({length:1000}, (_,i) => ({
    id:'r'+i, alias:'房间'+i, roomKey:String(i+1), platform:'bilibili'
  }));
  initSidebar({});
  renderRoomList();
  const list = $('#room-list'), card = i => $('[data-room-id="r'+i+'"]');
  const scroll = async (root, fraction) => {
    // Chromium can defer scrolling and relayout the toolbar during startup.
    // Recompute the target only when the viewport itself changed.
    for (let i = 0; i < 3; i++) {
      const height = root.clientHeight;
      root.scrollTop = (root.scrollHeight - height) * fraction;
      root.dispatchEvent(new Event('scroll'));
      await tick();
      if (root.clientHeight === height) break;
    }
  };
  const inView = (root, el) => {
    if (!el) return false;
    const a = root.getBoundingClientRect(), b = el.getBoundingClientRect();
    return a.height > 0 && b.height > 0 && b.top >= a.top - 1 && b.bottom <= a.bottom + 1;
  };
  const count = root => root.querySelectorAll('.room-card').length;
  check(count(list) < 32 && inView(list,card(0)), 'bounded library');
  check($('#library-count').textContent.includes('1000 / 1000'), 'library count');
  const neighbor = card(1);
  const edit = neighbor.querySelector('.act-edit');
  edit.focus();
  state.rooms[0].notify = true;
  renderRoomList();
  check(card(1) === neighbor && document.activeElement === edit, 'unchanged focus');
  state.rooms[1].notify = true;
  renderRoomList();
  check(document.activeElement === card(1).querySelector('.act-edit'), 'updated focus');
  await scroll(list, 0.5);
  check(inView(list,card(500)) && document.activeElement === card(1).querySelector('.act-edit'), 'midpoint and focus');
  const mid = list.scrollTop;
  renderRoomList();
  check(mid === list.scrollTop, 'scroll offset');
  const openManager = async () => {
    card(500).querySelector('.act-more').click();
    await tick();
    check($('.library-menu')?.contains(document.activeElement), 'management menu focus');
  };
  await openManager();
  state.rooms[500].notify = true;
  renderRoomList();
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape', bubbles:true}));
  check(!$('.library-menu') && document.activeElement === card(500).querySelector('.act-more'),
    'Escape returns to refreshed trigger');
  await openManager();
  await scroll(list, 1);
  check(!$('.library-menu') && !card(500) && list.contains(document.activeElement) &&
    inView(list,document.activeElement), 'scroll closes management menu and returns focus to a visible card');
  check(inView(list,card(999)) && card(998), 'end reachable');
  const dataTransfer = new DataTransfer();
  card(999).dispatchEvent(new DragEvent('dragstart',{dataTransfer}));
  check(dataTransfer.getData('application/x-livewall-room') === 'r999', 'room drag payload');
  const filter = (el, query) => {
    el.focus();
    el.value = query;
    el.dispatchEvent(new Event('input'));
  };
  filter($('#room-search'),'房间745');
  check(count(list) === 1 && inView(list,card(745)) && document.activeElement === $('#room-search'), 'search at bottom');
  filter($('#room-search'),'');
  check(inView(list,card(0)), 'clear search');
  state.rooms[901].pinned = true;
  state.runtime.liveStatuses.r501 = {state:'live'};
  state.workspace.tiles = [{platform:'bilibili', roomKey:'501', id:'watch'}];
  check(getFilteredRooms().slice(0,4).map(r=>r.id).join() === 'r901,r501,r500,r0','smart order');
  state.settings.roomSort = 'name';
  check(getFilteredRooms()[3].id === 'r2', 'numeric order');
  state.rooms[400].alias = '房间0';
  check(getFilteredRooms()[2].id === 'r400', 'invalidate edited label, stable ties');
  state.rooms[400].pinned = true;
  check(getFilteredRooms()[0].id === 'r400', 'invalidate changed pin');
  state.rooms[400].pinned = false;
  state.settings.roomSort = 'manual';
  state.rooms[901].pinned = false;
  state.workspace.tiles = [];
  renderRoomList();
  $('#follow-tab').click();
  initFollowing(() => ({id:'starred'}));
  await tick();
  const feed = $('#follow-list');
  check(count(feed) < 32 && $('#follow-status').textContent.includes('500'), 'bounded feed');
  const first = $('.follow-card');
  check(first.querySelector('.follow-star').disabled, 'favorite match');
  window.dispatchEvent(new CustomEvent('lw:layout'));
  check(first === $('.follow-card'), 'unchanged layout retains cards');
  state.workspace.tiles = [{platform:'bilibili', roomKey:'801', id:'watch'}];
  window.dispatchEvent(new CustomEvent('lw:layout'));
  check($('.follow-card').classList.contains('is-open'), 'watch badge');
  await scroll(feed,1);
  const end = feed.querySelector('[aria-posinset="500"]');
  check(inView(feed,end) && end.querySelector('.room-name').textContent === '关注499', 'feed end');
  end.querySelector('.follow-star').click();
  await tick();
  check(state.rooms[0].roomKey === '1300' && feed.querySelector('[aria-posinset="500"] .follow-star').disabled, 'star at end');
  state.rooms.shift();
  renderRoomList();
  check(!feed.querySelector('[aria-posinset="500"] .follow-star').disabled, 'undo star updates badge');
  filter($('#follow-search'),'关注322');
  check(count(feed) === 1 && $('.follow-card .room-name').textContent === '关注322', 'feed search');
  $('[data-tab=rooms]').click();
  await scroll(list, 0);
  const cards = list.querySelectorAll('.room-card');
  const boundary = cards[cards.length - 2];
  boundary.querySelector('.act-more').focus({preventScroll:true});
  return {library:count(list), next:Number(boundary.getAttribute('aria-posinset'))+1};
}

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest((req, done) => done({
    cancel: !/^(file:|data:|blob:|about:)/.test(req.url) || req.url.endsWith('/js/app.js')
  }));
  const win = new BrowserWindow({
    width:1220,height:840,show:false,
    webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}
  });
  const target=process.argv.find(x=>x.startsWith('--package-dir='));
  const root=target?path.resolve(target.slice(14),'resources/app'):path.resolve(__dirname,'..');
  await win.loadFile(path.join(root,'src/renderer/index.html'));
  const ev = script => win.webContents.executeJavaScript(script);
  const result = await ev('('+exercise.toString()+')()');
  const tab = async (reverse=false) => {
    for (const type of ['keyDown','keyUp']) {
      win.webContents.sendInputEvent({type,keyCode:'Tab',modifiers:reverse?['shift']:[]});
    }
    await new Promise(resolve => setTimeout(resolve, 60));
    return ev('Number(document.activeElement.closest(".room-card")?.getAttribute("aria-posinset"))');
  };
  const next = await tab();
  if (next !== result.next) throw Error('Tab expected '+result.next+', got '+next);
  await ev('document.querySelector("#room-list .room-card:last-child").focus({preventScroll:true})');
  const prev = await tab(true);
  if (prev !== 999) throw Error('Shift+Tab expected 999, got '+prev);
  console.log('Library OK', result, {next,prev});
}
run().then(()=>app.exit(0),err=>{console.error(err);app.exit(1);});
