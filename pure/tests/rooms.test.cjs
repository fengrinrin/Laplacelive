const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loadRenderer } = require('./helpers.cjs');
const {
  parseRoomInput: parse, resolveRoomInput, fetchRoomStatus, parseYouTubeStatus, withDeadline
} = require('../src/main/liveService');
const { AppStore, DEFAULT_DATA } = require('../src/main/store');

const room = id => ({ ...parse(String(id)), id: 'room-' + id, groupId: 'default' });
const tile = id => ({ ...room(id), id: 'tile-' + id, roomId: 'room-' + id, locked: true, waitForLive: true });
const mockResponse = payload => new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });

test('room URLs normalize IDs, handles and video targets without accepting unrelated pages', () => {
  assert.equal(parse('00123').roomKey, '123');
  assert.equal(parse('https://live.bilibili.com/blanc/42?foo=bar').roomKey, '42');
  assert.equal(parse('live.bilibili.com/h5/42').roomKey, '42');
  assert.equal(parse('表演分享 https://live.bilibili.com/57 ，来看看').roomKey, '57');
  assert.equal(parse('@小王').roomKey, 'channel:@小王');
  assert.equal(parse('youtube.com/@abc频道/streams').roomKey, 'channel:@abc频道');
  assert.equal(parse('www.youtube.com/@abc%E9%A2%91%E9%81%93/live').roomKey, 'channel:@abc频道');
  assert.equal(parse('https://youtube.com/user/name').url, 'https://www.youtube.com/user/name/live');
  for (const input of ['youtu.be/kd21345-', 'youtube.com/live/kd21345-', 'm.youtube.com/watch?v=kd21345-']) {
    assert.equal(parse(input).roomKey, 'video:kd21345-');
  }
  for (const bad of ['https://youtube.com.example/@a', 'https://testbilibili.com/123',
    'https://live.bilibili.com/12extra', 'https://www.bilibili.com/video/123', 'https://www.youtube.com/@test%zz',
    'https://live.bilibili.com:9876/1', 'file:///other', '0']) assert.equal(parse(bad), null);
});

test('b23.tv follows no redirect and accepts only an actual Bilibili room as its target', async () => {
  let requested = 0;
  const location = value => async (_, url) => {
    requested++;
    assert.equal(url, 'https://b23.tv/ABC123');
    return { code: 302, location: value };
  };
  assert.equal((await resolveRoomInput(null, '链接 https://b23.tv/ABC123?source=share', location('https://live.bilibili.com/765'))).roomKey, '765');
  for (const address of ['https://example.org/765', 'https://b23.tv/elsewhere', 'https://youtu.be/abcdefg']) {
    assert.equal(await resolveRoomInput(null, 'b23.tv/ABC123', location(address)), null);
  }
  assert.equal(requested, 4);
});

test('Bilibili errors are unknown and successful profile lookups are cached', async () => {
  for (const fetch of [async () => new Response('unavailable', { status: 503 }),
    async () => mockResponse({ code: -1 }), async () => { throw new Error('offline'); }]) {
    const status = await fetchRoomStatus({ fetch }, room(28));
    assert.equal(status.state, 'unknown');
    assert.equal(status.isLive, null);
  }
  let profiles = 0;
  let liveStatus = 1;
  const session = { fetch: async url => {
    if (url.includes('Master/info')) {
      profiles++;
      return mockResponse({ code: 0, data: { info: { uname: '演示主播', face: 'https://i0.hdslb.com/sample.jpg' } } });
    }
    return mockResponse({ code: 0, data: { uid: 555, live_status: liveStatus } });
  } };
  const status = await fetchRoomStatus(session, room(28));
  assert.equal(status.state, 'live');
  assert.equal(status.streamer, '演示主播');
  liveStatus = 0;
  assert.equal((await fetchRoomStatus(session, room(28))).state, 'offline');
  assert.equal(profiles, 1);
});

test('YouTube status only comes from matching player data, never recommendations', () => {
  const yt = parse('youtube.com/watch?v=abcde123');
  const page = player => 'var ytInitialPlayerResponse = ' + JSON.stringify(player) +
    '; window.related = {"isLiveNow":true,"isLive":true};';
  const data = { videoDetails: { videoId: 'abcde123', title: '测试 } { "频道"', isLive: false } };
  assert.equal(parseYouTubeStatus(page(data), yt).state, 'offline');
  data.microformat = { playerMicroformatRenderer: { liveBroadcastDetails: { isLiveNow: true } } };
  assert.equal(parseYouTubeStatus(page(data), yt).state, 'live');
  data.microformat.playerMicroformatRenderer.liveBroadcastDetails.endTimestamp = '2026-01-01';
  assert.equal(parseYouTubeStatus(page(data), yt).state, 'offline');
  data.videoDetails.videoId = 'another456';
  assert.equal(parseYouTubeStatus(page(data), yt).state, 'unknown');
  assert.equal(parseYouTubeStatus('{"isLiveNow":true}', yt).state, 'unknown');
});

