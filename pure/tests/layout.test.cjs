const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadRenderer } = require('./helpers.cjs');

const rect = t => [t.x, t.y, t.w, t.h];
const EPS = 1e-7;
const overlap = (a, b) => a.left < b.left + b.w && b.left < a.left + a.w &&
  a.top < b.top + b.h && b.top < a.top + a.h;

function target() {
  const listeners = new Map();
  const classes = new Set();
  return {
    style: {}, children: [],
    classList: {
      add(k) { classes.add(k); }, remove(k) { classes.delete(k); },
      toggle(k, v) { if (v) classes.add(k); else classes.delete(k); },
      contains(k) { return classes.has(k); }
    },
    addEventListener(name, cb) { listeners.set(name, cb); },
    removeEventListener(name) { listeners.delete(name); },
    dispatchEvent(event) { listeners.get(event.type)?.(event); },
    appendChild(el) { this.children.push(el); },
    replaceChildren() { this.children.length = 0; },
    requestAnimationFrame(cb) { cb(); return 1; },
    cancelAnimationFrame() {},
    active() { return [...listeners.keys()].filter(k => k !== 'lw:layout'); }
  };
}

async function init(n = 6, width = 1148, height = 820) {
  const window = target();
  const box = { width, height, top: 55, left: 222 };
  const shield = target(), guides = target(), el = target();
  let resize, events = 0;
  const { entry: engine, modules } = await loadRenderer('layoutEngine.js', {
    window, document: { createElement: target },
    ResizeObserver: class { constructor(cb) { resize = cb; } observe() {} }
  });
  const state = modules['state.js'].state;
  const ws = state.workspace;
  ws.tiles = Array.from({ length: n }, (_, i) => ({
    id: String(i + 1), x: i / n, y: 0, w: 1 / n, h: 1, z: i + 1, volume: 1
  }));
  ws.mainTileId = '1';
  ws.activeAudioTileId = String(n);
  window.addEventListener('lw:layout', () => ++events);
  engine.initLayoutEngine({
    canvas: { getBoundingClientRect: () => box }, guides, shield,
    onUpdate: () => engine.reflowLayout()
  });
  const pointer = (x, y, opts) => ({
    pointerId: 1, currentTarget: el, clientX: x + box.left, clientY: y + box.top,
    preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...opts
  });
  const send = (type, x = 0, y = 0, opts = {}) => window.dispatchEvent({ type, ...pointer(x, y, opts) });
  return { engine, state, ws, window, box, shield, guides, el, resize, pointer, send, events: () => events };
}

function verifyCoverage(engine, ws, size) {
  const rects = ws.tiles.map(engine.tileToPixels);
  for (let i = 0; i < rects.length; ++i) {
    const r = rects[i];
    assert.ok(r.left >= 0 && r.top >= 0 && r.w > 0 && r.h > 0);
    assert.ok(r.left + r.w <= size.width && r.top + r.h <= size.height);
    assert.ok(!rects.slice(i + 1).some(b => overlap(r, b)), 'windows overlap');
  }
  assert.equal(rects.reduce((n, r) => n + r.w * r.h, 0), size.width * size.height);
}

test('automatic layouts cover odd, small, wide and vertical canvases, 1–16 rooms', async () => {
  const { engine, ws, box } = await init(16);
  const source = [...ws.tiles];
  for (const [width, height] of [[528, 480], [1147, 819], [2561, 1045], [701, 1201]]) {
    Object.assign(box, { width, height });
    for (let count = 1; count <= 16; count++) {
      ws.tiles = source.slice(0, count);
      for (const kind of ['grid', 'side', 'bottom', 'smart', 'stage']) {
        engine.applyLayout(kind);
        verifyCoverage(engine, ws, box);
      }
      engine.applyLayout('pip');
      assert.deepEqual(rect(ws.tiles[0]), [0, 0, 1, 1]);
      for (const t of ws.tiles.slice(1)) {
        assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.w <= 1 + EPS && t.y + t.h <= 1 + EPS);
        assert.ok(t.w > 0 && t.h > 0);
      }
    }
  }
});

