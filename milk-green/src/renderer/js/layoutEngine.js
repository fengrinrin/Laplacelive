import { state, scheduleWorkspaceSave } from './state.js';

const AUTOMATIC = new Set(['smart', 'grid', 'side', 'bottom', 'stage', 'pip']);
const SNAP = 10;
const HISTORY_LIMIT = 32;
const history = [];
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const box = (x, y, w, h) => ({ x, y, w, h });
const rectOf = t => box(t.x, t.y, t.w, t.h);
const area = r => r.w * r.h;
const aspect = t => clamp(Number(t.aspectRatio) || 16 / 9, 0.35, 3.5);
const gap = () => [2, 4, 8].includes(state.workspace.gap) ? state.workspace.gap : 0;
const titleHeight = () => state.workspace.immersiveHeaders || state.runtime.fullscreen ? 0 : 32;

let canvasEl, guidesEl, shieldEl, onRectsUpdated, resizeObserver, cancelGesture;
let lastPlan = '';

export function initLayoutEngine({ canvas, guides, shield, onUpdate }) {
  canvasEl = canvas;
  guidesEl = guides;
  shieldEl = shield;
  onRectsUpdated = onUpdate;
  resizeObserver?.disconnect();
  resizeObserver = new ResizeObserver(() => {
    // Pointer deltas belong to the canvas dimensions at pointer-down.
    cancelGesture?.();
    reflowLayout();
    onRectsUpdated?.();
  });
  resizeObserver.observe(canvas);
}

export function getCanvasSize() {
  const r = canvasEl?.getBoundingClientRect();
  return { width: Math.round(r?.width || 1200), height: Math.round(r?.height || 720) };
}

// Keep both sides of a half-pixel boundary on the same side of floating
// point noise (e.g. 573.4999999999999 and 573.5 after normalisation).
const roundEdge = v => Math.round(v + 1e-7);
function pixels(t, { width, height }) {
  const x = roundEdge(t.x * width);
  const y = roundEdge(t.y * height);
  return box(x, y, roundEdge((t.x + t.w) * width) - x, roundEdge((t.y + t.h) * height) - y);
}

export function tileToPixels(tile) {
  const { x, y, w, h } = pixels(tile, getCanvasSize());
  return { left: x, top: y, w, h };
}

function writeRect(tile, r, { width, height }) {
  Object.assign(tile, box(r.x / width, r.y / height, r.w / width, r.h / height));
}

function position(el, r, size) {
  const pad = Math.min(gap() / 2, Math.max(0, Math.floor((Math.min(r.w, r.h) - 1) / 2)));
  const l = r.x > 0 ? pad : 0;
  const t = r.y > 0 ? pad : 0;
  const right = r.x + r.w < size.width ? pad : 0;
  const bottom = r.y + r.h < size.height ? pad : 0;
  Object.assign(el.style, {
    left: (r.x + l) + 'px', top: (r.y + t) + 'px',
    width: Math.max(1, r.w - l - right) + 'px', height: Math.max(1, r.h - t - bottom) + 'px'
  });
}

function stackOrder(tile) {
  const pip = state.workspace.layoutKind === 'pip';
  const main = tile.id === state.workspace.mainTileId;
  // A custom-positioned PiP window must not disappear when its full-size
  // backdrop receives focus after switching from PiP to free placement.
  const backdrop = pip ? main : tile.w >= 0.999999 && tile.h >= 0.999999 && !tile.pinnedTop;
  const layer = backdrop ? 0 : tile.pinnedTop ? 2 : 1;
  return layer * 100000000 + clamp(Number(tile.z) || 1, 1, 99999999);
}