test('deadline covers stalled response body reads', async () => {
  let aborted = false;
  await assert.rejects(withDeadline(15, async signal => {
    signal.addEventListener('abort', () => { aborted = true; });
    await new Promise(() => {});
  }), /超时/);
  assert.equal(aborted, true);
});

// Use a map-backed filesystem to exercise atomic replacements and recovery without
// creating or removing anything in the user profile or the working directory.
function memoryFiles(t) {
  const files = new Map();
  const mock = (key, fn) => t.mock.method(fs, key, fn);
  mock('existsSync', name => files.has(name));
  mock('statSync', name => ({ size: Buffer.byteLength(files.get(name)) }));
  mock('readFileSync', name => files.get(name));
  mock('mkdirSync', () => {});
  mock('writeFileSync', (name, data) => files.set(name, data));
  mock('copyFileSync', (from, to) => files.set(to, files.get(from)));
  mock('renameSync', (from, to) => { files.set(to, files.get(from)); files.delete(from); });
  return files;
}

test('a clean installation starts without saved rooms, scenes, tiles or a custom proxy', t => {
  memoryFiles(t);
  const store = new AppStore('memory');
  const first = store.getAll();
  assert.deepEqual(first.rooms, []);
  assert.deepEqual(first.scenes, []);
  assert.deepEqual(first.workspace.tiles, []);
  assert.equal(first.settings.proxyMode, 'system');
  assert.equal(first.settings.customProxy, '');
  assert.equal(store.previewImport(store.exportJSON()).settings.customProxy, '');
});

test('full backup restores settings, scenes, demo and real tiles, with a pre-import snapshot', t => {
  const files = memoryFiles(t);
  const store = new AppStore('memory');
  const demo = { id: 'demo3', demo: true, platform: 'demo', roomKey: '3', url: 'demo:3' };
  const workspace = { ...DEFAULT_DATA.workspace, tiles: [tile(1), demo], activeAudioTileId: 'demo3',
    audioMode: 'mix', audioLocked: true, masterVolume: 0.51, secondaryVolume: 0.24, gap: 8, layoutKind: 'stage' };
  const settings = { shortcuts: { 'toggle-master-mute': 'Ctrl+M' }, rail: true, blockedWords: '示例' };
  store.update({ workspace, settings, rooms: [{ ...room(1), pinned: true, lastVolume: 0.55 }],
    scenes: [{ ...workspace, id: 'scene-1', name: '测试' }] });
  const raw = store.exportJSON();
  assert.deepEqual(store.previewImport(raw), store.getAll());
  store.replaceSection('rooms', []);
  assert.equal(store.previewImport(raw).rooms.length, 1);
  assert.equal(store.getAll().rooms.length, 0);
  store.importJSON(raw);
  assert.equal(JSON.parse(files.get(store.filePath + '.before-import')).rooms.length, 0);
  const restored = new AppStore('memory').getAll();
  assert.equal(restored.workspace.tiles[0].waitForLive, true);
  assert.equal(restored.rooms[0].lastVolume, 0.55);
  assert.equal(restored.scenes[0].tiles[1].url, 'demo:3');
  assert.equal(restored.workspace.audioMode, 'mix');
  assert.equal(restored.settings.rail, true);
  assert.equal(restored.settings.blockedWords, '示例');
  const legacy = JSON.parse(raw);
  legacy.version = 1;
  delete legacy.workspace;
  assert.equal(store.previewImport(JSON.stringify(legacy)).workspace.audioMode, 'mix');
});

test('invalid imports do not change disk or memory and write failures propagate', t => {
  const files = memoryFiles(t);
  const store = new AppStore('memory');
  store.replaceSection('rooms', [room(25)]);
  const before = structuredClone(store.getAll());
  const disk = files.get(store.filePath);
  for (const patch of [
    { rooms: [room(25), room(25)] },
    { rooms: [{ ...room(25), url: 'https://example.org/25' }] },
    { workspace: { tiles: [{ ...tile(3), url: 'file:///local' }] } },
    { workspace: { tiles: [{ ...tile(3), w: -1 }] } },
    { scenes: [{ name: 'invalid', id: 's', tiles: [{ id: 'd', demo: true, platform: 'demo', roomKey: '1', url: 'demo:2' }] }] },
    { settings: { windowBounds: 'bad' } },
    { settings: { proxyMode: 'custom', customProxy: 'file:///local' } }
  ]) assert.throws(() => store.importJSON(JSON.stringify({ ...before, ...patch })));
  assert.throws(() => store.importJSON('{}'));
  assert.throws(() => store.importJSON('{"__proto__":{"bad":1}}'));
  assert.equal(files.get(store.filePath), disk);
  assert.deepEqual(store.getAll(), before);
  fs.writeFileSync.mock.mockImplementation(() => { throw new Error('disk full'); });
  assert.throws(() => store.replaceSection('rooms', []), /disk full/);
  assert.deepEqual(store.getAll(), before);
});

