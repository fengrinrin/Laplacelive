import {
  state, genId, saveRooms, saveGroups, saveScenes, saveSettings, showToast, confirmAction,
  getRoomDisplayName, snapshotWorkspace
} from './state.js';
import {
  openRoomOnCanvas, openRoomsBatch, closeTile, clearAllTiles, restoreTilesFromList,
  updateTileTitleByRoom, handleRoomStatus, watchInBrowser
} from './tileManager.js';
import { icon } from './icons.js';

const byId = id => document.getElementById(id);
const sortNames = { smart: '开播优先', manual: '手动排序', name: '名称排序' };
const sortOrder = () => state.settings.roomSort || 'smart';
let pollTimer = null;
let openEditModalFn;
let openGroupModalFn;
let currentMenu;
let renderTimer;
const cardCache = new WeakMap();
const delivery = new WeakMap();
const roomQueue = [];
let activeRequests = 0;

function textNode(tag, cls, text) {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function onFailure() {
  showToast('保存失败，请检查存储空间与数据格式', 'error');
}

function runAction(action) {
  return Promise.resolve().then(action).catch(onFailure);
}

function actionBtn(symbol, title, cls, action) {
  const btn = document.createElement('button');
  btn.className = cls;
  btn.type = 'button';
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.innerHTML = icon(symbol, 15);
  btn.addEventListener('click', event => {
    event.stopPropagation();
    runAction(() => action(btn));
  });
  return btn;
}

function openMenu(anchor, items) {
  currentMenu?.remove();
  const menu = document.createElement('div');
  currentMenu = menu;
  menu.className = 'library-menu';
  menu.setAttribute('role', 'menu');
  for (const [symbol, label, action, disabled] of items) {
    const button = actionBtn(symbol, label, symbol === 'trash' ? 'danger' : '', () => {
      menu.remove();
      currentMenu = null;
      return action();
    });
    button.setAttribute('role', 'menuitem');
    button.disabled = Boolean(disabled);
    button.append(document.createTextNode(label));
    menu.append(button);
  }
  const rect = anchor.getBoundingClientRect();
  document.body.append(menu);
  menu.style.left = Math.max(6, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 6)) + 'px';
  menu.style.top = Math.max(6, Math.min(rect.bottom + 5, window.innerHeight - menu.offsetHeight - 6)) + 'px';
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      menu.remove();
      currentMenu = null;
      anchor.focus();
      event.stopPropagation();
    }
  });
  menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}

function rename(title, initial, limit, onSave) {
  const dialog = document.createElement('dialog');
  dialog.className = 'library-rename';
  dialog.innerHTML = '<form method="dialog"><h3></h3><input required autocomplete="off"><footer>' +
    '<button class="btn-secondary" value="cancel" formnovalidate>取消</button>' +
    '<button class="btn-primary" value="save">保存</button></footer></form>';
  const input = dialog.querySelector('input');
  dialog.querySelector('h3').textContent = title;
  input.setAttribute('aria-label', title);
  input.maxLength = limit;
  input.value = initial;
  input.addEventListener('input', () => input.setCustomValidity(input.value.trim() ? '' : '请输入名称'));
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      dialog.querySelector('button[value="save"]').click();
    }
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (dialog.returnValue === 'save' && input.value.trim()) runAction(() => onSave(input.value.trim()));
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  input.select();
}

function undoToast(message, run) {
  showToast(message, 'info', 8500, { label: '撤销', run: () => runAction(run) });
}

function currentTile(room) {
  return state.workspace.tiles.find(t => t.platform === room.platform && t.roomKey === room.roomKey);
}

function formatOnline(num) {
  if (!num || num <= 0) return '';
  return num >= 10000 ? (num / 10000).toFixed(1) + '万' : String(num);
}

