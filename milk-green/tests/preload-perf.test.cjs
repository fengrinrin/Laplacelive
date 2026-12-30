const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/preload/webviewPreload.js'), 'utf8');

function fixture() {
  const hooks = {}, events = {}, output = [], bullets = [];
  let dirty = false, layouts = 0, badgeReads = 0, now = 0, receive, flush;
  const layer = {
    style:{}, get childElementCount() { return bullets.length; },
    appendChild(bullet) { bullets.push(bullet); dirty = true; },
    remove() { bullets.length = 0; }
  };
  const list = {matches:() => true};
  const chat = {addEventListener(){}, getElementById:() => list, querySelector:() => list};
  const document = {
    title:'fixture', body:{}, addEventListener(){}, querySelectorAll:() => [],
    getElementById:id => id === 'lw-yt-danmaku-layer' ? layer : null,
    querySelector:q => q === 'iframe#chatframe' ? {contentDocument:chat} : null,
    createElement() {
      return {
        style:{},
        get offsetWidth() {
          if (dirty) layouts++;
          dirty = false;
          return this.textContent.length * 10;
        },
        animate(frames, options) { dirty = true; this.duration = options.duration; return {}; }
      };
    }
  };
  const ipcRenderer = {
    on(name, fn) { hooks[name] = fn; },
    sendToHost(name, payload) { if (name === 'tile-chat') output.push(...structuredClone(payload)); }
  };
  vm.runInNewContext(source, {
    require:() => ({ipcRenderer}), location:{hostname:'www.youtube.com',pathname:'/watch'},
    document, window:{addEventListener(name, fn) {events[name] = fn;}}, innerHeight:720, innerWidth:1000,
    MutationObserver:class {constructor(fn) {receive = fn;} observe() {} disconnect() {}},
    performance:{now:() => now}, requestAnimationFrame(){}, clearTimeout(){},
    setTimeout(fn, ms) {if (ms === 200) flush = fn; return ms;}
  });
  hooks['lw:config'](null, {mode:'danmaku', chatOpen:true, blockedWords:'spam'});
  function row(id, text = 'msg-' + id) {
    return {nodeType:1, id, matches:() => true, querySelector(q) {
      if (q === '#message') return {childNodes:[{textContent:text}]};
      if (q.includes('badge')) {badgeReads++; return id === '1';}
      return null;
    }};
  }
  return {
    row, output, bullets, send(...groups) {receive(groups.map(addedNodes => ({addedNodes}))); flush?.();},
    navigate() {events['yt-navigate-finish']();}, advance(ms) {now += ms;},
    metrics() {return {layouts, badgeReads};}
  };
}

test('one layout for a burst, no member lookups beyond free lanes, chat keeps the last 24', () => {
  const f = fixture();
  const rows = Array.from({length:500}, (_, i) => f.row(String(i)));
  f.send([f.row('filtered','sPaM'), ...rows.slice(0,5)], rows.slice(5));
  assert.equal(f.bullets.length,15);
  assert.equal(new Set(f.bullets.map(b => b.style.top)).size,15);
  assert.equal(f.bullets[1].className,'lw-dm-bullet lw-dm-member');
  assert.equal(f.bullets[10].duration,1000 * (1000 + 60 + 16) / 140);
  assert.deepEqual(f.metrics(),{layouts:1,badgeReads:15});
  assert.deepEqual(f.output.map(m => m.text), rows.slice(-24).map(r => 'msg-' + r.id));
  f.send([f.row('full')]);
  assert.equal(f.output.at(-1).text,'msg-full');
  assert.deepEqual(f.metrics(),{layouts:1,badgeReads:15});
  f.advance(710); // (50 + 48) / 140 seconds; 60px messages are still in their lanes.
  f.send(rows.slice(0,15));
  assert.equal(f.bullets.length,25);
  assert.deepEqual(f.metrics(),{layouts:2,badgeReads:25});
});

test('the newest 400 IDs stay deduplicated, expired IDs and IDs after navigation can return', () => {
  const f = fixture();
  f.send(Array.from({length:401}, (_, i) => f.row(String(i))));
  f.output.length = 0;
  f.send([f.row('1'), f.row('400'), f.row('0'), f.row('1')]);
  assert.deepEqual(f.output.map(m => m.text), ['msg-0','msg-1']);
  f.navigate();
  f.send([f.row('400','new page')]);
  assert.equal(f.output.at(-1).text,'new page');
});