test('bad main file recovers from backup and preserves damaged bytes before the next write', t => {
  const files = memoryFiles(t);
  const store = new AppStore('memory');
  store.replaceSection('rooms', [room(26)]);
  store.replaceSection('rooms', [room(27)]);
  files.set(store.filePath, 'unreadable');
  const recovered = new AppStore('memory');
  assert.match(recovered.recoveryNotice, /恢复/);
  assert.equal(recovered.getAll().rooms[0].roomKey, '26');
  recovered.update({ settings: { rail: true } });
  assert.equal([...files.entries()].some(([name, data]) => name.includes('.damaged-') && data === 'unreadable'), true);
});

async function sidebarFixture(fetchRoomStatus) {
  const statusEvents = [];
  const callbacks = [];
  const nop = () => {};
  const { entry, modules } = await loadRenderer('sidebar.js', {
    window: {
      dispatchEvent: event => callbacks.push(event.type),
      liveWall: { fetchRoomStatus, replaceSection: async (_, data) => data }
    },
    document: { getElementById: () => null },
    setTimeout: callback => { queueMicrotask(callback); }
  }, {
    'tileManager.js': {
      openRoomOnCanvas: nop, openRoomsBatch: nop, closeTile: nop, clearAllTiles: nop, watchInBrowser: nop,
      restoreTilesFromList: nop, updateTileTitleByRoom: nop,
      handleRoomStatus: (room, status) => statusEvents.push([room.id, status.state])
    }
  });
  return { entry, state: modules['state.js'].state, statusEvents, callbacks };
}

test('room checks update independently, share up to four slots, and emit an event for the status bar', async () => {
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  let active = 0;
  let max = 0;
  const { entry, state, statusEvents, callbacks } = await sidebarFixture(async r => {
    active++;
    max = Math.max(max, active);
    if (r.roomKey === '1') await slow;
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return { state: 'live', isLive: true, title: '已开播', checkedAt: 900 };
  });
  state.rooms = Array.from({ length: 7 }, (_, i) => room(i + 1));
  const task = entry.refreshAllStatuses();
  const duplicate = entry.refreshSingleRoomStatus(state.rooms[0]);
  await new Promise(resolve => setImmediate(() => setImmediate(() => setImmediate(resolve))));
  assert.equal(statusEvents.length, 6);
  assert.equal(state.runtime.isRefreshingStatuses, true);
  assert.ok(callbacks.includes('lw:rooms'));
  release();
  await Promise.all([task, duplicate]);
  assert.equal(state.runtime.isRefreshingStatuses, false);
  assert.equal(statusEvents.length, 7);
  assert.equal(max, 4);
  assert.equal(state.rooms[0].cachedTitle, '已开播');
});

test('stale results after editing a room cannot change its new title or live state', async () => {
  let release;
  const old = new Promise(resolve => { release = resolve; });
  const { entry, state } = await sidebarFixture(async r => {
    if (r.roomKey === '1') return old;
    return { state: 'offline', isLive: false, title: '新房间', checkedAt: 100 };
  });
  const current = room(1);
  state.rooms = [current];
  const pending = entry.refreshAllStatuses();
  Object.assign(current, parse('2'));
  await entry.refreshSingleRoomStatus(current);
  release({ state: 'live', isLive: true, title: '旧房间', checkedAt: 101 });
  await pending;
  assert.equal(current.cachedTitle, '新房间');
  assert.equal(state.runtime.liveStatuses[current.id].state, 'offline');
});

test('failed checks retain previous confirmation time and never qualify for live-only opening', async () => {
  let online = true;
  const { entry, state } = await sidebarFixture(async () => {
    if (!online) throw new Error('network unavailable');
    return { state: 'live', isLive: true, checkedAt: 987654 };
  });
  state.rooms = [room(1), { ...room(2), pinned: true }];
  await entry.refreshAllStatuses();
  assert.equal(entry.getFilteredRooms()[0].roomKey, '2');
  state.runtime.filterMode = 'live';
  assert.equal(entry.getFilteredRooms().length, 2);
  online = false;
  await entry.refreshSingleRoomStatus(state.rooms[1]);
  assert.equal(entry.getFilteredRooms().length, 1);
  const status = state.runtime.liveStatuses[state.rooms[1].id];
  assert.equal(status.state, 'unknown');
  assert.equal(status.lastSuccessAt, 987654);
});

test('scene snapshots keep mixer, layout and lock state, and remain detached from the canvas', async () => {
  const { entry, state } = await sidebarFixture(async () => {});
  Object.assign(state.workspace, {
    tiles: [tile(3)], mainTileId: 'tile-3', layoutKind: 'side', gap: 8, audioMode: 'mix',
    audioLocked: true, activeAudioTileId: 'tile-3', secondaryVolume: 0.12
  });
  const scene = entry.captureScene();
  state.workspace.tiles[0].locked = false;
  assert.equal(scene.tiles[0].locked, true);
  assert.equal(scene.mainTileId, 'tile-3');
  assert.equal(scene.audioMode, 'mix');
  assert.equal(scene.secondaryVolume, 0.12);
  assert.equal(scene.audioLocked, true);
  assert.equal(scene.layoutKind, 'side');
  assert.equal(scene.gap, 8);
});
