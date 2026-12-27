const test = require('node:test');
const assert = require('node:assert/strict');
const { probeAccount } = require('../src/main/authProbe');

function probe(text, options) {
  return probeAccount({ fetch: async () => new Response(text, options) }, 'bilibili');
}

test('account probes only request Bilibili navigation using the player session', async () => {
  const calls = [];
  const ses = { async fetch(url, opts) {
    calls.push({ url, opts, session: this });
    return new Response('');
  } };
  for (const platform of ['bilibili', 'youtube', 'https://example.com', undefined]) {
    assert.equal(await probeAccount(ses, platform), 'unknown');
  }
  assert.deepEqual(calls.map(call => call.url), ['https://api.bilibili.com/x/web-interface/nav']);
  const {opts, session} = calls[0];
  assert.equal(session, ses);
  assert.equal(opts.credentials, 'include');
  assert.equal(opts.cache, 'no-store');
  assert.equal(opts.redirect, 'error');
});

test('Bilibili login requires a successful nav response and boolean login state', async () => {
  const bili = (code, isLogin) => probe(JSON.stringify({ code, data: { isLogin } }));
  assert.equal(await bili(0, true), 'signed-in');
  assert.equal(await bili(0, false), 'signed-out');
  assert.equal(await bili(-101, false), 'signed-out');
  assert.equal(await bili(-101, true), 'unknown');
  assert.equal(await bili(-412, false), 'unknown');
  assert.equal(await bili(0, 'true'), 'unknown');
  assert.equal(await bili(0), 'unknown');
  assert.equal(await probe('<html>Access denied</html>'), 'unknown');
});

test('Bilibili verification handles split and truncated responses', async () => {
  const stream = chunks => new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(Buffer.from(chunk));
      controller.close();
    }
  });
  assert.equal(await probe(stream(['{"code":0,"da','ta":{"isLog','in":true}}'])), 'signed-in');
  assert.equal(await probe(stream(['{"code":0,"da','ta":{"isLog'])), 'unknown');
});

test('errors, oversize responses and non-2xx status do not imply a sign-out', async () => {
  assert.equal(await probe('{"code":-101}', {status:403}), 'unknown');
  assert.equal(await probe(' '.repeat(131072) + '{"code":-101}'), 'unknown');
  assert.equal(await probeAccount({ async fetch() { throw Error('network'); } }, 'bilibili'), 'unknown');
});

test('deadline also covers a response whose body stalls', async t => {
  const schedule = setTimeout;
  t.mock.method(global, 'setTimeout', fn => schedule(fn, 10));
  let signal;
  const ses = { async fetch(_, opts) {
    signal = opts.signal;
    return new Response(new ReadableStream({
      start(controller) {
        signal.addEventListener('abort', () => controller.error(new Error('aborted')));
      }
    }));
  } };
  assert.equal(await probeAccount(ses, 'bilibili'), 'unknown');
  assert.equal(signal.aborted, true);
});