test('stage has one 2×2 primary and five equal satellites at 16:9', async () => {
  const { engine, ws, box } = await init(6, 1920, 1080);
  engine.applyLayout('stage');
  verifyCoverage(engine, ws, box);
  assert.deepEqual({ ...engine.tileToPixels(ws.tiles[0]) }, { left: 0, top: 0, w: 1280, h: 720 });
  for (const t of ws.tiles.slice(1)) {
    assert.ok(Math.abs(t.w - 1 / 3) < EPS && Math.abs(t.h - 1 / 3) < EPS);
  }
});

test('smart grid considers source aspect, headers and canvas resize', async () => {
  const { engine, ws, box, resize } = await init(2, 1000, 820);
  engine.applyLayout('smart');
  assert.equal(ws.tiles[0].h, 0.5);
  ws.tiles.forEach(t => t.aspectRatio = 9 / 16);
  engine.reflowLayout();
  assert.equal(ws.tiles[0].w, 0.5);
  box.width = 450; box.height = 1440;
  resize();
  assert.equal(ws.tiles[0].h, 0.5);
  verifyCoverage(engine, ws, box);
});

test('primary, swap and undo preserve playback object identity and audio settings', async () => {
  const { engine, ws, events } = await init();
  const oldFirst = ws.tiles[0];
  engine.applyLayout('side');
  const before = ws.tiles.map(rect);
  assert.ok(engine.setMainTile('4'));
  assert.equal(ws.mainTileId, '4');
  assert.equal(ws.activeAudioTileId, '6');
  assert.equal(ws.tiles[0].id, '4');
  oldFirst.volume = 0.3;
  assert.ok(engine.canUndoLayout());
  assert.ok(engine.undoLayout());
  assert.equal(ws.tiles[0], oldFirst);
  assert.equal(oldFirst.volume, 0.3);
  assert.deepEqual(ws.tiles.map(rect), before);
  assert.equal(ws.mainTileId, '1');
  assert.equal(events(), 3);
  ws.tiles.pop();
  assert.equal(engine.undoLayout(), false);
  engine.resetLayoutHistory();
  assert.equal(engine.canUndoLayout(), false);
});

test('locked rectangle remains stationary and is avoided by automatic tiling', async () => {
  const { engine, ws, pointer, window, el } = await init(6);
  engine.applyLayout('grid');
  const locked = ws.tiles[1];
  locked.locked = true;
  const original = rect(locked);
  for (const kind of ['stage', 'bottom', 'smart', 'side', 'grid']) {
    engine.applyLayout(kind);
    assert.deepEqual(rect(locked), original);
    const r = engine.tileToPixels(locked);
    assert.ok(!ws.tiles.filter(t => t !== locked).some(t => overlap(r, engine.tileToPixels(t))));
  }
  engine.startTileDrag(locked, el, pointer(30, 15));
  engine.startTileResize(locked, el, 'e', pointer(30, 15));
  assert.deepEqual(window.active(), []);
  assert.equal(engine.swapTileWithMain(locked.id), false);
});

test('a locked full-canvas background still allows a usable floating room', async () => {
  const { engine, ws, el } = await init(2);
  const [main, secondary] = ws.tiles;
  Object.assign(main, { x: 0, y: 0, w: 1, h: 1, locked: true, z: 50000 });
  engine.applyLayout('smart');
  assert.deepEqual(rect(main), [0, 0, 1, 1]);
  assert.ok(secondary.w < 0.5 && secondary.h < 0.5);
  const small = target();
  engine.applyTileElementRect(el, main);
  engine.applyTileElementRect(small, secondary);
  assert.ok(Number(small.style.zIndex) > Number(el.style.zIndex));
});

test('free layout preserves custom placement, respects the selected primary and undo', async () => {
  const { engine, ws } = await init(3);
  const [a, b, c] = ws.tiles;
  const original = ws.tiles.map(rect);
  assert.ok(engine.setMainTile(b.id));
  assert.deepEqual(ws.tiles.map(rect), original);
  assert.ok(engine.swapTileWithMain(c.id));
  assert.deepEqual(rect(c), original[1]);
  assert.deepEqual(rect(b), original[2]);
  assert.deepEqual(rect(a), original[0]);
  assert.equal(ws.mainTileId, c.id);
  assert.ok(engine.undoLayout());
  assert.deepEqual(ws.tiles.map(rect), original);
  assert.equal(ws.mainTileId, b.id);
});

