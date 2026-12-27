const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Execute the production preload from its public IPC entry points. Fixtures
// implement only the subset of DOM used by message extraction and rendering.
const source = fs.readFileSync(path.join(__dirname, '../src/preload/webviewPreload.js'), 'utf8');
class Element {
  constructor(tag, selectors = []) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.selectors = [tag, ...selectors];
    this.childNodes = [];
    this.observers = new Set();
    this.dataset = {};
    this.style = {};
    const classes = new Set();
    this.classList = { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) };
  }
  matches(query) { return query.split(',').some(q => this.selectors.includes(q.trim())); }
  querySelectorAll(query) {
    return this.childNodes.flatMap(child => child.nodeType !== 1 ? [] :
      [...(child.matches(query) ? [child] : []), ...child.querySelectorAll(query)]);
  }
  querySelector(query) { return this.querySelectorAll(query)[0] || null; }
  get childElementCount() { return this.childNodes.length; }
  appendChild(child) {
    child.parent = this;
    this.childNodes.push(child);
    for (let p = this; p; p = p.parent) {
      for (const ob of p.observers) {
        if (ob.opts.childList && (p === this || ob.opts.subtree)) ob.fn([{addedNodes:[child]}]);
      }
    }
    return child;
  }
  remove() { this.parent.childNodes = this.parent.childNodes.filter(node => node !== this); }
  animate() { return {}; }
  addEventListener() {}
  removeEventListener() {}
}
function page() {
  const doc = new Element('document');
  doc.title = '离线聊天测试';
  doc.head = doc.appendChild(new Element('head'));
  doc.body = doc.appendChild(new Element('body'));
  doc.createElement = tag => new Element(tag);
  doc.getElementById = id => [...doc.head.childNodes, ...doc.body.childNodes].find(el => el.id === id);
  return doc;
}
class Observer {
  constructor(fn) { this.fn = fn; }
  observe(target, opts) { this.target = target; this.opts = opts; target.observers.add(this); }
  disconnect() { this.target?.observers.delete(this); }
}
function incoming(platform, id, text, options = {}) {
  if (platform === 'bilibili') {
    const node = new Element('div', [options.nested ? '.chat-item.danmaku-item' : '.chat-item[data-danmaku]']);
    node.dataset.id = id;
    if (options.nested) node.appendChild(new Element('span', ['.danmaku-content'])).textContent = text;
    else node.dataset.danmaku = text;
    return node;
  }
  const tag = options.paid ? 'yt-live-chat-paid-message-renderer' : 'yt-live-chat-text-message-renderer';
  const node = new Element(tag);
  node.id = id;
  const message = node.appendChild(new Element('span', ['#message']));
  message.appendChild({nodeType:3, textContent:text});
  if (options.emoji) message.appendChild(new Element('img')).alt = options.emoji;
  if (options.paid) node.appendChild(new Element('span', ['#purchase-amount'])).textContent = options.paid;
  return node;
}
function fixture(platform, mode = 'chat') {
  const yt = platform === 'youtube';
  const document = page();
  const iframe = yt && document.body.appendChild(new Element('iframe', ['iframe#chatframe']));
  function newList() {
    const doc = yt ? (iframe.contentDocument = page()) : document;
    return doc.body.appendChild(new Element('div', [yt ? '#items.yt-live-chat-item-list-renderer' : '#chat-history-list']));
  }
  const list = newList();
  const message = (...args) => incoming(platform, ...args);
  list.appendChild(message('history', '已存在的历史消息'));
  const batches = [], hooks = {}, timers = new Map();
  let seq = 0;
  const ipcRenderer = {
    on(name, fn) { hooks[name] = fn; },
    sendToHost(name, payload) { if (name === 'tile-chat') batches.push(structuredClone(payload)); }
  };
  vm.runInNewContext(source, {
    require(name) { assert.equal(name, 'electron'); return {ipcRenderer}; },
    location:{hostname:yt?'www.youtube.com':'live.bilibili.com', protocol:'https:', pathname:yt?'/watch':'/123'},
    document, window:new Element('window'), MutationObserver:Observer,
    performance, innerHeight:720, innerWidth:1280, requestAnimationFrame(){},
    setTimeout(fn, ms) { timers.set(++seq, {fn,ms}); return seq; },
    clearTimeout(id) { timers.delete(id); }
  });
  const send = (name, payload) => hooks[name](null, payload);
  send('lw:config', {mode, chatOpen:true, blockedWords:'广告，Spam\n屏蔽'});
  function run(ms = 200) {
    for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); }
  }
  return {list, newList, batches, send, run, message, document};
}