export function initSidebar({ onOpenEditModal, onOpenGroupModal }) {
  openEditModalFn = onOpenEditModal;
  openGroupModalFn = onOpenGroupModal;
  document.addEventListener('pointerdown', event => {
    if (currentMenu && !currentMenu.contains(event.target)) {
      currentMenu.remove();
      currentMenu = null;
    }
  }, true);
  for (const tab of document.querySelectorAll('.sidebar-tab')) {
    tab.addEventListener('click', () => {
      for (const btn of document.querySelectorAll('.sidebar-tab')) btn.classList.toggle('active', tab === btn);
      for (const panel of document.querySelectorAll('.sidebar-panel')) panel.classList.toggle('active', panel.id === 'tab-' + tab.dataset.tab);
    });
  }
  byId('room-search').addEventListener('input', event => {
    state.runtime.searchQuery = event.target.value.trim().toLowerCase();
    renderRoomList();
  });
  for (const btn of document.querySelectorAll('#platform-filters .filter-pill')) {
    btn.addEventListener('click', () => {
      state.runtime.filterMode = btn.dataset.filter;
      for (const b of document.querySelectorAll('#platform-filters .filter-pill')) b.classList.toggle('active', b === btn);
      renderRoomList();
    });
  }
  byId('btn-add-room').addEventListener('click', () => openEditModalFn?.(null));
  byId('btn-refresh-status').addEventListener('click', () => refreshAllStatuses(true));
  byId('btn-open-all-live').addEventListener('click', () => {
    const live = getFilteredRooms().filter(r => state.runtime.liveStatuses[r.id]?.state === 'live');
    if (!live.length) return showToast('当前列表没有已确认开播的房间，可先刷新状态');
    const added = openRoomsBatch(live);
    showToast(added ? '已打开 ' + added + ' 个直播间' : '这些直播间均已打开', 'success');
  });
  function clearWithUndo() {
    if (!state.workspace.tiles.length) return;
    const previous = snapshotWorkspace();
    clearAllTiles();
    undoToast('已清空画布 · 关闭了 ' + previous.tiles.length + ' 个窗口', async () => {
      if (state.workspace.tiles.length && !(await confirmAction('恢复清屏前的画布',
        '恢复后会替换刚打开的窗口，收藏和场景会保留。', '恢复画布'))) return;
      restoreTilesFromList(previous.tiles, previous);
    });
  }
  byId('quick-clear').addEventListener('click', clearWithUndo);
  byId('btn-clear-canvas').addEventListener('click', async () => {
    if (state.workspace.tiles.length && await confirmAction('清空画布',
      '将关闭所有直播窗口，已保存的场景和收藏会保留。', '清空画布')) clearWithUndo();
  });
  const toolbar = textNode('div', 'library-sort', '');
  const count = textNode('span', 'library-count', '');
  count.id = 'library-count';
  const sort = document.createElement('select');
  sort.id = 'library-sort';
  sort.setAttribute('aria-label', '收藏排序');
  for (const [value, label] of Object.entries(sortNames)) sort.add(new Option(label, value));
  sort.value = sortOrder();
  sort.addEventListener('change', () => runAction(() => chooseSort(sort.value)));
  toolbar.append(count, sort);
  byId('room-list').before(toolbar);

  const sceneName = byId('scene-name-input');
  const save = () => runAction(async () => {
    if (!state.workspace.tiles.length) return showToast('请先打开至少一个直播间', 'error');
    const name = sceneName.value.trim() || '场景 ' + (state.scenes.length + 1);
    const scene = { id: genId('scene'), name, createdAt: Date.now(), ...captureScene() };
    if (!await replaceScenes([scene, ...state.scenes])) return;
    sceneName.value = '';
    byId('scene-list').scrollTop = 0;
    showToast('已保存场景「' + name + '」', 'success');
  });
  byId('btn-save-scene').addEventListener('click', save);
  sceneName.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save(); }
  });

  const canvas = byId('canvas');
  canvas.addEventListener('dragover', event => {
    if (event.dataTransfer.types.includes('application/x-livewall-room')) {
      event.preventDefault();
      canvas.classList.add('drag-over');
    }
  });
  canvas.addEventListener('dragleave', () => canvas.classList.remove('drag-over'));
  canvas.addEventListener('drop', event => {
    canvas.classList.remove('drag-over');
    const id = event.dataTransfer.getData('application/x-livewall-room');
    if (!id) return;
    event.preventDefault();
    const room = state.rooms.find(r => r.id === id);
    if (!room) return;
    const rect = canvas.getBoundingClientRect();
    openRoomOnCanvas(room, { dropPoint: {
      x: (event.clientX - rect.left) / Math.max(1, rect.width),
      y: (event.clientY - rect.top) / Math.max(1, rect.height)
    } });
  });
}

