// node tests/store-perf.bench.cjs [path/to/reference/src/main/store.js] [rooms] [samples]
// Uses only fresh synthetic profiles. Timings cover the synchronous AppStore call,
// including actual flush + rename for changed writes. IPC and fixture setup are excluded.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { AppStore } = require(process.argv[5] ? path.resolve(process.argv[5]) : '../src/main/store');
const baseline = process.argv[2] ? require(path.resolve(process.argv[2])).AppStore : null;
const count = Number(process.argv[3] || 2000);
const samples = Number(process.argv[4] || 15);
assert.ok(Number.isInteger(count) && count >= 9 && count <= 5000);
assert.ok(Number.isInteger(samples) && samples >= 3 && samples <= 100);

const rooms = Array.from({ length: count }, (_, i) => {
  const n = String(10000 + i);
  const source = i % 2
    ? { platform: 'bilibili', roomKey: n, url: 'https://live.bilibili.com/' + n }
    : { platform: 'youtube', roomKey: 'channel:@channel' + n, url: 'https://www.youtube.com/@channel' + n + '/live' };
  return { id: 'room-' + n, ...source, groupId: 'music', cachedStreamer: '主播 ' + n, cachedTitle: '直播间标题 ' + n };
});
const tiles = rooms.slice(0, 9).map((room, i) => ({
  ...room, id: 'tile-' + i, roomId: room.id, title: room.cachedTitle,
  x: (i % 3) / 3, y: Math.floor(i / 3) / 3, w: 1 / 3, h: 1 / 3
}));
const workspace = { tiles, layoutKind: 'grid', activeAudioTileId: tiles[0].id };
const scenes = Array.from({ length: 60 }, (_, i) => ({
  ...workspace, id: 'scene-' + i, name: '场景 ' + i, createdAt: i
}));
const jobs = {
  'unchanged workspace': store => store.replaceSection('workspace', workspace),
  'changed workspace': (store, i) => store.replaceSection('workspace', { ...workspace, masterVolume: i % 2 ? 0.35 : 0.85 }),
  'changed window bounds': (store, i) => store.update({ settings: { windowBounds: { width: 1280 + i, height: 800 } } }),
  'one room title': (store, i) => {
    const next = rooms.slice();
    next[0] = { ...next[0], cachedTitle: '标题 ' + i };
    store.replaceSection('rooms', next);
  },
  'one scene name': (store, i) => {
    const next = scenes.slice();
    next[0] = { ...next[0], name: '场景编辑 ' + i };
    store.replaceSection('scenes', next);
  }
};
function measure(Store) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laplace-store-benchmark-'));
  try {
    const store = new Store(dir);
    store.update({ rooms, scenes, workspace });
    const bytes = fs.statSync(store.filePath).size;
    const timings = {};
    for (const [label, run] of Object.entries(jobs)) {
      const values = [];
      for (let i = 0; i < samples + 3; i++) {
        const start = performance.now();
        run(store, i);
        const elapsed = performance.now() - start;
        if (i >= 3) values.push(elapsed);
      }
      values.sort((a, b) => a - b);
      timings[label] = values[Math.floor(values.length / 2)];
    }
    const json = fs.readFileSync(store.filePath, 'utf8');
    const backup = fs.readFileSync(store.filePath + '.bak', 'utf8');
    assert.equal(json, JSON.stringify(store.getAll(), null, 2));
    assert.equal(JSON.parse(backup).scenes[0].name, '场景编辑 ' + (samples + 1));
    assert.deepEqual(new Store(dir).getAll(), store.getAll());
    return { bytes, timings, json, backup };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const before = baseline && measure(baseline);
const after = measure(AppStore);
if (before) {
  assert.equal(before.json, after.json);
  assert.equal(before.backup, after.backup);
}
if (process.argv[6]) fs.writeFileSync(process.argv[6], JSON.stringify({
  rooms: count, scenes: scenes.length, tiles: tiles.length, samples, bytes: after.bytes,
  node: process.version, baseline: before?.timings, candidate: after.timings
}, null, 2)+'\n', {flag:'wx'});
console.log({ rooms: count, scenes: scenes.length, tiles: tiles.length, samples, bytes: after.bytes, node: process.version });
console.table(Object.entries(after.timings).map(([action, ms]) => ({
  action,
  ...(before && { baselineMedianMs: +before.timings[action].toFixed(4), speedup: +(before.timings[action] / ms).toFixed(2) }),
  currentMedianMs: +ms.toFixed(4)
})));