test('pointer drag previews a swap, edge splits into halves, Alt moves freely', async () => {
  const { engine, ws, pointer, send, guides, shield, el, box } = await init(2, 1500, 690);
  const [a, b] = ws.tiles;
  engine.startTileDrag(a, el, pointer(100, 15));
  send('pointermove', 1100, 340);
  assert.equal(guides.children[0].children[0].textContent, '交换窗口');
  assert.equal(a.x, 0);
  send('pointerup', 1100, 340);
  assert.equal(a.x, 0.5);
  assert.equal(ws.mainTileId, b.id);
  assert.equal(shield.classList.contains('active'), false);
  engine.startTileDrag(a, el, pointer(850, 15));
  send('pointermove', 700, 4);
  send('pointerup', 700, 4);
  assert.deepEqual(rect(a), [0, 0, 1, 0.5]);
  verifyCoverage(engine, ws, box);
  engine.startTileDrag(a, el, pointer(400, 15));
  send('pointermove', 400, 88, { altKey: true });
  send('pointerup', 400, 88, { altKey: true });
  assert.equal(engine.tileToPixels(a).top, 73);
  assert.equal(engine.undoLayout(), true);
  assert.deepEqual(rect(a), [0, 0, 1, 0.5]);
});

test('small rooms move without size jump, and snap can be bypassed with Alt', async () => {
  const { engine, ws, pointer, send, el } = await init(1, 1000, 600);
  const t = ws.tiles[0];
  Object.assign(t, { x: 0.1, y: 0.1, w: 0.15, h: 0.2 });
  engine.startTileDrag(t, el, pointer(160, 72));
  send('pointermove', 409, 100);
  send('pointerup', 409, 100);
  assert.equal(engine.tileToPixels(t).left, 350);
  assert.equal(engine.tileToPixels(t).w, 150);
  assert.equal(engine.tileToPixels(t).h, 120);
  engine.startTileDrag(t, el, pointer(410, 100));
  send('pointermove', 404, 100, { altKey: true });
  send('pointerup', 404, 100, { altKey: true });
  assert.equal(engine.tileToPixels(t).left, 344);
  engine.startTileResize(t, el, 'e', pointer(494, 100));
  send('pointermove', 520, 100, { altKey: true });
  send('pointerup', 520, 100, { altKey: true });
  assert.equal(engine.tileToPixels(t).w, 176);
  assert.equal(engine.tileToPixels(t).h, 120);
});

test('blur, cancellation, Escape and lost capture roll back preview and clean listeners', async () => {
  for (const end of ['blur', 'pointercancel', 'keydown', 'lostpointercapture']) {
    const { engine, ws, pointer, send, el, window, guides, shield } = await init(2);
    const t = ws.tiles[0];
    const original = rect(t);
    engine.startTileResize(t, el, 'se', pointer(574, 820));
    send('pointermove', 400, 550);
    assert.ok(shield.classList.contains('active'));
    if (end === 'lostpointercapture') el.dispatchEvent({ type: end, ...pointer(400, 550) });
    else send(end, 400, 550, { key: 'Escape' });
    assert.deepEqual(window.active(), []);
    assert.deepEqual(rect(t), original);
    assert.equal(el.classList.contains('dragging'), false);
    assert.equal(shield.classList.contains('active'), false);
    assert.equal(guides.children.length, 0);
  }
});

test('shared gap, zoom, pinned layer and PiP stay independent of z counter', async () => {
  const { engine, ws, el } = await init(2, 1001, 700);
  const [a, b] = ws.tiles;
  a.z = 5000; b.pinnedTop = true;
  const overlay = target();
  for (const value of [0, 2, 4, 8]) {
    ws.gap = value;
    engine.applyTileElementRect(el, a);
    engine.applyTileElementRect(overlay, b);
    assert.equal(parseInt(overlay.style.left) - parseInt(el.style.width), value);
    assert.ok(Number(overlay.style.zIndex) > Number(el.style.zIndex));
  }
  engine.toggleFocusZoom(a.id);
  engine.applyTileElementRect(el, a);
  assert.ok(el.classList.contains('focus-zoomed'));
  assert.equal(engine.exitFocusZoom(), true);
  a.pinnedTop = true; b.pinnedTop = false;
  engine.applyLayout('pip');
  engine.applyTileElementRect(el, a);
  engine.applyTileElementRect(overlay, b);
  assert.ok(Number(overlay.style.zIndex) > Number(el.style.zIndex));
});