async function deleteGroup(group) {
  const index = state.groups.indexOf(group);
  if (index === -1 || group.id === 'default') return;
  const members = new Set(state.rooms.filter(room => room.groupId === group.id));
  const groups = state.groups.filter(g => g !== group);
  const rooms = state.rooms.map(r => members.has(r) ? { ...r, groupId: 'default' } : r);
  await window.liveWall.updateStore({ groups, rooms });
  for (const r of members) r.groupId = 'default';
  state.groups = groups;
  if (state.runtime.groupFilter === group.id) state.runtime.groupFilter = 'all';
  renderGroupPills();
  renderRoomList();
  undoToast('分组已移除，收藏已转入默认分组', async () => {
    if (state.groups.some(g => g.id === group.id)) return;
    const restored = [...state.groups];
    restored.splice(index, 0, group);
    const restore = r => members.has(r) && r.groupId === 'default';
    const rooms = state.rooms.map(r => restore(r) ? { ...r, groupId: group.id } : r);
    await window.liveWall.updateStore({ groups: restored, rooms });
    for (const r of state.rooms) if (restore(r)) r.groupId = group.id;
    state.groups = restored;
    renderGroupPills();
    renderRoomList();
  });
}

export function renderGroupPills() {
  const root = byId('group-pills');
  if (!root) return;
  if (!state.groups.some(g => g.id === state.runtime.groupFilter)) state.runtime.groupFilter = 'all';
  root.replaceChildren();
  for (const group of [{ id: 'all', name: '全部分组' }, ...state.groups]) {
    const active = group.id === state.runtime.groupFilter;
    const wrap = textNode('div', 'library-group' + (active ? ' active' : ''), '');
    const btn = textNode('button', 'group-pill' + (active ? ' active' : ''), group.name);
    btn.title = group.name;
    btn.onclick = () => {
      state.runtime.groupFilter = group.id;
      renderGroupPills();
      renderRoomList();
    };
    wrap.append(btn);
    if (active && group.id !== 'all') {
      wrap.append(actionBtn('more', '管理分组', 'library-group-options', anchor => openMenu(anchor, [
        ['edit', '重命名分组', () => rename('重命名分组', group.name, 32, async name => {
          const previous = group.name;
          group.name = name;
          try { await saveGroups(); } catch (err) { group.name = previous; throw err; }
          renderGroupPills();
        })],
        ...(group.id === 'default' ? [] : [['trash', '移除分组', () => deleteGroup(group)]])
      ])));
    }
    root.append(wrap);
  }
  const add = actionBtn('plus', '新建分组', 'group-pill library-add-group', () => openGroupModalFn?.());
  add.append(document.createTextNode('分组'));
  root.append(add);
}

async function chooseSort(mode) {
  try { await saveSettings({ roomSort: mode }); }
  finally { byId('library-sort').value = sortOrder(); }
  renderRoomList();
}

export function getFilteredRooms() {
  const { searchQuery, filterMode, groupFilter, liveStatuses } = state.runtime;
  const list = state.rooms.filter(room => {
    const st = liveStatuses[room.id];
    if (filterMode === 'live' && st?.state !== 'live') return false;
    if (['bilibili', 'youtube'].includes(filterMode) && room.platform !== filterMode) return false;
    if (groupFilter !== 'all' && (room.groupId || 'default') !== groupFilter) return false;
    if (!searchQuery) return true;
    return [room.alias, room.displayId, room.roomKey, room.cachedStreamer, room.cachedTitle, st?.streamer, st?.title]
      .filter(Boolean).join(' ').toLowerCase().includes(searchQuery);
  });
  const opened = new Set(state.workspace.tiles.map(t => t.platform + '/' + t.roomKey));
  const score = r => (liveStatuses[r.id]?.state === 'live' ? 2 : 0) + Number(opened.has(r.platform + '/' + r.roomKey));
  return list.sort((a, b) => {
    const byPin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (byPin) return byPin;
    if (sortOrder() === 'smart') return score(b) - score(a);
    if (sortOrder() === 'name') return getRoomDisplayName(a).localeCompare(getRoomDisplayName(b), 'zh-CN', { numeric: true });
    return 0;
  });
}

