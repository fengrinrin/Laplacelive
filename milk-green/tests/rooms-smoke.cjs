// Run with Electron. The actual sidebar modules render in an invisible test
// window. All room information and storage are mocked and network is blocked.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'livewall-rooms-qa-')));

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    const local = /^(file:|data:|blob:|about:)/.test(details.url);
    done({ cancel: !local || details.url.endsWith('/js/app.js') });
  });
  const win = new BrowserWindow({
    width: 1220, height: 800, show: false,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false }
  });
  const target=process.argv.find(x=>x.startsWith('--package-dir='));
  const root=target?path.resolve(target.slice(14),'resources/app'):path.resolve(__dirname,'..');
  await win.loadFile(path.join(root,'src/renderer/index.html'));
  const result = await win.webContents.executeJavaScript(`(async () => {
    const { state } = await import('./js/state.js');
    const sidebar = await import('./js/sidebar.js');
    const $ = s => document.querySelector(s);
    const tick = () => new Promise(resolve => setTimeout(resolve, 50));
    const click = async selector => {
      for (let i = 0; i < 50 && !$(selector); i++) await tick();
      const button = $(selector);
      if (!button) throw Error('Missing control: ' + selector + ' after ' + JSON.stringify(checks));
      const dialog = button.closest('dialog');
      const closed = dialog && new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
      button.click();
      if (closed) await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 1000))]);
      await tick();
    };
    window.liveWall = {
      async replaceSection(name, value) { return value; },
      async updateStore(patch) { return patch; },
      async fetchRoomStatus(room) {
        return { state: room.id === 'a' ? 'live' : 'offline', checkedAt: Date.now(), isLive: room.id === 'a' };
      }
    };
    state.groups = [{ id: 'default', name: '默认收藏' }, { id: 'g', name: '关注' }];
    state.rooms = ['a', 'b'].map((id, i) => ({
      id, alias: '测试' + id, roomKey: String(i + 1), platform: 'bilibili', groupId: 'g'
    }));
    sidebar.initSidebar({});
    sidebar.renderGroupPills();
    await sidebar.refreshAllStatuses();
    const checks = {};
    checks.initial = $('.room-card').dataset.roomId === 'a';
    await click('.room-card[data-room-id="b"] .act-pin');
    checks.pinned = $('.room-card').dataset.roomId === 'b';
    await click('[data-filter=live]');
    checks.filtered = document.querySelectorAll('.room-card').length === 1 && $('.room-card').dataset.roomId === 'a';
    await click('[data-filter=all]');
    await click('.room-card .act-more');
    await click('.library-menu .danger');
    checks.removed = state.rooms.length === 1;
    await click('.toast button');
    checks.undo = state.rooms.length === 2;
    await click('.library-group:nth-child(3) .group-pill');
    await click('.library-group-options');
    await click('.library-menu button');
    $('.library-rename input').value = '重点';
    await click('.library-rename [value=save]');
    checks.renamed = state.groups[1].name === '重点';
    await click('.library-group-options');
    await click('.library-menu .danger');
    checks.regroup = state.groups.length === 1 && state.rooms.every(r => r.groupId === 'default');
    await click('.toast button');
    checks.restored = state.groups.length === 2 && state.rooms.every(r => r.groupId === 'g');
    await click('[data-tab=scenes]');
    state.workspace.tiles = [{id:'t',platform:'demo',roomKey:'1',url:'demo:1',demo:true,x:0,y:0,w:1,h:1}];
    $('#scene-name-input').value = '测试布局';
    await click('#btn-save-scene');
    checks.created = state.scenes.length === 1 && state.scenes[0].tiles.length === 1;
    await click('[title=复制场景]');
    checks.copied = state.scenes.length === 2 && state.scenes[0].id !== state.scenes[1].id;
    await click('[title=下移场景]');
    checks.moved = state.scenes[1].name === '测试布局';
    state.workspace.tiles[0].w = 0.5;
    await click('.act-overwrite');
    await click('#confirm-dialog [value=cancel]');
    checks.canceled = state.scenes[0].tiles[0].w === 1;
    await click('.act-overwrite');
    await click('#confirm-dialog [value=ok]');
    checks.overwritten = state.scenes[0].tiles[0].w === 0.5;
    await click('.toast button');
    checks.reverted = state.scenes[0].tiles[0].w === 1;
    const buttonsFit = () => [...document.querySelectorAll('.scene-card-btns')].every(row => {
      const box = row.getBoundingClientRect();
      return row.clientWidth > 0 && row.scrollWidth <= row.clientWidth + 1 &&
        row.children.length === 7 && [...row.children].every(btn => {
          const rect = btn.getBoundingClientRect();
          return rect.width >= 22 && rect.height >= 22 && rect.left >= box.left - 0.5 &&
            rect.right <= box.right + 0.5 && rect.top >= box.top - 0.5 && rect.bottom <= box.bottom + 0.5;
        });
    });
    checks.fits = buttonsFit();
    // Exercise a small display with a vertical scrollbar even on wide CI hosts.
    $('#sidebar').style.transition = 'none';
    $('#scene-list').style.overflowY = 'scroll';
    for (const width of [250, 274, 290]) {
      $('#sidebar').style.setProperty('--sidebar-w', width + 'px');
      const row = $('.scene-card-btns');
      if (!buttonsFit()) throw Error('Scene controls exceed ' + row.clientWidth + 'px at ' + width +
        'px sidebar, measured ' + row.scrollWidth + 'px');
      checks['sceneWidth' + width] = true;
    }
    return checks;
  })()`);
  for (const [name, value] of Object.entries(result)) assert.equal(value, true, name + ' ' + JSON.stringify(result));
  console.log('Sidebar OK', Object.keys(result).join(', '));
}
run().then(() => app.exit(0), err => { console.error(err); app.exit(1); });