for (const platform of ['bilibili','youtube']) {
  test(platform + ': incoming messages are filtered, deduplicated and batched', () => {
    const f = fixture(platform);
    assert.equal(f.list.observers.size,1);
    f.list.appendChild(f.message('a','  你好  '));
    f.list.appendChild(f.message('a','重复插入'));
    f.list.appendChild(f.message('b','这是广告'));
    f.list.appendChild(f.message('c','Mixed case SPAM'));
    f.list.appendChild(f.message('d','应该屏蔽'));
    const wrapper = new Element('div');
    wrapper.appendChild(f.message('e','晚上好',{nested:true,paid:'¥10',emoji:'🌙'}));
    f.list.appendChild(wrapper);
    assert.deepEqual(f.batches,[]);
    f.run();
    assert.deepEqual(f.batches,[[{text:'你好',isSuperChat:false},
      platform === 'youtube' ? {text:'[¥10] 晚上好🌙',isSuperChat:true} : {text:'晚上好',isSuperChat:false}]]);
  });

  test(platform + ': original mode detaches observers and discards unflushed chat', () => {
    const f = fixture(platform,'original');
    assert.equal(f.list.observers.size,0);
    f.list.appendChild(f.message('a','原页'));
    f.send('lw:set-mode','chat');
    f.list.appendChild(f.message('b','尚未送达'));
    f.send('lw:set-mode','original');
    assert.equal(f.list.observers.size,0);
    f.list.appendChild(f.message('c','原页新消息'));
    f.run();
    assert.deepEqual(f.batches,[]);
    assert.equal(f.document.getElementById('lw-platform-style'),undefined);
  });

  test(platform + ': closing the chat panel stops pending and subsequent pushes', () => {
    const f = fixture(platform);
    f.list.appendChild(f.message('a','排队中'));
    f.send('lw:danmaku-prefs',{chatOpen:false});
    f.list.appendChild(f.message('b','关闭面板后'));
    f.run();
    assert.deepEqual(f.batches,[]);
    assert.equal(f.list.observers.size,0);
    f.send('lw:danmaku-prefs',{chatOpen:true});
    f.list.appendChild(f.message('c','重新打开'));
    f.run();
    assert.deepEqual(f.batches,[[{text:'重新打开',isSuperChat:false}]]);
  });
}

test('YouTube: bullets survive a closed panel, rebind replaced chatframes, and stop in original mode', () => {
  const f = fixture('youtube','danmaku');
  f.send('lw:danmaku-prefs',{chatOpen:false,opacity:0});
  const next = f.newList();
  f.run(1800);
  assert.equal(f.list.observers.size,0);
  assert.equal(next.observers.size,1);
  next.appendChild(f.message('a','广告'));
  next.appendChild(f.message('b','正常消息'));
  f.run();
  assert.deepEqual(f.batches,[]);
  const layer = f.document.getElementById('lw-yt-danmaku-layer');
  assert.equal(layer.childNodes.length,1);
  assert.equal(layer.childNodes[0].textContent,'正常消息');
  assert.equal(Number(layer.childNodes[0].style.opacity),0);
  f.send('lw:set-mode','original');
  assert.equal(next.observers.size,0);
  assert.equal(f.document.getElementById('lw-yt-danmaku-layer'),undefined);
});
