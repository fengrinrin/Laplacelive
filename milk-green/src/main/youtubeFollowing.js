'use strict';

// An explicit, single-use handoff from the companion extension. Never open
// a browser at startup, read browser storage, or return a list over HTTP.
const http = require('node:http');
const { randomBytes, randomInt } = require('node:crypto');
const LIMIT = 512 * 1024;
const FEED = 'https://www.youtube.com/feed/subscriptions';
const clean = (v, max) => typeof v === 'string'
  ? v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max) : '';

function liveRows(input) {
  if (!Array.isArray(input) || !input.length || input.length > 200) return null;
  const rooms = new Map();
  for (const row of input) {
    const id = row?.videoId;
    if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) return null;
    const name = clean(row.name, 100), title = clean(row.title, 200);
    if (!name && !title) return null;
    rooms.set(id, { platform: 'youtube', name: name || title, title,
      url: 'https://www.youtube.com/watch?v=' + id });
  }
  return [...rooms.values()];
}

function createSubscriptionSync(open, timeout = 120000) {
  let pending;
  function cancel() { pending?.({state:'cancelled'}); }
  function start(browser) {
    if (pending) return Promise.resolve({state:'busy'});
    const nonce = randomBytes(24).toString('hex');
    return new Promise(resolve => {
      let port;
      const server = http.createServer({maxHeaderSize:8192, requestTimeout:7000, headersTimeout:5000});
      function done(result) {
        if (pending !== done) return;
        pending = null;
        clearTimeout(timer);
        server.close();
        if (result.state !== 'ok') server.closeAllConnections();
        resolve(result);
      }
      pending = done;
      const timer = setTimeout(() => done({state:'timeout'}), timeout);
      // Some computers allocate ephemeral ports from a range containing
      // ports which browsers reject. Use the dynamic/private range explicitly.
      let attempts=0;
      function bindLoopback() {
        if(pending!==done)return;
        attempts++;
        server.listen(randomInt(49152,65536),'127.0.0.1');
      }
      server.on('error', error => {
        if(!server.listening && attempts<16 && ['EADDRINUSE','EACCES'].includes(error.code)){
          setImmediate(bindLoopback);
        }else done({state:'error'});
      });
      server.maxConnections = 5;
      server.setTimeout(7500, socket => socket.destroy());
      server.on('request', (req,res) => {
        const reply = code => {
          res.writeHead(code, {'Cache-Control':'no-store','Connection':'close'});
          res.end();
        };
        if (req.method !== 'POST' || req.url !== '/livewall/v1/subscriptions' ||
            req.headers.host !== '127.0.0.1:' + port ||
            !/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin || '') ||
            !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return reply(403);
        if (Number(req.headers['content-length']) > LIMIT) return reply(413);
        const chunks = [];
        let bytes = 0;
        req.on('error', () => res.destroy());
        req.on('data', chunk => {
          bytes += chunk.length;
          if (bytes <= LIMIT) chunks.push(chunk);
          else if (!res.writableEnded) reply(413);
        });
        req.on('end', () => {
          if (res.writableEnded) return;
          if (pending !== done) return reply(410);
          let data;
          try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
          catch { return reply(400); }
          if (data?.nonce !== nonce) return reply(403);
          const rooms = liveRows(data.rooms);
          if (!rooms) return reply(400);
          reply(200);
          done({state:'ok',rooms});
        });
      });
      server.once('listening', async () => {
        if (pending !== done) { server.close(); return; }
        port = server.address().port;
        try {
          await open(browser, FEED + '#livewall-v1-' + port + '-' + nonce);
        } catch { done({state:'error'}); }
      });
      bindLoopback();
    });
  }
  return {start,cancel};
}
module.exports = {createSubscriptionSync,liveRows};