async function moveRoom(room, other) {
  const a = state.rooms.indexOf(room);
  const b = state.rooms.indexOf(other);
  if (a < 0 || b < 0) return;
  const next = [...state.rooms];
  [next[a], next[b]] = [other, room];
  await window.liveWall.replaceSection('rooms', next);
  state.rooms = next;
  renderRoomList();
}

async function removeRoom(room) {
  const index = state.rooms.indexOf(room);
  if (index < 0) return;
  const name = getRoomDisplayName(room);
  const next = state.rooms.filter(item => item !== room);
  await window.liveWall.replaceSection('rooms', next);
  state.rooms = next;
  delete state.runtime.liveStatuses[room.id];
  renderRoomList();
  undoToast('已移除收藏「' + name + '」', async () => {
    if (state.rooms.some(item => item.id === room.id || (item.platform === room.platform && item.roomKey === room.roomKey))) return;
    if (!state.groups.some(g => g.id === room.groupId)) room.groupId = 'default';
    const list = [...state.rooms];
    list.splice(index, 0, room);
    await window.liveWall.replaceSection('rooms', list);
    state.rooms = list;
    renderRoomList();
    refreshSingleRoomStatus(room);
  });
}

async function toggleRoomFlag(room, prop) {
  room[prop] = !room[prop];
  try { await saveRooms(); } catch (err) { room[prop] = !room[prop]; throw err; }
  renderRoomList();
}

function savedChannel(status) {
  if (!status?.channelId) return;
  return state.rooms.find(r => r.platform === 'youtube' && r.roomKey.startsWith('channel:') &&
    (r.roomKey === 'channel:' + status.channelId ||
      (status.handle && r.roomKey.toLowerCase() === 'channel:' + status.handle.toLowerCase()) ||
      state.runtime.liveStatuses[r.id]?.channelId === status.channelId));
}

export async function saveYouTubeChannel(room) {
  if (room.platform !== 'youtube' || !room.roomKey.startsWith('video:')) return;
  const key = room.roomKey;
  if (!state.runtime.liveStatuses[room.id]?.channelId) await refreshSingleRoomStatus(room);
  if (!state.rooms.includes(room) || key !== room.roomKey) return;
  const status = state.runtime.liveStatuses[room.id];
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(status?.channelId || '') || key !== 'video:' + status.videoId) {
    return showToast('暂时无法确认视频所属频道，请刷新后再试');
  }
  const parsed = await window.liveWall.parseRoomInput('https://www.youtube.com/channel/' + status.channelId + '/live');
  if (!state.rooms.includes(room) || key !== room.roomKey) return;
  if (!parsed?.isChannelLive || parsed.roomKey !== 'channel:' + status.channelId) return showToast('无法识别频道');
  if (savedChannel(status)) return showToast('该主播频道已在收藏中');
  const channel = {
    ...parsed, id: genId('room'), groupId: room.groupId || 'default', alias: '', waitForLive: true,
    defaultMode: room.defaultMode || state.settings.defaultYtMode, cachedTitle: '',
    cachedStreamer: status.streamer || room.cachedStreamer || status.handle || '', cachedAvatar: ''
  };
  state.rooms.unshift(channel);
  try { await saveRooms(); }
  catch (error) {
    state.rooms = state.rooms.filter(r => r !== channel);
    renderRoomList();
    throw error;
  }
  renderRoomList();
  showToast('已收藏主播频道，打开时自动等待开播。原视频已保留', 'success');
  await refreshSingleRoomStatus(channel);
}