export function applyTileElementRect(tileEl, tile, size = getCanvasSize()) {
  position(tileEl, pixels(tile, size), size);
  const main = tile.id === state.workspace.mainTileId;
  tileEl.style.zIndex = String(stackOrder(tile));
  tileEl.classList.toggle('pinned-top', Boolean(tile.pinnedTop));
  tileEl.classList.toggle('is-locked', Boolean(tile.locked));
  tileEl.classList.toggle('is-main', main);
  tileEl.classList.toggle('is-pip-window', !main && state.workspace.layoutKind === 'pip');
  tileEl.classList.toggle('focus-zoomed', state.runtime.focusZoomTileId === tile.id);
}

// Candidate layouts are scored by the usable video area, not the area of
// the enclosing webview. Low minimums penalize grids with unusable controls.
function score(rects, tiles, stage = false) {
  let total = 0;
  let smallest = Infinity;
  for (let i = 0; i < rects.length; ++i) {
    const r = rects[i];
    const w = Math.max(1, r.w - gap());
    const h = Math.max(1, r.h - gap() - titleHeight());
    const ratio = aspect(tiles[i]);
    const video = Math.min(w * w / ratio, h * h * ratio);
    const comfort = Math.min(1, w / 184, h / 90);
    const value = video * (0.4 + 0.6 * comfort);
    total += value;
    smallest = Math.min(smallest, value);
  }
  return total * (stage ? 0.87 : 0.78) + smallest * rects.length * (stage ? 0.13 : 0.22);
}

// Equal-height rows or equal-width columns with a balanced last row.
function bands(r, n, count, vertical) {
  const result = [];
  for (let i = 0; i < count; i++) {
    // For an uneven split give the primary tile the larger first cell.
    const cells = Math.floor(n / count) + Number(i >= count - n % count);
    const w = r.w / (vertical ? count : cells);
    const h = r.h / (vertical ? cells : count);
    for (let j = 0; j < cells; j++) {
      result.push(box(r.x + (vertical ? i : j) * w, r.y + (vertical ? j : i) * h, w, h));
    }
  }
  return result;
}

function grid(r, tiles) {
  const n = tiles.length;
  if (!n) return [];
  if (n === 1) return [r];
  let best = null;
  let bestScore = -1;
  const limit = Math.min(n, 2 * Math.ceil(Math.sqrt(n)) + 2);
  for (let count = 1; count <= limit; count++) {
    for (const vertical of [false, true]) {
      const rects = bands(r, n, count, vertical);
      const quality = score(rects, tiles);
      if (quality > bestScore + 0.01) {
        bestScore = quality;
        best = rects;
      }
    }
  }
  return best;
}

function mainWithStrip(r, tiles, side) {
  const rest = tiles.slice(1);
  // Give the strip more space with many rooms, and allow multiple rows.
  const maxShare = clamp(0.71 - 0.024 * (rest.length - 1), 0.54, 0.71);
  const length = side ? r.w : r.h;
  const main = Math.min(maxShare * length, Math.max(length * 0.52, length - (side ? 236 : 154)));
  if (side) {
    return [box(r.x, r.y, main, r.h), ...grid(box(r.x + main, r.y, r.w - main, r.h), rest)];
  }
  return [box(r.x, r.y, r.w, main), ...grid(box(r.x, r.y + main, r.w, r.h - main), rest)];
}

// Six rooms form a 3×3 mosaic with a 2×2 stage. Other counts retain
// the same L-shaped strip and adapt the number of cells in each arm.
function stage(r, tiles) {
  if (tiles.length < 4) return mainWithStrip(r, tiles, r.w / r.h >= 1.3);
  if (tiles.length === 6) {
    const w = r.w / 3, h = r.h / 3;
    return [
      box(r.x, r.y, 2 * w, 2 * h),
      ...bands(box(r.x + 2 * w, r.y, w, 2 * h), 2, 2, false),
      ...bands(box(r.x, r.y + 2 * h, r.w, h), 3, 1, false)
    ];
  }
  const bottomCount = Math.ceil((tiles.length - 1) / 2);
  const rightCount = tiles.length - 1 - bottomCount;
  const w = r.w * clamp(1 - 1 / bottomCount, 0.6, 0.72);
  const h = r.h * clamp(rightCount / (rightCount + 1), 0.58, 0.72);
  return [
    box(r.x, r.y, w, h),
    ...grid(box(r.x + w, r.y, r.w - w, h), tiles.slice(1, 1 + rightCount)),
    ...grid(box(r.x, r.y + h, r.w, r.h - h), tiles.slice(1 + rightCount))
  ];
}

