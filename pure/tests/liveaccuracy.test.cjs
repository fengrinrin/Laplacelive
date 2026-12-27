const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRoomInput: parse, parseYouTubeStatus: parseStatus, fetchRoomStatus } = require('../src/main/liveService');
const { loadRenderer } = require('./helpers.cjs');

const channelId = 'UC' + 'X'.repeat(22);
const videoId = 'abcdefghijk';
const video = parse('youtu.be/' + videoId);
const channel = parse('youtube.com/channel/' + channelId);
const handle = parse('@Station');
const ownerProfileUrl = 'http://www.youtube.com/@station';
const watch = (details, broadcast, status = 'OK', owner = ownerProfileUrl) =>
  '<script>window["ytInitialPlayerResponse"] = ' + JSON.stringify({
    playabilityStatus: { status },
    videoDetails: { videoId, channelId, author: '主播', title: '节目 } " {', ...details },
    microformat: { playerMicroformatRenderer: { ownerProfileUrl: owner, liveBroadcastDetails: broadcast } }
  }) + ';</script><script>var related = {"isLive":true}</script>';

// Optional, anonymous and read-only. Run with Electron --probe-public, outside
// the deterministic suite. The public channels' current statuses can change.
if (process.versions.electron && (process.argv.includes('--probe-public') || process.argv.includes('--probe-sidebar'))) {
  const { app, session } = require('electron');
  const { CHROME_UA } = require('../src/main/liveService');
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'lw-status-'));
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
  app.whenReady().then(async () => {
    if (process.argv.includes('--probe-sidebar')) {
      // Exercise the local UI and real status parser with a mocked room store.
      session.defaultSession.webRequest.onBeforeRequest((request, done) =>
        done({ cancel: !request.url.startsWith('file:') || request.url.endsWith('/js/app.js') }));
      const win = new (require('electron').BrowserWindow)({ width: 1200, height: 800, show: false,
        webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
      await win.loadFile(require('node:path').join(__dirname, '../src/renderer/index.html'));
      const run = async ({ rooms, statuses, channel }) => {
        const { state } = await import('./js/state.js');
        const sidebar = await import('./js/sidebar.js');
        const query = selector => {
          const el = document.querySelector(selector);
          if (!el) throw Error('Missing control ' + selector + ' ' + document.querySelector('.library-menu')?.textContent);
          return el;
        };
        window.liveWall = {
          async parseRoomInput(url) { return url === channel.url ? channel : null; },
          async replaceSection(section, value) { return value; },
          async fetchRoomStatus(room) { return statuses[room.id] || statuses.channel; }
        };
        state.rooms = rooms;
        sidebar.initSidebar({});
        await sidebar.refreshAllStatuses();
        const labels = rooms.map(room => query('[data-room-id="' + room.id + '"] .library-state').textContent);
        query('[data-room-id="replay"] .act-more').click();
        await Promise.resolve();
        query('[title="收藏主播频道"]').click();
        await new Promise(resolve => setTimeout(resolve, 75));
        query('[data-room-id="replay"] .act-more').click();
        await Promise.resolve();
        return { labels, count: state.rooms.length, dedup: query('[title="已收藏主播频道"]')?.disabled,
          correct: state.rooms[0].url === channel.url && state.rooms[0].waitForLive === true };
      };
      const rooms = ['replay', 'upcoming', 'video'].map(id => ({ ...video, id }));
      const statuses = {
        replay: parseStatus(watch({}, { endTimestamp: '2026-01-01' }), video),
        upcoming: parseStatus(watch({ isUpcoming: true }), video),
        video: parseStatus(watch({ isLiveContent: false }), video),
        channel: parseStatus(watch({ isLive: true }), channel)
      };
      const result = await win.webContents.executeJavaScript('(' + run + ')(' + JSON.stringify({ rooms, statuses, channel }) + ')');
      console.log(JSON.stringify(result));
      assert.deepEqual(result, { labels: ['直播回放', '直播预告', '普通视频'], count: 4, dedup: true, correct: true });
      return app.exit(0);
    }
    const guest = session.fromPartition('public-status-check');
    guest.setUserAgent(CHROME_UA);
    await guest.setProxy({ mode: 'system' });
    const sources = ['@NASA', '@HakuiKoyori', '@KazamaIroha', 'youtu.be/nV0UCUyUQxU', '@HACHIVSinger'];
    const checks = await Promise.all(sources.map(async input => {
      const start = Date.now();
      const result = await fetchRoomStatus(guest, parse(input));
      return { input, state: result.state, kind: result.broadcastState, elapsed: Date.now() - start,
        channelResolved: !!result.channelId, error: result.error };
    }));
    console.log(JSON.stringify(checks));
    app.exit(checks.every(s => s.state !== 'unknown') ? 0 : 1);
  }).catch(err => { if (process.argv.includes('--probe-sidebar')) console.error(err); app.exit(1); });
  return;
}

test('a live handle, a scheduled broadcast, a replay, and a normal video are distinct', () => {
  for (const room of [handle, channel, video]) {
    const result = parseStatus(watch({ isLiveContent: true }, { isLiveNow: true }), room);
    assert.equal(result.state, 'live');
    assert.equal(result.broadcastState, 'live');
    assert.equal(result.channelId, channelId);
    assert.equal(result.videoId, videoId);
    assert.equal(result.handle, '@station');
  }
  const waiting = watch({ isUpcoming: true }, { isLiveNow: false }, 'LIVE_STREAM_OFFLINE');
  const replay = watch({ isLiveContent: true }, { isLiveNow: false, endTimestamp: '2026-01-01' });
  for (const [page, kind] of [
    [waiting, 'upcoming'], [replay, 'replay'], [watch({ isPostLiveDvr: true }), 'replay'],
    [watch({ isLiveContent: false }), 'video'], [watch({ isLive: false }), 'offline']
  ]) {
    const result = parseStatus(page, video);
    assert.equal(result.state, 'offline');
    assert.equal(result.broadcastState, kind);
    assert.equal(result.isLive, false);
  }
});

test('restricted, ambiguous and unrelated player data remain unknown', () => {
  for (const [page, room] of [
    [watch({ isLiveContent: true }), video],
    [watch({ isLive: true }, { isLiveNow: false }), video],
    [watch({ isLive: true }, {}, 'LOGIN_REQUIRED'), video],
    [watch({ isUpcoming: true }, {}, 'UNPLAYABLE'), channel],
    [watch({ isLive: true, videoId: undefined }), video],
    [watch({ isLive: true, videoId: '987654321' }), video],
    [watch({ isLive: true, channelId: 'UC' + 'a'.repeat(22) }), channel],
    [watch({ isLive: true }, {}, 'OK', 'https://www.youtube.com/@other'), handle],
    [watch({ isLive: true }, {}, 'OK', 'https://example.com/@Station'), handle]
  ]) {
    const result = parseStatus(page, room);
    assert.equal(result.state, 'unknown');
    assert.equal(result.isLive, null);
    assert.equal(result.channelId, undefined);
  }
});

function card(style) {
  const badge = { thumbnailBadgeViewModel: { badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_' + style } };
  const overlays = [{ thumbnailBottomOverlayViewModel: { badges: [badge] } }];
  const lockupViewModel = { contentId: videoId, contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
    contentImage: { thumbnailViewModel: { overlays } },
    metadata: { lockupMetadataViewModel: { title: { content: '直播标题' } } } };
  return { richItemRenderer: { content: { lockupViewModel } } };
}

function channelPage(items, url = '/@station/streams') {
  const tab = (contents, selected) => ({ tabRenderer: {
    selected, endpoint: { commandMetadata: { webCommandMetadata: { url } } },
    content: { richGridRenderer: { contents } }
  } });
  return 'var ytInitialData=' + JSON.stringify({
    metadata: { channelMetadataRenderer: { title: '主播', externalId: channelId, vanityChannelUrl: ownerProfileUrl } },
    contents: { twoColumnBrowseResultsRenderer: { tabs: [tab([card('LIVE')], false), tab(items, true)] } }
  }) + ';';
}

test('a channel streams page uses only live badges on its own selected tab', () => {
  const page = channelPage([card('DEFAULT'), card('LIVE')]);
  for (const room of [handle, channel]) {
    const status = parseStatus(page, room);
    assert.equal(status.state, 'live');
    assert.equal(status.title, '直播标题');
    assert.equal(status.videoId, videoId);
    assert.equal(parseStatus(channelPage([card('DEFAULT'), { continuationItemRenderer: {} }]), room).state, 'offline');
    assert.equal(parseStatus(channelPage([]), room).state, 'unknown');
    assert.equal(parseStatus(channelPage([card('UNRECOGNISED')]), room).state, 'unknown');
    assert.equal(parseStatus(channelPage([card('LIVE')], '/@other/streams'), room).state, 'unknown');
    assert.equal(parseStatus(channelPage([card('LIVE')], '/@station/videos'), room).state, 'unknown');
  }
  assert.equal(parseStatus(page, video).state, 'unknown');
  assert.equal(parseStatus(page, parse('@other')).state, 'unknown');
});

test('a stalled recommendation response cannot delay the confirmed player result', { timeout: 1500 }, async () => {
  let cancelled = false;
  const html = '<script>other()</script>' + watch({ isLive: true }).split('<script>var related')[0];
  const bytes = Buffer.from(html);
  let offset = 0;
  const session = { fetch: async (url, init) => {
    assert.equal(url, handle.url);
    assert.equal(init.cache, 'no-store');
    return new Response(new ReadableStream({
      pull(controller) {
        if (offset < bytes.length) controller.enqueue(bytes.subarray(offset, ++offset));
        else return new Promise(() => {});
      },
      cancel() { cancelled = true; }
    }));
  } };
  const status = await fetchRoomStatus(session, handle);
  assert.equal(status.state, 'live');
  assert.equal(status.streamer, '主播');
  assert.equal(cancelled, true);
});

test('an HTTP failure, a malformed response or a restricted page never marks the room offline', async () => {
  for (const response of [new Response('', { status: 503 }), new Response('var ytInitialPlayerResponse={'),
    new Response(watch({}, {}, 'ERROR'))]) {
    assert.equal((await fetchRoomStatus({ fetch: async () => response }, video)).state, 'unknown');
  }
});

async function fixture(save, parseRoomInput = parse) {
  const nop = () => {};
  const { entry, modules } = await loadRenderer('sidebar.js', {
    window: { dispatchEvent: nop, liveWall: {
      parseRoomInput, replaceSection: save,
      fetchRoomStatus: async room => parseStatus(watch({ isLive: true }), room)
    } },
    document: { getElementById: () => null }
  }, {
    'tileManager.js': { openRoomOnCanvas: nop, openRoomsBatch: nop, closeTile: nop, clearAllTiles: nop,
      watchInBrowser: nop, restoreTilesFromList: nop, updateTileTitleByRoom: nop, handleRoomStatus: nop }
  });
  const state = modules['state.js'].state;
  const room = { ...video, id: 'original', groupId: 'test-group', alias: '单场标题' };
  state.rooms = [room];
  state.runtime.liveStatuses[room.id] = parseStatus(watch({}, { endTimestamp: '2026-01-01' }), video);
  return { entry, state, room };
}

test('saving a permanent channel preserves the original video and prevents duplicate saves', async () => {
  const { entry, state, room } = await fixture(async () => {});
  await Promise.all([entry.saveYouTubeChannel(room), entry.saveYouTubeChannel(room)]);
  assert.equal(state.rooms.length, 2);
  assert.equal(state.rooms[1], room);
  assert.equal(room.alias, '单场标题');
  const saved = state.rooms[0];
  assert.equal(saved.url, channel.url);
  assert.equal(saved.waitForLive, true);
  assert.equal(saved.groupId, room.groupId);
  assert.equal(saved.alias, '');
  assert.equal(state.runtime.liveStatuses[saved.id].state, 'live');
  assert.equal(state.runtime.liveStatuses[room.id].broadcastState, 'replay');
});

test('a known channel handle, mismatched video, or invalid channel cannot create a second entry', async () => {
  let writes = 0;
  const { entry, state, room } = await fixture(async () => { writes++; });
  state.rooms.push({ ...handle, id: 'handle' });
  await entry.saveYouTubeChannel(room);
  state.rooms.pop();
  state.runtime.liveStatuses[room.id].videoId = 'different';
  await entry.saveYouTubeChannel(room);
  Object.assign(state.runtime.liveStatuses[room.id], { videoId, channelId: 'UC../../bad' });
  await entry.saveYouTubeChannel(room);
  assert.equal(state.rooms.length, 1);
  assert.equal(writes, 0);
});

test('saving a channel rolls back on storage failure and ignores a video edited during resolution', async () => {
  const { entry, state, room } = await fixture(async () => { throw new Error('disk full'); });
  await assert.rejects(entry.saveYouTubeChannel(room), /disk full/);
  assert.equal(state.rooms.length, 1);
  assert.equal(state.rooms[0], room);
  let resolve;
  const pending = new Promise(r => { resolve = r; });
  const other = await fixture(async () => {}, () => pending);
  const action = other.entry.saveYouTubeChannel(other.room);
  other.room.roomKey = 'video:replacement';
  resolve(channel);
  await action;
  assert.equal(other.state.rooms.length, 1);
});