function roomMenu(room, anchor) {
  const channelSaved = savedChannel(state.runtime.liveStatuses[room.id]);
  const peers = getFilteredRooms().filter(r => Boolean(r.pinned) === Boolean(room.pinned));
  const index = peers.indexOf(room);
  const ordering = sortOrder() === 'manual';
  openMenu(anchor, [
    ['edit', '编辑房间', () => openEditModalFn?.(room)],
    ...(room.platform==='youtube' ? [
      ['screen','在画布中观看',()=>openRoomOnCanvas(room)],
      ['external','在浏览器另开',()=>watchInBrowser([room])]
    ]:[]),
    ...(room.platform === 'youtube' && room.roomKey.startsWith('video:') ? [
      [channelSaved ? 'check' : 'star', channelSaved ? '已收藏主播频道' : '收藏主播频道', () => saveYouTubeChannel(room), !!channelSaved]
    ] : []),
    ['bell', room.notify ? '关闭开播提醒' : '开启开播提醒', () => toggleRoomFlag(room, 'notify')],
    ['refresh', '刷新此房间', () => refreshSingleRoomStatus(room)],
    ...(ordering ? [
      ['up', '上移', () => moveRoom(room, peers[index - 1]), index < 1],
      ['down', '下移', () => moveRoom(room, peers[index + 1]), index >= peers.length - 1]
    ] : [['grip', '切换到手动排序', () => chooseSort('manual')]]),
    ['trash', '移除收藏', () => removeRoom(room)]
  ]);
}

function roomCard(room, st, tile) {
  const name = getRoomDisplayName(room);
  const avatar = st?.avatar || room.cachedAvatar;
  const live = st?.state === 'live';
  const title = st?.broadcastState === 'offline' && room.isChannelLive ? st.handle || '主播频道' :
    st?.title || room.cachedTitle || room.displayId || room.roomKey;
  const stamp = JSON.stringify([name, title, room.platform, room.roomKey, room.pinned, room.notify, avatar,
    st?.state, st?.broadcastState, st?.online, tile?.id, st?.error]);
  const checked = st?.lastSuccessAt ? '上次确认 ' + new Date(st.lastSuccessAt).toLocaleTimeString() : '';
  const hint = [name, title, st?.error, checked, '点击打开，或拖到画布'].filter(Boolean).join('\n');
  const cached = cardCache.get(room);
  if (cached?.stamp === stamp) {
    if (cached.el.title !== hint) cached.el.title = hint;
    return cached.el;
  }
  const card = textNode('div', 'room-card' + (live ? ' is-live' : '') + (tile ? ' is-open' : ''), '');
  card.dataset.roomId = room.id;
  card.draggable = true;
  card.tabIndex = 0;
  card.title = hint;
  const avatarEl = textNode('div', 'room-avatar', Array.from(name)[0].toUpperCase());
  if (avatar) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = '';
    img.draggable = false;
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => { avatarEl.textContent = Array.from(name)[0].toUpperCase(); };
    img.src = avatar;
    avatarEl.replaceChildren(img);
  }
  const meta = textNode('div', 'room-meta', '');
  const top = textNode('div', 'room-top-line', '');
  const bili = room.platform === 'bilibili';
  top.append(textNode('span', bili ? 'badge-bili' : 'badge-yt', bili ? 'B站' : 'YT'), textNode('span', 'room-name', name));
  if (room.pinned) top.insertAdjacentHTML('beforeend', icon('pin', 12));
  if (room.notify) top.insertAdjacentHTML('beforeend', icon('bell', 12));
  const badges = textNode('div', 'room-badges-line', '');
  if (live) {
    badges.append(textNode('span', 'badge-live', '直播中'));
    if (st.online > 0) badges.append(textNode('span', 'library-viewers', formatOnline(st.online)));
  } else {
    const label = !st ? '待检测' : st.state === 'unknown' ? '状态未知' :
      ({ upcoming: '直播预告', replay: '直播回放', video: '普通视频' })[st.broadcastState] || '未开播';
    badges.append(textNode('span', 'library-state ' + (st?.state || ''), label));
  }
  if (tile) badges.append(textNode('span', 'badge-open', '已打开'));
  meta.append(top, textNode('div', 'room-sub', title), badges);
  const actions = textNode('div', 'room-card-actions', '');
  if (tile) actions.append(actionBtn('stop', '从画布关闭', 'mini-act-btn act-close', () => closeTile(tile.id)));
  actions.append(
    actionBtn('pin', room.pinned ? '取消置顶' : '置顶收藏', 'mini-act-btn act-pin' + (room.pinned ? ' active' : ''), () => toggleRoomFlag(room, 'pinned')),
    actionBtn('edit', '编辑房间', 'mini-act-btn act-edit', () => openEditModalFn?.(room)),
    actionBtn('more', '管理收藏', 'mini-act-btn act-more', btn => roomMenu(room, btn))
  );
  card.append(avatarEl, meta, actions);
  card.addEventListener('dragstart', event => {
    event.dataTransfer.setData('application/x-livewall-room', room.id);
    event.dataTransfer.effectAllowed = 'copy';
  });
  card.addEventListener('click', event => {
    if (!event.target.closest('.room-card-actions')) openRoomOnCanvas(room);
  });
  card.addEventListener('keydown', event => {
    if (event.target === card && event.key === 'Enter') openRoomOnCanvas(room);
  });
  card.addEventListener('contextmenu', event => {
    event.preventDefault();
    roomMenu(room, card);
  });
  cardCache.set(room, { stamp, el: card });
  return card;
}

