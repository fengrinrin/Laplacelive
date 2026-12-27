const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppStore } = require('../src/main/store');

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-florist-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// App 2.1 used schema v2, without either florist preference.
const source = { platform: 'bilibili', roomKey: '42', url: 'https://live.bilibili.com/42' };
const tile = { ...source, id: 'tile-42', roomId: 'room-42', locked: true };
const legacyJSON = JSON.stringify({
  version: 2,
  groups: [{ id: 'default', name: '常用收藏' }],
  rooms: [{ ...source, id: tile.roomId, alias: '测试房间', pinned: true }],
  scenes: [{ id: 'scene-1', name: '测试场景', createdAt: 123, tiles: [tile], mainTileId: tile.id }],
  workspace: { tiles: [tile], activeAudioTileId: tile.id, masterVolume: 0.45 },
  settings: { pollIntervalSec: 120, rail: true, youtubeBrowser: 'system' }
});
const night = { floristDay: 'sun', floristTheme: 'night' };

test('loading a 2.1 profile keeps rooms, scenes, canvas and settings and defaults both looks to day', t => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, 'livewall-data.json'), legacyJSON);
  const store = new AppStore(dir);
  const old = structuredClone(store.getAll());
  assert.equal(store.recoveryNotice, '');
  assert.equal(old.rooms[0].alias, '测试房间');
  assert.equal(old.rooms[0].pinned, true);
  assert.equal(old.scenes[0].name, '测试场景');
  assert.equal(old.scenes[0].tiles[0].roomId, old.rooms[0].id);
  assert.equal(old.scenes[0].mainTileId, tile.id);
  assert.equal(old.workspace.activeAudioTileId, tile.id);
  assert.equal(old.workspace.masterVolume, 0.45);
  assert.equal(old.settings.pollIntervalSec, 120);
  assert.equal(old.settings.rail, true);
  assert.equal(old.settings.youtubeBrowser, 'system');
  assert.equal(old.settings.floristTheme, 'day');
  assert.equal(old.settings.floristDay, 'day');

  store.update({ settings: { floristDay: 'sun' } });
  store.update({ settings: { floristTheme: 'night' } });
  assert.deepEqual(new AppStore(dir).getAll(), { ...old, settings: { ...old.settings, ...night } });
});

test('2.1 imports retain existing looks and new exports restore both in a fresh profile', t => {
  const store = new AppStore(scratch(t));
  store.update({ settings: night });
  const expected = store.importJSON(legacyJSON);
  assert.equal(expected.settings.floristTheme, 'night');
  assert.equal(expected.settings.floristDay, 'sun');
  assert.equal(expected.settings.pollIntervalSec, 120);
  const backup = store.exportJSON();
  const dir = scratch(t);
  const restored = new AppStore(dir);
  assert.deepEqual(restored.previewImport(backup), expected);
  restored.importJSON(backup);
  assert.deepEqual(new AppStore(dir).getAll(), expected);
});

test('invalid florist values cannot overwrite memory or disk through updates or imports', t => {
  const store = new AppStore(scratch(t));
  const before = structuredClone(store.update({ settings: night }));
  const disk = fs.readFileSync(store.filePath, 'utf8');
  for (const [patch, error] of [
    [{ floristTheme: 'sun' }, /花房主题/], [{ floristTheme: null }, /花房主题/],
    [{ floristDay: 'night' }, /日间画面/], [{ floristDay: true }, /日间画面/]
  ]) {
    assert.throws(() => store.update({ settings: patch }), error);
    const invalid = JSON.stringify({ ...before, settings: { ...before.settings, ...patch } });
    assert.throws(() => store.importJSON(invalid), error);
  }
  assert.deepEqual(store.getAll(), before);
  assert.equal(fs.readFileSync(store.filePath, 'utf8'), disk);
});
