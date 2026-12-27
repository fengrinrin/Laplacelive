'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'youtube-follow');
const manifest = require(path.join(dir, 'manifest.json'));
const script = file => fs.readFileSync(path.join(dir, file), 'utf8');
const page = 'https://www.youtube.com/feed/subscriptions';
const nonce = 'f'.repeat(48);
const sender = { id: 'self', origin: 'https://www.youtube.com', frameId: 0, url: page + '#livewall-v1-30000-' + nonce };
const room = { videoId: '123456789_-', name: '主播', title: '直播标题' };
const message = { type: 'sync-live', rooms: [room] };

function worker(request) {
  let listener;
  const ctx = vm.createContext({
    setTimeout, clearTimeout, AbortController, fetch: request,
    chrome: { runtime: { id: 'self', onMessage: { addListener(fn) { listener = fn; } } } },
    importScripts(file) { vm.runInContext(script(file), ctx); }
  });
  vm.runInContext(script(manifest.background.service_worker), ctx);
  return listener;
}

test('MV3 manifest requests a subscription content script and local network only', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.host_permissions, ['http://127.0.0.1/*']);
  for (const key of ['permissions', 'externally_connectable', 'optional_host_permissions', 'optional_permissions',
    'web_accessible_resources']) assert.equal(key in manifest, false);
  assert.equal(manifest.content_scripts.length, 1);
  const [content] = manifest.content_scripts;
  assert.deepEqual(content.matches, [page]);
  assert.equal(content.all_frames, false);
  assert.equal(content.world, undefined);
  for (const file of content.js) assert.doesNotMatch(script(file), /fetch\(|XMLHttpRequest|innerHTML|\.cookie\b|postMessage|localStorage|console\./);
});

test('content script never touches unrelated pages or child frames', () => {
  const scripts = manifest.content_scripts[0].js.map(script).join('\n');
  for (const href of [page, page + '?test=1', sender.url.replace('www.', 'm.'), sender.url + 'a']) {
    const window = {};
    vm.runInNewContext(scripts, { window, top: window, location: { href } });
  }
  vm.runInNewContext(scripts, { window: {}, top: {}, location: { href: sender.url } });
});

test('worker rejects other senders, frames, origins and malformed launch URLs', () => {
  const listener = worker(() => assert.fail('unexpected fetch'));
  for (const invalid of [
    { frameId: 1 }, { frameId: undefined }, { id: 'other' }, { origin: 'null' }, { url: undefined },
    ...['http://www.youtube.com/feed/subscriptions', page + '?private=1', page + '/', page + '/other',
      page.replace('www.', 'user@www.'), page.replace('.com', '.com.example'), page.replace('.com', '.com:8443')
    ].map(base => ({ url: base + '#livewall-v1-30000-' + nonce })),
    ...['0', '1023', '65536', '02000', '-1234', '30000/path'].map(port => ({ url: sender.url.replace('30000', port) })),
    { url: page }, { url: sender.url.slice(0, -1) }, { url: sender.url + 'f' }, { url: sender.url.replace(nonce, 'A'.repeat(48)) }
  ]) assert.equal(listener(message, { ...sender, ...invalid }), false);
});

test('empty, malformed, oversized and duplicate requests do not reach localhost', () => {
  const listener = worker(() => assert.fail('unexpected fetch'));
  for (const rooms of [[], [null], ['video'], [room, room], Array(201).fill(room),
    [{ ...room, name: '  ' }], [{ ...room, title: {} }], [{ ...room, videoId: 'not a video' }]]) {
    assert.equal(listener({ ...message, rooms }, sender), false);
  }
  assert.equal(listener({ ...message, type: 'arbitrary' }, sender), false);
});

test('worker fixes URL and payload, never includes cookies, extra fields or user-chosen endpoints', async () => {
  for (const port of ['1024', '65535']) {
    let call;
    const listener = worker(async (url, init) => { call = { url, init }; return { status: 200 }; });
    const result = await new Promise(resolve => {
      const hostile = { type: 'sync-live', url: 'https://example.com/', nonce: 'changed',
        rooms: [{ ...room, name: ' 主播\n', extra: true, url: 'https://example.com/' }] };
      assert.equal(listener(hostile, { ...sender, url: sender.url.replace('30000', port) }, resolve), true);
    });
    assert.equal(result.ok, true);
    assert.equal(call.url, 'http://127.0.0.1:' + port + '/livewall/v1/subscriptions');
    const { init } = call;
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(init.body), { nonce, rooms: [room] });
  }
});

test('worker acknowledges only HTTP 200 and reports failures without reflecting their contents', async () => {
  for (const code of [0, 201, 204, 302, 401, 500]) {
    const handler = worker(async () => { if (!code) throw Error('internal'); return { status: code }; });
    const result = await new Promise(resolve => handler(message, sender, resolve));
    assert.equal(JSON.stringify(result), '{"ok":false}');
  }
});