export function renderRoomList() {
  window.dispatchEvent(new CustomEvent('lw:rooms'));
  const root = byId('room-list');
  if (!root) return;
  const list = getFilteredRooms();
  const count = byId('library-count');
  const toolbar = byId('library-sort')?.parentElement;
  if (toolbar) toolbar.hidden = !state.rooms.length;
  if (count) count.textContent = '显示 ' + list.length + ' / ' + state.rooms.length + ' 个收藏';
  if (!list.length) {
    const empty = textNode('div', 'list-empty library-empty', '');
    if (state.rooms.length) empty.append(textNode('span', '', '没有匹配的直播间'));
    else {
      empty.innerHTML = icon('star', 23);
      empty.append(textNode('strong', '', '还没有收藏'), textNode('span', '', '在顶部输入房间号或直播链接，打开后自动收藏。'));
    }
    root.replaceChildren(empty);
    return;
  }
  // Preserve nodes under the pointer when a different room's status arrives.
  let cursor = root.firstChild;
  for (const room of list) {
    const card = roomCard(room, state.runtime.liveStatuses[room.id], currentTile(room));
    if (card === cursor) cursor = cursor.nextSibling;
    else root.insertBefore(card, cursor);
  }
  while (cursor) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
}

export function captureScene() {
  const ws = snapshotWorkspace();
  const output = {};
  for (const key of ['tiles', 'audioMode', 'activeAudioTileId', 'previousAudioMode', 'audioLocked',
    'masterVolume', 'secondaryVolume', 'mainTileId', 'layoutKind', 'gap']) output[key] = ws[key];
  return output;
}

async function replaceScenes(next) {
  const previous = state.scenes;
  state.scenes = next;
  try { await saveScenes(); }
  catch {
    if (state.scenes === next) state.scenes = previous;
    onFailure();
    return false;
  }
  renderSceneList();
  return true;
}

async function moveScene(scene, offset) {
  const next = [...state.scenes];
  const i = next.indexOf(scene);
  if (i < 0 || !next[i + offset]) return;
  [next[i], next[i + offset]] = [next[i + offset], next[i]];
  await replaceScenes(next);
}

async function overwriteScene(scene) {
  if (!state.workspace.tiles.length) return showToast('请先打开直播间', 'error');
  const saved = captureScene();
  if (!await confirmAction('覆盖场景「' + scene.name + '」',
    '用当前 ' + saved.tiles.length + ' 个窗口及声音设置替换原有 ' + scene.tiles.length + ' 个窗口。', '确认覆盖')) return;
  if (!state.scenes.includes(scene)) return;
  const updated = { ...scene, ...saved };
  if (!await replaceScenes(state.scenes.map(s => s === scene ? updated : s))) return;
  undoToast('场景已更新', () => replaceScenes(state.scenes.map(s => s === updated ? scene : s)));
}