function pictureInPicture(r, tiles) {
  const count = tiles.length - 1;
  const margin = Math.min(12, r.w / 24, r.h / 24);
  const height = r.h - 2 * margin;
  const width = r.w - 2 * margin;
  const target = Math.min(width * 0.45, clamp(width * 0.28, 220, 500));
  const cols = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(height / 138))));
  const rows = Math.ceil(count / cols);
  const w = Math.min(target, width * 0.52 / cols);
  const h = Math.min(height / rows, w / aspect(tiles[1]) + titleHeight());
  const result = [r];
  for (let i = 0; i < count; ++i) {
    result.push(box(
      r.x + r.w - margin - (1 + Math.floor(i / rows)) * w,
      r.y + r.h - margin - (1 + (i % rows)) * h, w, h
    ));
  }
  return result;
}

function plan(r, tiles, kind) {
  if (tiles.length <= 1) return tiles.length ? [r] : [];
  if (kind === 'pip') return pictureInPicture(r, tiles);
  if (kind === 'side' || kind === 'bottom') return mainWithStrip(r, tiles, kind === 'side');
  if (kind === 'stage') return stage(r, tiles);
  const balanced = grid(r, tiles);
  if (kind !== 'smart' || tiles.length === 2) return balanced;
  const options = [balanced, stage(r, tiles), mainWithStrip(r, tiles, true), mainWithStrip(r, tiles, false)];
  return options.reduce((a, b) => score(b, tiles, true) > score(a, tiles, true) * 1.015 ? b : a);
}

