'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppStore, MAX_BACKUP_BYTES } = require('../src/main/store');

const room = {
  id: 'room-42', platform: 'bilibili', roomKey: '42', url: 'https://live.bilibili.com/42',
  alias: '🌿 试试中文', groupId: 'music'
};
const tile = { ...room, id: 'tile-42', roomId: room.id };
const workspace = { tiles: [tile], mainTileId: tile.id, layoutKind: 'smart' };
const scene = { ...workspace, id: 'scene', name: '场景', createdAt: 1 };

function create(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laplace-store-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new AppStore(dir);
  store.update({ rooms: [room], workspace, scenes: [scene] });
  return { dir, store, file: store.filePath };
}
const serialized = data => JSON.stringify(data, null, 2);
const read = file => fs.readFileSync(file, 'utf8');

test('workspace saves reuse untouched sections and keep v2 bytes and prior snapshot exact', t => {
  const { dir, store, file } = create(t);
  const before = store.getAll();
  const write = t.mock.method(fs, 'writeFileSync');
  store.replaceSection('workspace', structuredClone(workspace));
  store.update({ settings: { rail: false } });
  assert.equal(write.mock.callCount(), 0);
  const next = store.update({ workspace: { masterVolume: 0.4 } });
  assert.equal(write.mock.callCount(), 2);
  for (const call of write.mock.calls) assert.equal(call.arguments[2].flush, true);
  for (const key of ['groups', 'rooms', 'settings', 'scenes']) assert.equal(next[key], before[key]);
  assert.equal(read(file), serialized(next));
  assert.equal(read(file + '.bak'), serialized(before));
  assert.deepEqual(new AppStore(dir).getAll(), next);
  const input = structuredClone(next.rooms);
  input[0].alias = '新昵称';
  store.replaceSection('rooms', input);
  input[0].alias = '后续修改';
  assert.equal(store.getAll().rooms[0].alias, '新昵称');
  assert.throws(() => { store.getAll().scenes[0].tiles[0].url = 'invalid'; }, TypeError);
  assert.equal(read(file + '.bak'), serialized(next));
  assert.equal(read(file), serialized(store.getAll()));
});

test('group edits repair references and canonical source reuse cannot hide an invalid edit', t => {
  const { store, file } = create(t);
  store.replaceSection('groups', []);
  assert.equal(store.getAll().rooms[0].groupId, 'default');
  const next = store.update({ rooms: [room], groups: [{ id: 'music', name: '音乐' }] });
  assert.equal(next.rooms[0].groupId, 'music');
  for (const patch of [
    { rooms: [{ ...room, roomKey: '43' }] },
    { rooms: [{ ...room, platform: 'youtube' }] },
    { rooms: [{ ...room, url: 'https://example.invalid/42' }] },
    { rooms: [{ ...room, demo: true }] },
    { workspace: { tiles: [{ ...tile, demo: true }] } },
    { scenes: [{ ...scene, tiles: [{ ...tile, volume: -1 }] }] },
    { groups: [], settings: { customProxy: 'not a proxy' } }
  ]) assert.throws(() => store.update(patch));
  assert.equal(store.getAll(), next);
  assert.equal(read(file), serialized(next));
});

test('failed primary rename leaves snapshot and cached bytes usable for an exact retry', t => {
  const { store, file } = create(t);
  const original = store.getAll();
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === file) throw new Error('simulated write failure');
    rename(from, to);
  });
  const patch = { settings: { rail: true } };
  assert.throws(() => store.update(patch), /simulated write failure/);
  assert.equal(store.getAll(), original);
  assert.equal(read(file), serialized(original));
  mock.mock.restore();
  assert.equal(store.update(patch).settings.rail, true);
  assert.equal(read(file), serialized(store.getAll()));
  assert.equal(read(file + '.bak'), serialized(original));
});

test('unchanged saves still repair missing or damaged data, and import keeps before-import even on a match', t => {
  const { dir, store, file } = create(t);
  const expected = serialized(store.getAll());
  store.importJSON(store.exportJSON());
  assert.equal(read(file + '.before-import'), expected);
  fs.renameSync(file, file + '.moved');
  store.update({});
  assert.equal(read(file), expected);
  fs.writeFileSync(file, 'unreadable');
  const recovered = new AppStore(dir);
  assert.match(recovered.recoveryNotice, /恢复/);
  recovered.replaceSection('workspace', workspace);
  assert.equal(read(file), expected);
  const archived = fs.readdirSync(dir).find(entry => entry.includes('.damaged-'));
  assert.equal(read(path.join(dir, archived)), 'unreadable');
  const write = t.mock.method(fs, 'writeFileSync');
  recovered.update({});
  assert.equal(write.mock.callCount(), 0);
});

test('UTF-8 file size limit still rejects oversized updates before writing either file', t => {
  const { store, file } = create(t);
  const original = store.getAll();
  const title = '界'.repeat(4096);
  const rooms = Array.from({ length: Math.ceil(MAX_BACKUP_BYTES / Buffer.byteLength(title)) },
    (_, i) => ({ ...room, id: 'room-' + i, cachedTitle: title }));
  const write = t.mock.method(fs, 'writeFileSync');
  assert.throws(() => store.replaceSection('rooms', rooms), /16 MB/);
  assert.equal(write.mock.callCount(), 0);
  assert.equal(store.getAll(), original);
  assert.equal(read(file), serialized(original));
});