async function removeScene(scene) {
  const index = state.scenes.indexOf(scene);
  if (index < 0 || !await replaceScenes(state.scenes.filter(s => s !== scene))) return;
  undoToast('已移除场景「' + scene.name + '」', () => {
    if (state.scenes.some(item => item.id === scene.id)) return;
    const next = [...state.scenes];
    next.splice(index, 0, scene);
    return replaceScenes(next);
  });
}

export function renderSceneList() {
  const root = byId('scene-list');
  if (!root) return;
  root.replaceChildren();
  if (!state.scenes.length) {
    const empty = textNode('div', 'list-empty library-empty', '');
    empty.innerHTML = icon('layers', 24);
    empty.append(textNode('strong', '', '还没有场景'), textNode('span', '', '排好窗口后保存场景，下次即可一键加载。'));
    root.append(empty);
    return;
  }
  const labels = { all: '全部出声', mix: '主次混音', muted: '全静音', solo: '点谁听谁' };
  for (const [index, scene] of state.scenes.entries()) {
    const card = textNode('div', 'scene-card', '');
    const head = textNode('div', 'scene-card-top', '');
    head.append(textNode('span', 'scene-name', scene.name),
      textNode('span', 'scene-meta', scene.tiles.length + ' 窗 · ' + (labels[scene.audioMode] || labels.solo)));
    const apply = () => {
      restoreTilesFromList(scene.tiles, scene);
      showToast('已切换场景「' + scene.name + '」', 'success');
    };
    const preview = textNode('button', 'scene-minimap', '');
    preview.title = '加载「' + scene.name + '」';
    preview.setAttribute('aria-label', preview.title);
    preview.onclick = apply;
    for (const tile of scene.tiles) {
      const badge = tile.platform === 'bilibili' ? 'bili' : tile.platform === 'demo' ? 'demo' : 'yt';
      const box = textNode('span', 'scene-minimap-tile ' + badge, '');
      Object.assign(box.style, {
        left: tile.x * 100 + '%', top: tile.y * 100 + '%',
        width: tile.w * 100 + '%', height: tile.h * 100 + '%', zIndex: tile.pinnedTop ? 100000 : tile.z
      });
      box.title = tile.title || tile.roomKey;
      if (scene.activeAudioTileId === tile.id && scene.audioMode !== 'muted') box.innerHTML = icon('volume', 12);
      preview.append(box);
    }
    const actions = textNode('div', 'scene-card-btns', '');
    const load = textNode('button', 'subtle-action-btn act-apply', '加载');
    load.onclick = apply;
    const overwrite = textNode('button', 'subtle-action-btn act-overwrite', '覆盖');
    overwrite.onclick = () => runAction(() => overwriteScene(scene));
    const up = actionBtn('up', '上移场景', 'mini-act-btn', () => moveScene(scene, -1));
    up.disabled = index === 0;
    const down = actionBtn('down', '下移场景', 'mini-act-btn', () => moveScene(scene, 1));
    down.disabled = index === state.scenes.length - 1;
    actions.append(load, overwrite, up, down,
      actionBtn('edit', '重命名场景', 'mini-act-btn', () =>
        rename('重命名场景', scene.name, 60, name => replaceScenes(state.scenes.map(s => s === scene ? { ...s, name } : s)))) ,
      actionBtn('copy', '复制场景', 'mini-act-btn', () => {
        const next = [...state.scenes];
        const copy = { ...structuredClone(scene), id: genId('scene'), createdAt: Date.now(), name: scene.name.slice(0, 55) + ' 副本' };
        next.splice(next.indexOf(scene) + 1, 0, copy);
        return replaceScenes(next);
      }),
      actionBtn('trash', '移除场景', 'mini-act-btn del act-del', () => removeScene(scene)));
    card.append(head, preview, actions);
    root.append(card);
  }
}

// Single and batch checks use the same queue so bulk imports cannot bypass the limit.
function pumpQueue() {
  while (activeRequests < 4 && roomQueue.length) {
    const { execute, resolve, reject } = roomQueue.shift();
    activeRequests++;
    execute().then(resolve, reject).finally(() => { activeRequests--; pumpQueue(); });
  }
}