function intersects(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// Partition the empty canvas around locked rooms. Try both cuts to avoid
// leaving a very short horizontal sliver beside a tall, narrow vacancy.
function vacancies(r, obstacles, vertical) {
  let spaces = [r];
  for (const b of obstacles) {
    spaces = spaces.flatMap(s => {
      if (!intersects(s, b)) return [s];
      const left = Math.max(s.x, b.x);
      const right = Math.min(s.x + s.w, b.x + b.w);
      const top = Math.max(s.y, b.y);
      const bottom = Math.min(s.y + s.h, b.y + b.h);
      return [
        box(s.x, vertical ? s.y : top, left - s.x, vertical ? s.h : bottom - top),
        box(right, vertical ? s.y : top, s.x + s.w - right, vertical ? s.h : bottom - top),
        box(vertical ? left : s.x, s.y, vertical ? right - left : s.w, top - s.y),
        box(vertical ? left : s.x, bottom, vertical ? right - left : s.w, s.y + s.h - bottom)
      ].filter(p => p.w >= 1 && p.h >= 1);
    });
  }
  return spaces.sort((a, b) => area(b) - area(a));
}

function availableLayout(bounds, movable, blocked, kind) {
  if (!movable.length) return [];
  if (!blocked.length) return plan(bounds, movable, kind);
  let best = [];
  for (const vertical of [true, false]) {
    const spaces = vacancies(bounds, blocked, vertical);
    if (!spaces.length) continue;
    const counts = spaces.map(() => 0);
    for (let n = 0; n < movable.length; n++) {
      let winner = 0;
      for (let i = 1; i < spaces.length; i++) {
        if (area(spaces[i]) / (counts[i] + 1) > area(spaces[winner]) / (counts[winner] + 1)) winner = i;
      }
      counts[winner]++;
    }
    let offset = 0;
    const result = spaces.flatMap((s, i) => {
      const group = movable.slice(offset, offset + counts[i]);
      offset += counts[i];
      return plan(s, group, i === 0 ? kind : 'grid');
    });
    if (!best.length || score(result, movable) > score(best, movable)) best = result;
  }
  return best;
}

function orderedTiles() {
  const ws = state.workspace;
  const main = ws.tiles.find(t => t.id === ws.mainTileId) || ws.tiles[0];
  ws.mainTileId = main?.id ?? null;
  return main ? [main, ...ws.tiles.filter(t => t !== main)] : [];
}

// Called before a full redraw, also on resize, room additions and removals.
// Manual layouts remain untouched, including old workspaces without a kind.
export function reflowLayout() {
  const ws = state.workspace;
  const tiles = orderedTiles();
  if (!AUTOMATIC.has(ws.layoutKind) || !tiles.length) {
    lastPlan = '';
    return;
  }
  const size = getCanvasSize();
  const signature = JSON.stringify([size, ws.layoutKind, gap(), titleHeight(),
    tiles.map(t => [t.id, aspect(t), t.locked ? rectOf(t) : null])]);
  if (signature === lastPlan) return;
  lastPlan = signature;
  const bounds = box(0, 0, size.width, size.height);
  const movable = tiles.filter(t => !t.locked);
  const blocked = tiles.filter(t => t.locked).map(t => pixels(t, size));
  if (ws.layoutKind === 'pip') {
    // Picture-in-picture deliberately overlaps the stage. A locked main
    // keeps its exact position, as do individually locked mini-players.
    const rects = plan(bounds, tiles, 'pip');
    tiles.forEach((t, i) => { if (!t.locked) writeRect(t, rects[i], size); });
    return;
  }
  const kind = tiles[0].locked && ws.layoutKind !== 'smart' ? 'grid' : ws.layoutKind;
  let rects = availableLayout(bounds, movable, blocked, kind);
  // A locked full-canvas room leaves no free area. New rooms should still
  // open as accessible floating windows instead of covering it completely.
  if (movable.length && !rects.length) {
    rects = pictureInPicture(bounds, [tiles.find(t => t.locked), ...movable]).slice(1);
  }
  rects.forEach((r, i) => writeRect(movable[i], r, size));
}

// Keep only coordinates, order and layout choices in undo history. Reverting
// a drag must not reload players or revert volume, labels, modes or mute.
function snapshot() {
  const ws = state.workspace;
  return {
    kind: ws.layoutKind || 'free', main: ws.mainTileId || ws.tiles[0]?.id || null,
    items: ws.tiles.map(t => ({ id: t.id, locked: Boolean(t.locked), ...rectOf(t) }))
  };
}

function compatible(saved) {
  const tiles = state.workspace.tiles;
  return saved && saved.items.length === tiles.length &&
    saved.items.every(r => tiles.some(t => t.id === r.id && Boolean(t.locked) === r.locked));
}

function notify() {
  window.dispatchEvent(new CustomEvent('lw:layout'));
}

function render() {
  lastPlan = '';
  reflowLayout();
  onRectsUpdated?.();
  scheduleWorkspaceSave();
  notify();
}

function commit(before) {
  state.runtime.focusZoomTileId = null;
  if (JSON.stringify(before) !== JSON.stringify(snapshot())) {
    history.push(before);
    if (history.length > HISTORY_LIMIT) history.shift();
  }
  render();
  return true;
}

export function resetLayoutHistory() {
  cancelGesture?.();
  history.length = 0;
  lastPlan = '';
}

export function canUndoLayout() {
  return Boolean(compatible(history[history.length - 1]));
}

export function undoLayout() {
  cancelGesture?.();
  if (!canUndoLayout()) return false;
  const saved = history.pop();
  const ws = state.workspace;
  const refs = new Map(ws.tiles.map(t => [t.id, t]));
  ws.tiles.splice(0, ws.tiles.length, ...saved.items.map(r => {
    const t = refs.get(r.id);
    if (!t.locked) Object.assign(t, rectOf(r));
    return t;
  }));
  ws.layoutKind = saved.kind;
  ws.mainTileId = saved.main;
  state.runtime.focusZoomTileId = null;
  render();
  return true;
}

export function applyLayout(kind = 'smart') {
  if (kind !== 'free' && !AUTOMATIC.has(kind)) return false;
  cancelGesture?.();
  const before = snapshot();
  state.workspace.layoutKind = kind;
  return commit(before);
}

export const applyAutoGrid = () => applyLayout('grid');
export const applyMainPlusSide = () => applyLayout('side');
export const applyMainPlusBottom = () => applyLayout('bottom');

function swap(a, b) {
  if (!a || !b || a === b || a.locked || b.locked) return false;
  const ws = state.workspace;
  const before = snapshot();
  const order = orderedTiles();
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return false;
  [order[i], order[j]] = [order[j], order[i]];
  ws.tiles.splice(0, order.length, ...order);
  ws.mainTileId = order[0].id;
  const old = rectOf(a);
  Object.assign(a, rectOf(b));
  Object.assign(b, old);
  return commit(before);
}

export function setMainTile(id) {
  cancelGesture?.();
  const ws = state.workspace;
  const target = ws.tiles.find(t => t.id === id);
  const main = orderedTiles()[0];
  if (!target || main === target) return false;
  if (AUTOMATIC.has(ws.layoutKind) && !main.locked && !target.locked) return swap(main, target);
  const before = snapshot();
  ws.mainTileId = id;
  return commit(before);
}

export function swapTileWithMain(id) {
  cancelGesture?.();
  const selected = state.workspace.mainTileId;
  const ordered = orderedTiles();
  const target = ordered.find(t => t.id === id);
  const main = selected ? ordered[0] : ordered.reduce((a, t) => !a || area(t) > area(a) ? t : a, null);
  return swap(target, main);
}

export function toggleFocusZoom(id) {
  cancelGesture?.();
  state.runtime.focusZoomTileId = state.runtime.focusZoomTileId === id ? null : id;
  onRectsUpdated?.();
  notify();
}

export function exitFocusZoom() {
  if (cancelGesture) {
    cancelGesture();
    return true;
  }
  if (!state.runtime.focusZoomTileId) return false;
  toggleFocusZoom(state.runtime.focusZoomTileId);
  return true;
}

export function computeNewTileRect(existingTiles, dropPoint = null) {
  const n = existingTiles.length;
  if (dropPoint) return box(clamp(dropPoint.x - 0.23, 0, 0.54), clamp(dropPoint.y - 0.24, 0, 0.52), 0.46, 0.48);
  if (!n || AUTOMATIC.has(state.workspace.layoutKind)) return box(0, 0, 1, 1);
  const first = existingTiles[0];
  if (n === 1 && !first.locked && first.w > 0.9 && first.h > 0.9) {
    const { width, height } = getCanvasSize();
    const side = width / height > 1.54;
    Object.assign(first, box(0, 0, side ? 0.5 : 1, side ? 1 : 0.5));
    return box(side ? 0.5 : 0, side ? 0 : 0.5, first.w, first.h);
  }
  const size = getCanvasSize();
  const free = availableLayout(box(0, 0, size.width, size.height), [{}], existingTiles.map(t => pixels(t, size)), 'grid')[0];
  if (free && free.w >= 160 && free.h >= 100) {
    const room = {};
    writeRect(room, free, size);
    return room;
  }
  const offset = 0.06 + ((n - 1) % 5) * 0.045;
  return box(offset, offset, 0.46, 0.48);
}

// All interaction math runs on geometry captured at pointer-down. Each
// animation frame needs at most one DOM write, even with many webviews.
function snapTarget(values, targets) {
  let delta = SNAP + 1;
  let line = null;
  for (const v of values) {
    for (const t of targets) {
      if (Math.abs(t - v) < Math.abs(delta) && Math.abs(t - v) <= SNAP) {
        delta = t - v;
        line = t;
      }
    }
  }
  return { delta: line === null ? 0 : delta, line };
}

function edges(r) {
  return { x: [r.x, r.x + r.w / 2, r.x + r.w], y: [r.y, r.y + r.h / 2, r.y + r.h] };
}

function constraint(r, dir, dx, dy, bounds, targets) {
  const minW = Math.min(240, r.w);
  const minH = Math.min(150, r.h);
  const move = !dir;
  const west = dir.includes('w');
  const north = dir.includes('n');
  const x = west || move ? r.x + dx : r.x;
  const y = north || move ? r.y + dy : r.y;
  const endX = r.x + r.w + (dir.includes('e') || move ? dx : 0);
  const endY = r.y + r.h + (dir.includes('s') || move ? dy : 0);
  const xs = move ? [x, (x + endX) / 2, endX] : west ? [x] : dir.includes('e') ? [endX] : [];
  const ys = move ? [y, (y + endY) / 2, endY] : north ? [y] : dir.includes('s') ? [endY] : [];
  const sx = snapTarget(xs, targets?.x || []);
  const sy = snapTarget(ys, targets?.y || []);
  let rect;
  if (move) {
    rect = box(clamp(x + sx.delta, 0, bounds.w - r.w), clamp(y + sy.delta, 0, bounds.h - r.h), r.w, r.h);
  } else {
    const left = west ? clamp(x + sx.delta, 0, endX - minW) : x;
    const top = north ? clamp(y + sy.delta, 0, endY - minH) : y;
    const right = west ? endX : clamp(endX + sx.delta, left + minW, bounds.w);
    const bottom = north ? endY : clamp(endY + sy.delta, top + minH, bounds.h);
    rect = box(left, top, right - left, bottom - top);
  }
  const actual = edges(rect);
  return { rect, v: actual.x.includes(sx.line) ? sx.line : null, h: actual.y.includes(sy.line) ? sy.line : null };
}

function dropAction(x, y, bounds, others) {
  const { w, h } = bounds;
  if (x < 0 || x > w || y < 0 || y > h) return null;
  const nearest = Math.min(x, w - x, y, h - y);
  if (nearest <= 22) {
    const vertical = nearest === x || nearest === w - x;
    const first = vertical ? nearest === x : nearest === y;
    const a = box(0, 0, vertical ? w / 2 : w, vertical ? h : h / 2);
    const b = box(w - a.w, h - a.h, a.w, a.h);
    const slot = first ? a : b;
    const rest = first ? b : a;
    const locked = others.filter(o => o.tile.locked).map(o => o.r);
    const movable = others.filter(o => !o.tile.locked).map(o => o.tile);
    if (locked.some(r => intersects(r, slot))) return null;
    const next = availableLayout(rest, movable, locked, 'smart');
    if (next.length !== movable.length) return null;
    return { slot, label: vertical ? (first ? '左侧分屏' : '右侧分屏') : (first ? '上方分屏' : '下方分屏'), next, movable };
  }
  const over = others.find(({ r }) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  if (!over || over.tile.locked) return null;
  const r = over.r;
  if (Math.abs(x - r.x - r.w / 2) > r.w * 0.28 || Math.abs(y - r.y - r.h / 2) > r.h * 0.28) return null;
  return { slot: r, target: over.tile, label: '交换窗口' };
}

function drawGuides(result, action, size) {
  if (!guidesEl) return;
  guidesEl.replaceChildren();
  if (action) {
    const hint = document.createElement('div');
    hint.className = 'lw-drop-preview';
    position(hint, action.slot, size);
    const label = document.createElement('span');
    label.textContent = action.label;
    hint.appendChild(label);
    guidesEl.appendChild(hint);
    return;
  }
  for (const axis of ['v', 'h']) {
    if (result[axis] === null) continue;
    const line = document.createElement('div');
    line.className = 'snap-line ' + axis;
    line.style[axis === 'v' ? 'left' : 'top'] = Math.round(result[axis]) + 'px';
    guidesEl.appendChild(line);
  }
}

function startGesture(tile, tileEl, dir, event, onCommit) {
  if (tile.locked || state.runtime.focusZoomTileId || event.button > 0 || event.isPrimary === false) return;
  cancelGesture?.();
  event.preventDefault();
  event.stopPropagation();
  const ws = state.workspace;
  const before = snapshot();
  const size = getCanvasSize();
  const bounds = box(0, 0, size.width, size.height);
  const canvas = canvasEl.getBoundingClientRect();
  const r = pixels(tile, size);
  const others = ws.tiles.filter(t => t !== tile).sort((a, b) => stackOrder(b) - stackOrder(a))
    .map(t => ({ tile: t, r: pixels(t, size) }));
  const targets = edges(bounds);
  for (const other of others) {
    const lines = edges(other.r);
    targets.x.push(...lines.x);
    targets.y.push(...lines.y);
  }
  const capture = event.currentTarget;
  const id = event.pointerId;
  let latest, pending = 0, moving = false, closed = false;
  const matches = e => e.pointerId === id;

  function calculate(e) {
    const dx = e.clientX - event.clientX;
    const dy = e.clientY - event.clientY;
    const snap = ws.snapEnabled && !e.altKey;
    const action = !dir && snap ? dropAction(e.clientX - canvas.left, e.clientY - canvas.top, bounds, others) : null;
    return { result: constraint(r, dir, dx, dy, bounds, snap ? targets : null), action };
  }

  function preview() {
    pending = 0;
    if (closed) return;
    const { result, action } = calculate(latest);
    if (dir) position(tileEl, result.rect, size);
    else tileEl.style.transform = 'translate(' + (result.rect.x - r.x) + 'px, ' + (result.rect.y - r.y) + 'px)';
    drawGuides(result, action, size);
  }

  function move(e) {
    if (!matches(e)) return;
    if (!moving && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 4) return;
    moving = true;
    tileEl.classList.add('dragging');
    shieldEl?.classList.add('active');
    if (shieldEl) shieldEl.style.cursor = dir ? dir + '-resize' : 'grabbing';
    latest = e;
    if (!pending) pending = window.requestAnimationFrame(preview);
  }

  function finish(e) {
    if (closed || (e && !matches(e))) return;
    closed = true;
    cancelGesture = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', lost);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', key, true);
    capture?.removeEventListener('lostpointercapture', lost);
    if (capture?.hasPointerCapture?.(id)) capture.releasePointerCapture(id);
    if (pending) window.cancelAnimationFrame(pending);
    if (!moving) return;
    tileEl.classList.remove('dragging');
    tileEl.style.transform = '';
    shieldEl?.classList.remove('active');
    guidesEl?.replaceChildren();
    if (!e || !compatible(before) || !ws.tiles.includes(tile)) {
      applyTileElementRect(tileEl, tile);
      return;
    }
    const { result, action } = calculate(e);
    if (action?.target) {
      swap(tile, action.target);
    } else {
      ws.layoutKind = 'free';
      writeRect(tile, action?.slot || result.rect, size);
      action?.next.forEach((next, i) => writeRect(action.movable[i], next, size));
      commit(before);
    }
    onCommit?.();
  }

  function cancel() { finish(null); }
  function lost(e) { if (matches(e)) cancel(); }
  function key(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  }
  cancelGesture = cancel;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', lost);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', key, true);
  capture?.addEventListener('lostpointercapture', lost);
  try { capture?.setPointerCapture?.(id); } catch { /* Already released outside window. */ }
}

export function startTileDrag(tile, tileEl, event, onCommit) {
  startGesture(tile, tileEl, '', event, onCommit);
}

export function startTileResize(tile, tileEl, dir, event, onCommit) {
  startGesture(tile, tileEl, dir, event, onCommit);
}
