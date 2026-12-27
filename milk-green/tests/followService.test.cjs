const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchBiliFollowing } = require('../src/main/followService');

const api = 'https://api.live.bilibili.com/xlive/web-ucenter/';
const live = (id, options) => ({ room_id: id, live_status: 1, uname: '主播' + id, title: '演出', ...options });
const success = data => ({ code: 0, data });
const failed = { state: 'error', rooms: [] };
const signedOut = { state: 'signed-out', rooms: [] };
function mock(...responses) {
  return {
    calls: [],
    async fetch(url, init) {
      this.calls.push({ url, init });
      const value = responses.shift();
      if (value instanceof Error) throw value;
      if (value instanceof Response) return value;
      return Response.json(value);
    }
  };
}

test('logged-in session reads only followed live rooms, excluding repeats and offline entries', async () => {
  const session = mock(success({ count: 0, rooms: [
    live(6, {
      face: '//i0.hdslb.com/bfs/face/test.webp', uid: 111, link: 'https://example.com/',
      online: 0, title: ' 你好\n世界 ', unexpected: 'do-not-forward'
    }),
    live('006'), live(7, { live_status: 2 }), live(8, { live_status: 0 }),
    live(9, { face: 'https://example.com/image.png', online: 123 })
  ] }));
  assert.deepEqual(await fetchBiliFollowing(session), { state: 'ok', rooms: [
    { platform: 'bilibili', url: 'https://live.bilibili.com/6', name: '主播6',
      title: '你好 世界', avatar: 'https://i0.hdslb.com/bfs/face/test.webp' },
    { platform: 'bilibili', url: 'https://live.bilibili.com/9', name: '主播9', title: '演出', viewers: 123 }
  ] });
  assert.equal(session.calls.length, 1);
  const { url, init } = session.calls[0];
  assert.equal(url, api + 'v1/xfetter/GetWebList?hit_ab=true');
  assert.equal(init.credentials, 'include');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers.Referer, 'https://live.bilibili.com/');
  assert.equal(init.headers.Cookie, undefined);
});

test('no streams and expired login are distinct even on an account with no follows', async () => {
  const session = mock({ code: -101, message: 'private' });
  assert.deepEqual(await fetchBiliFollowing(session), signedOut);
  assert.equal(session.calls.length, 1);
  for (const data of [{ list: [] }, { count: 0, rooms: [] }]) {
    assert.deepEqual(await fetchBiliFollowing(mock(success(data))), { state: 'ok', rooms: [] });
  }
  const item = { roomid: '123', live_status: '1', nickname: '别名', roomname: '直播间' };
  assert.deepEqual((await fetchBiliFollowing(mock(success({ list: [item] })))).rooms[0],
    { platform: 'bilibili', url: 'https://live.bilibili.com/123', name: '别名', title: '直播间' });
});

test('paginated fallback handles mixed, overlapping pages and stops at live_count', async () => {
  const session = mock(new Response(null, { status: 404 }),
    success({ totalPage: 60, live_count: 2, list: [live(3, { live_status: 0 }), live(4)] }),
    success({ totalPage: 60, live_count: 2, list: [live(4), live(5)] }));
  const result = await fetchBiliFollowing(session);
  assert.equal(result.state, 'ok');
  assert.equal(result.partial, undefined);
  assert.deepEqual(result.rooms.map(r => r.name), ['主播4', '主播5']);
  assert.deepEqual(session.calls.slice(1).map(c => c.url),
    [1, 2].map(n => api + 'user/following?page=' + n + '&page_size=10&ignoreRecord=1&hit_ab=true'));
});

test('partial page failure is explicit, invalid URLs rejected, sign-out discards all earlier rows', async () => {
  const first = success({ count: 3, list: [live(7)] });
  const page = success({ totalPage: 5, live_count: 3, list: [live(8), live('../1'), live(0), live({})] });
  assert.deepEqual(await fetchBiliFollowing(mock(first, page, { code: -101 })), signedOut);
  const result = await fetchBiliFollowing(mock(first, page, Error('network unavailable')));
  assert.deepEqual(result, { state: 'ok', partial: true, rooms: [
    { platform: 'bilibili', url: 'https://live.bilibili.com/8', name: '主播8', title: '演出' }
  ] });
});

test('malformed replies, unknown statuses and throttling never become successful empty lists', async () => {
  for (const response of [
    new Response('<html>'), new Response(' '.repeat(2097153) + '{"code":-101}'),
    new Response('{"code":-101}', { status: 403 }), new Error('private'), { code: -412 }, { code: -352 }
  ]) {
    const session = mock(response);
    assert.deepEqual(await fetchBiliFollowing(session), failed);
    assert.equal(session.calls.length, 1);
  }
  for (const data of [{}, { rooms: [live(1, { live_status: null })] }, { list: [live('https://example.com')] }]) {
    assert.deepEqual(await fetchBiliFollowing(mock(success(data), success({}))), failed);
  }
});

test('one deadline covers body stalls, even if the server never completes a page', async t => {
  const schedule = setTimeout;
  t.mock.method(global, 'setTimeout', fn => schedule(fn, 10));
  const session = mock(new Response(new ReadableStream()));
  assert.deepEqual(await fetchBiliFollowing(session), failed);
  assert.equal(session.calls[0].init.signal.aborted, true);
});

test('page limit prevents runaway refreshes with inconsistent server counts', async () => {
  const session = mock({ code: 1 },
    ...Array(16).fill(success({ totalPage: 999, live_count: 999, list: [live(5)] })));
  const result = await fetchBiliFollowing(session);
  assert.equal(result.state, 'ok');
  assert.equal(result.partial, true);
  assert.equal(result.rooms.length, 1);
  assert.ok(session.calls.length <= 16);
});