function enqueue(execute, urgent) {
  return new Promise((resolve, reject) => {
    roomQueue[urgent ? 'unshift' : 'push']({ execute, resolve, reject });
    pumpQueue();
  });
}

function queueRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    renderRoomList();
  }, 100);
}

async function refreshRoom(room, urgent) {
  const request = { key: room.roomKey, platform: room.platform };
  const pending = delivery.get(room);
  if (pending && pending.key === room.roomKey && pending.platform === room.platform) return pending.promise;
  const valid = () => state.rooms.includes(room) && request.key === room.roomKey &&
    request.platform === room.platform && delivery.get(room) === request;
  delivery.set(room, request);
  request.promise = enqueue(async () => {
    if (!valid()) return false;
    let status;
    try { status = await window.liveWall.fetchRoomStatus(room); } catch { /* render an unknown state */ }
    if (!valid()) return false;
    if (!status || !['live', 'offline', 'unknown'].includes(status.state)) {
      status = { state: 'unknown', isLive: null, checkedAt: Date.now(), error: '检测失败' };
    }
    const previous = state.runtime.liveStatuses[room.id];
    const lastKnown = previous?.lastKnown || previous?.state;
    const success = status.state !== 'unknown';
    const next = {
      ...status, lastKnown: success ? status.state : lastKnown,
      lastSuccessAt: success ? status.checkedAt : previous?.lastSuccessAt
    };
    state.runtime.liveStatuses[room.id] = next;
    let changed = false;
    for (const [field, key] of [['streamer', 'cachedStreamer'], ['title', 'cachedTitle'], ['avatar', 'cachedAvatar']]) {
      if (next[field] && next[field] !== room[key]) {
        room[key] = next[field];
        changed = true;
      }
    }
    updateTileTitleByRoom(room);
    handleRoomStatus(room, next);
    if (room.notify && lastKnown === 'offline' && next.state === 'live') {
      showToast(getRoomDisplayName(room) + ' 开播了', 'success', 10000,
        { label: '观看', run: () => { if (state.rooms.includes(room)) openRoomOnCanvas(room); } });
    }
    queueRender();
    return changed;
  }, urgent);
  try { return await request.promise; }
  finally { if (delivery.get(room) === request) delivery.delete(room); }
}

export async function refreshSingleRoomStatus(room) {
  try {
    if (await refreshRoom(room, true)) await saveRooms();
    renderRoomList();
  } catch { onFailure(); }
}

let activeBatch;
export async function refreshAllStatuses(notify = false) {
  const rooms = state.rooms;
  if (!rooms.length) {
    if (notify) showToast('请先添加收藏');
    return;
  }
  if (activeBatch === rooms) {
    if (notify) showToast('正在刷新开播状态');
    return;
  }
  activeBatch = rooms;
  state.runtime.isRefreshingStatuses = true;
  const btn = byId('btn-refresh-status');
  btn?.classList.add('spinning');
  try {
    const dirty = await Promise.all(rooms.map(room => refreshRoom(room, false)));
    if (dirty.some(Boolean)) await saveRooms();
    if (activeBatch !== rooms) return;
    renderRoomList();
    if (notify) {
      const statuses = state.rooms.map(r => state.runtime.liveStatuses[r.id]);
      const live = statuses.filter(st => st?.state === 'live').length;
      const unknown = statuses.filter(st => !st || st.state === 'unknown').length;
      showToast('已确认开播 ' + live + ' 个' + (unknown ? '，另有 ' + unknown + ' 个暂时无法确认' : ''),
        unknown ? 'info' : 'success', 3200);
    }
  } catch { if (notify) showToast('部分房间未能刷新，请重试', 'error'); }
  finally {
    if (activeBatch === rooms) {
      activeBatch = null;
      state.runtime.isRefreshingStatuses = false;
      btn?.classList.remove('spinning');
    }
  }
}

export function restartStatusPolling() {
  clearInterval(pollTimer);
  const seconds = Number(state.settings.pollIntervalSec || 0);
  if (seconds > 0) pollTimer = setInterval(() => refreshAllStatuses(false), seconds * 1000);
}
