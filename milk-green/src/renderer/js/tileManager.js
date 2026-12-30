import { state, genId, saveRooms, scheduleWorkspaceSave, showToast, getRoomDisplayName } from './state.js';
import { bindAudioControllers, effectiveVolume, isTileAudible, syncAllAudio, onTileInteract, toggleTileMute, setTileVolume } from './audioEngine.js';
import {
  startTileDrag, startTileResize, applyTileElementRect, computeNewTileRect, getCanvasSize,
  swapTileWithMain, toggleFocusZoom, reflowLayout, resetLayoutHistory, setMainTile, applyAutoGrid
} from './layoutEngine.js';
import { icon } from './icons.js';

const modes = { danmaku: '弹幕', chat: '侧聊', pure: '纯画', original: '原页' };
const modeOrder = Object.keys(modes);
const MAX_TILES = 100; // Matches the workspace store limit.
const RETRY_DELAYS = [3000, 10000, 30000];
const NETWORK_FAILURES = new Set([-7,-21,-100,-101,-102,-103,-104,-105,-106,-109,-118,-130]);
const playbackLabels = {
  waiting: '等待开播', queued: '排队载入', loading: '正在连接直播间',
  'first-frame': '正在等待视频首帧', buffering: '正在缓冲', paused: '已暂停',
  failed: '载入失败', ended: '直播已结束', playing: '播放中'
};
const mediaStatuses = new Set(['first-frame', 'buffering', 'paused', 'playing', 'failed', 'ended']);
const mediaIssues = new Map([
  ['restricted','平台要求登录或验证，请切换原页查看'],
  ['unavailable','此视频暂不可用，请切换原页查看'],
  ['upcoming','直播尚未开始'], ['ended','直播已结束'],
  ['network','视频连接中断'], ['decode','视频解码中断'], ['player','播放器暂时出错']
]);
function blocksRecovery(tile, report) {
  if (report?.state !== 'offline') return false;
  // Playing an archived broadcast is intentional. Its "not live" state
  // says nothing about whether the media can resume after a network fault.
  if (tile.platform === 'youtube' && tile.roomKey.startsWith('video:')) {
    return report.broadcastState === 'upcoming' || report.broadcastState === 'offline';
  }
  return true;
}
const controllers = new Map();
const queued = new Set();
const loading = new Set();
let tilesLayerEl;
let emptyStateEl;
let onTilesChangedCb;
let drainPending = false;
let pendingReflow = false;
const level = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
const sourceKey = source => JSON.stringify([source.platform, String(source.roomKey), source.url]);
const isDemo = t => t.demo === true && t.platform === 'demo' && /^[1-9]$/.test(t.roomKey) && t.url === 'demo:' + t.roomKey;
const roomFor = t => state.rooms.find(r => r.id === t.roomId && sourceKey(t) === sourceKey(r));

function guestSource(tile) {
  if (isDemo(tile)) return new URL('./demo/index.html?scene=' + encodeURIComponent(tile.roomKey), location.href).href;
  try {
    const url = new URL(tile.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (tile.platform === 'bilibili' && url.hostname === 'live.bilibili.com') return url.href;
    if (tile.platform === 'youtube' && ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.hostname)) return url.href;
  } catch {}
  return null;
}

function playerPrefs() {
  const s = state.settings;
  return {
    fontSize: s.ytDanmakuFontSize, opacity: s.ytDanmakuOpacity, area: s.ytDanmakuArea,
    speed: s.ytDanmakuSpeed, density: s.ytDanmakuDensity, blockedWords: s.blockedWords,
    chatOpen: Boolean(state.runtime.chatOpen), performanceMode: s.performanceMode,
    autoRetry: s.autoRetry !== false
  };
}

// A slot lasts until playback starts, the user pauses, or a bounded timeout.
// Queue controller objects instead of mutable scene IDs. Cancelling a scene
// synchronously also cancels every scheduled but unmounted guest.
function drainQueue() {
  if (drainPending) return;
  drainPending = true;
  queueMicrotask(() => {
    drainPending = false;
    const preset = { quality: 4, balanced: 3, many: 2 };
    const limit = state.settings.performanceMode === 'custom'
      ? Math.min(8, Math.max(1, Math.trunc(state.settings.loadConcurrency) || 3))
      : preset[state.settings.performanceMode] || 3;
    for (const ctrl of queued) {
      if (loading.size >= limit) break;
      queued.delete(ctrl);
      if (controllers.get(ctrl.tile.id) !== ctrl) continue;
      loading.add(ctrl);
      ctrl.start();
    }
  });
}

export function initTileManager({ tilesLayer, emptyState, onTilesChanged }) {
  tilesLayerEl = tilesLayer;
  emptyStateEl = emptyState;
  onTilesChangedCb = onTilesChanged;
  bindAudioControllers(controllers);
}

export function updateEmptyState() {
  emptyStateEl?.classList.toggle('hidden', state.workspace.tiles.length > 0);
}

export function refreshAllTileRects() {
  reflowLayout();
  const size = getCanvasSize();
  for (const tile of state.workspace.tiles) {
    const ctrl = controllers.get(tile.id);
    if (!ctrl) continue;
    applyTileElementRect(ctrl.el, tile, size);
    ctrl.updateZoomIcon();
  }
}

export function broadcastDanmakuPrefs() {
  const prefs = playerPrefs();
  for (const ctrl of controllers.values()) ctrl.sendDanmakuPrefs(prefs);
  drainQueue();
}

export function getPlaybackStats() {
  return state.workspace.tiles.map(tile => ({ id: tile.id, ...controllers.get(tile.id)?.stats }));
}

export function retryFailedTiles() {
  let count = 0;
  for (const ctrl of controllers.values()) {
    if (['failed', 'buffering', 'ended'].includes(ctrl.stats.status)) {
      ctrl.retry();
      count++;
    }
  }
  return count;
}

// Reload guests, not whole scenes. Preserve layout, audio and the player's
// loading limit. Leave paused streams, drafts and interactive pages alone.
export function applyAccountToTiles(platform) {
  let refreshed = 0;
  for (const ctrl of controllers.values()) {
    if (ctrl.tile.platform === platform && ctrl.reloadAfterLogin()) refreshed++;
  }
  return refreshed;
}

export function youtubeBrowser() {
  const choices = state.paths.browsers || [];
  return choices.find(b => b.id === state.settings.youtubeBrowser) || choices[0];
}

export function browserRooms() {
  return state.workspace.tiles.filter(t => t.platform === 'youtube' &&
    !['waiting','ended'].includes(controllers.get(t.id)?.stats.status));
}

// A browser opens an independent copy. Its lifecycle must never change the
// canvas player, even if the user switches scenes while a request is pending.
let openingBrowser = false;
export async function watchInBrowser(rooms, grid = false) {
  if (openingBrowser) return {error:'busy'};
  const browser = youtubeBrowser();
  if (!browser || !rooms.length) return {error:'invalid'};
  const urls = rooms.map(r => r.url);
  openingBrowser = true;
  try {
    const result = await window.liveWall.openYouTube(browser.id,grid?'grid':'watch',urls);
    if (result.error) throw Error();
    if (grid) {
      const partial = result.placed.length < urls.length;
      showToast('已请求打开 '+result.opened.length+' 路，已排好 '+result.placed.length+' 路'+
        (partial?'，其余请在浏览器中确认':'。画布继续播放'),partial?'info':'success',5000);
    } else showToast('已请求在 '+browser.label+' 另开。画布和浏览器各自控制声音');
    return result;
  } catch {
    showToast('浏览器打开失败，请在「账号」里检查所选浏览器','error');
    return {error:'browser'};
  } finally {
    openingBrowser = false;
  }
}

function shouldWait(tile) {
  const room = roomFor(tile);
  const status = room && state.runtime.liveStatuses[room.id];
  if (room?.waitForLive && !status) return true;
  return room?.waitForLive === true && status?.state === 'offline' &&
    (!status.roomKey || status.roomKey === room.roomKey) && (!status.platform || status.platform === room.platform);
}

function tileMarkup(tile) {
  const badge = isDemo(tile) ? ['badge-demo', '示例'] :
    tile.platform === 'bilibili' ? ['badge-bili', 'B站'] : ['badge-yt', 'YT'];
  const button = (cls, name, title) => `<button class="tile-btn ${cls}" title="${title}" aria-label="${title}">${icon(name, 15)}</button>`;
  const item = (action, name, label) => `<button data-action="${action}">${icon(name,15)}<span>${label}</span></button>`;
  const slider = 'type="range" min="0" max="100" step="1" aria-label="独立音量" title="独立音量"';
  return `
    <div class="tile-peek"></div>
    <div class="tile-header">
      <div class="tile-header-left">
        <span class="${badge[0]}">${badge[1]}</span>
        <span class="tile-main-mark" title="主画面">主</span>
        <span class="eq-bars" title="声音已开启"><i></i><i></i><i></i></span>
        <span class="tile-title"></span>
      </div>
      <div class="tile-header-right">
        <div class="tile-vol-wrap">
          <input class="tile-vol-slider" ${slider} />
          ${button('btn-tile-mute', 'muted', '开启声音')}
        </div>
        <button class="tile-btn tile-mode-btn"></button>
        ${button('btn-tile-swap', 'swap', '与主窗互换位置')}
        ${button('btn-tile-pin', 'pin', '置顶此窗')}
        ${button('btn-tile-lock', 'unlock', '锁定布局')}
        ${button('btn-tile-zoom', 'expand', '独占放大')}
        ${button('btn-tile-reload', 'refresh', '重新载入')}
        ${isDemo(tile) ? '' : button('btn-tile-ext', 'external', '在浏览器另开，画布继续播放')}
        ${button('btn-tile-more', 'more', '更多操作')}
        ${button('close-tile btn-tile-close', 'close', '关闭窗口')}
      </div>
    </div>
    <div class="tile-body">
      <div class="tile-loading" role="status">
        <div class="spinner"></div>
        <span class="tile-state-icon"></span>
        <span class="tile-state-label"></span>
        <button class="tile-retry"></button>
        <button class="tile-retry tile-cancel-retry" hidden>取消</button>
      </div>
    </div>
    <div class="tile-actions" popover="auto">
      <label>音量<input class="tile-menu-volume" ${slider} /><output></output></label>
      <div class="tile-menu-modes">${modeOrder.map(mode => `<button data-mode="${mode}">${modes[mode]}</button>`).join('')}</div>
      ${item('main','star','设为主窗')}
      ${item('swap','swap','与主窗互换')}
      ${item('pin','pin','置顶此窗')}
      ${item('lock','lock','锁定布局')}
      ${item('zoom','expand','独占放大')}
      ${item('reload','refresh','重新载入')}
      ${isDemo(tile) ? '' : item('ext','external','在浏览器另开')}
    </div>
    ${['n','s','w','e','nw','ne','sw','se'].map(dir => `<div class="resize-handle ${dir}" data-dir="${dir}"></div>`).join('')}
  `;
}


export function mountTile(tile) {
  if (controllers.has(tile.id)) return controllers.get(tile.id);
  const el = document.createElement('div');
  el.className = 'stream-tile';
  el.dataset.tileId = tile.id;
  el.innerHTML = tileMarkup(tile);
  const find = selector => el.querySelector(selector);
  const button = name => find('.btn-tile-' + name);
  const header = find('.tile-header');
  const peek = find('.tile-peek');
  let hidePeek;
  peek?.addEventListener('mouseenter',()=>{
    clearTimeout(hidePeek);el.classList.add('peek-controls');
    hidePeek=setTimeout(()=>{if(!header.matches(':hover'))el.classList.remove('peek-controls')},1400);
  });
  header.addEventListener('mouseleave',()=>{el.classList.remove('peek-controls')});
  el.addEventListener('mouseleave',()=>{el.classList.remove('peek-controls')});
  const title = find('.tile-title');
  const body = find('.tile-body');
  const overlay = find('.tile-loading');
  const label = find('.tile-state-label');
  const retryButton = find('.tile-retry');
  const cancelButton = find('.tile-cancel-retry');
  const menu = find('.tile-actions');
  const mute = button('mute');
  const modeButton = find('.tile-mode-btn');
  const sliders = [find('.tile-vol-slider'), find('.tile-menu-volume')];
  const stats = { status: '', width: 0, height: 0, fps: 0, dropped: 0, total: 0 };
  let wv = null;
  let ready = false;
  let healthTimer;
  let recovery = null;
  let attempt = 0;
  let resumeAt = 0;
  let userStopped = false;
  let protectedPage = false;
  let lastInteraction = -Infinity;
  let lastButtonState;
  let paintedAudible, appliedMute;
  const volumeOutput = menu.querySelector('output');
  function setGuestMute(muted) {
    if (appliedMute === muted) return;
    try {
      wv.setAudioMuted(muted);
      appliedMute = muted;
    } catch { appliedMute = undefined; }
  }

  function send(channel, ...args) {
    if (!ready || !wv) return;
    try { wv.send(channel, ...args)?.catch(() => {}); } catch { /* navigated during send */ }
  }

  function release() {
    if (loading.delete(controller)) drainQueue();
  }

  function canRecover() {
    return state.settings.autoRetry !== false && !tile.demo && tile.mode !== 'original' &&
      !userStopped && !protectedPage && !blocksRecovery(tile, state.runtime.liveStatuses[tile.roomId]);
  }

  function cancelRecovery() {
    if (!recovery) return;
    clearTimeout(recovery.timer);
    queued.delete(controller);
    label.textContent = label.title = recovery.reason;
    overlay.style.flexWrap = '';
    label.style.flexBasis = '';
    retryButton.textContent = '重试';
    cancelButton.hidden = true;
    recovery = null;
  }

  function scheduleRecovery(reason) {
    if (recovery || !canRecover()) return;
    const delay = RETRY_DELAYS[attempt];
    if (!delay) {
      label.textContent = label.title = reason + ' · 自动重试已达上限';
      return;
    }
    const pending = { reason };
    recovery = pending;
    const time = new Date(Date.now() + delay).toTimeString().slice(0, 8);
    label.textContent = label.title = reason + ' · ' + time + ' 重试 (' + (attempt + 1) + '/3)';
    if (overlay.classList.contains('tile-message')) {
      overlay.style.flexWrap = 'wrap';
      label.style.flexBasis = '100%';
    }
    retryButton.textContent = '立即重试';
    cancelButton.hidden = false;
    pending.timer = setTimeout(() => {
      if (recovery !== pending) return;
      if (!canRecover()) return cancelRecovery();
      // Retain the old guest while queued. If playback recovers by itself,
      // cancel the pending replacement before a slot becomes available.
      label.textContent = label.title = reason + ' · 等待重试';
      queued.add(controller);
      drainQueue();
    }, delay);
  }

  function status(next, reason = '', transient = false) {
    if (stats.status === next && !reason) return;
    if (recovery && next === 'failed' && transient) return;
    cancelRecovery();
    if (['paused','ended','waiting'].includes(next)) userStopped = true;
    if (next === 'playing') userStopped = false;
    stats.status = next;
    el.dataset.status = next;
    clearTimeout(healthTimer);
    const spinning = ['queued', 'loading', 'first-frame', 'buffering'].includes(next);
    const retryable = ['failed', 'ended', 'waiting', 'buffering'].includes(next);
    const info = reason || playbackLabels[next];
    label.textContent = info;
    label.title = info;
    overlay.classList.toggle('hidden', next === 'playing' || (tile.mode === 'original' && ready && next !== 'failed'));
    overlay.classList.toggle('tile-message', Boolean(wv && ready && next !== 'loading'));
    find('.spinner').hidden = !spinning;
    find('.tile-state-icon').innerHTML = spinning ? '' : icon(next === 'waiting' ? 'clock' : next === 'paused' ? 'play' : 'refresh', 17);
    retryButton.hidden = !retryable;
    retryButton.textContent = next === 'waiting' ? '立即打开' : '重试';
    if (next === 'loading' || next === 'first-frame' || next === 'buffering') {
      const timeout = next === 'loading' ? 26000 : next === 'first-frame' ? 20000 : 15000;
      healthTimer = setTimeout(() => {
        if (stats.status !== next) return;
        const reason = next === 'loading' ? '连接超时' : next === 'first-frame' ? '未检测到视频首帧' : '缓冲时间过长';
        // YouTube can empty a previously playing <video> after a stream
        // error. Prompts and explicit platform errors have separate guards.
        status('failed', reason, next !== 'first-frame' || tile.platform === 'youtube');
      }, timeout);
    }
    if (next === 'playing' && attempt) {
      // Count separate outages independently, but cap rapid failures even
      // when a replacement displays a few frames before stalling again.
      healthTimer = setTimeout(() => { if (stats.status === 'playing') attempt = 0; },
        tile.platform === 'youtube' ? 30000 : 60000);
    }
    if (next === 'failed' && transient) scheduleRecovery(info);
    if (!spinning || next === 'buffering') release();
  }

  function detachWebview() {
    clearTimeout(healthTimer);
    cancelRecovery();
    protectedPage = false;
    ready = false;
    const old = wv;
    wv = null;
    old?.remove();
    Object.assign(stats, { width: 0, height: 0, fps: 0, dropped: 0, total: 0 });
  }

  function dropWebview() {
    queued.delete(controller);
    release();
    detachWebview();
  }

  function retry() {
    attempt = 0;
    resumeAt = 0;
    userStopped = false;
    dropWebview();
    status('queued');
    queued.add(controller);
    drainQueue();
  }

  function waitForLive() {
    if (stats.status === 'waiting') { label.textContent=playbackLabels.waiting;return; }
    dropWebview();
    status('waiting');
  }

  function configureGuest() {
    if (!ready) return;
    const audible = isTileAudible(tile);
    // A newly navigated or recovered guest must always receive the current mute.
    appliedMute = undefined;
    setGuestMute(!audible);
    send('lw:config', {
      ...playerPrefs(), mode: tile.mode, volume: effectiveVolume(tile), hostAudioMuted: !audible
    });
  }

  function updateStats(data) {
    if (!data) return;
    if (tile.platform === 'youtube' && tile.roomKey === 'video:' + data.resumeVideoId &&
        Number.isSafeInteger(data.resumeAt) && data.resumeAt >= 1 && data.resumeAt < 604800) {
      resumeAt = data.resumeAt;
    }
    for (const field of ['width', 'height', 'fps', 'dropped', 'total']) {
      if (Number.isFinite(data[field])) stats[field] = Math.max(0, Math.round(data[field]));
    }
    if (!stats.width || !stats.height) return;
    const ratio = stats.width / stats.height;
    if (Math.abs((tile.aspectRatio || 16 / 9) - ratio) < 0.03) return;
    tile.aspectRatio = ratio;
    if (pendingReflow) return;
    pendingReflow = true;
    requestAnimationFrame(() => { pendingReflow = false; refreshAllTileRects(); });
  }

  function receive(event) {
    const data = event.args?.[0];
    // Focus can return to a guest when another app closes. Only a trusted
    // pointer notification from the preload selects a guest for audio.
    if (event.channel === 'tile-interact') controller.interact();
    if (event.channel === 'tile-meta' && data?.title && !tile.customAlias && !tile.demo) controller.updateTitle(data.title);
    if (event.channel === 'tile-stats') updateStats(data);
    if (event.channel === 'tile-protected') {
      protectedPage = data === true;
      if (protectedPage) cancelRecovery();
    }
    if (event.channel === 'tile-playback' && mediaStatuses.has(data?.status)) {
      if (data.width && data.height) updateStats(data);
      const issue = mediaIssues.get(data.reason);
      status(data.status, issue || (data.status === 'failed' ? '视频播放失败' : ''), data.networkError === true);
    }
    if (event.channel === 'tile-chat' && state.runtime.chatOpen && Array.isArray(data)) {
      for (const msg of data.slice(0, 24)) {
        if (typeof msg?.text !== 'string') continue;
        window.dispatchEvent(new CustomEvent('lw:chat', { detail: {
          id: tile.id, text: msg.text.slice(0, 250), isSuperChat: Boolean(msg.isSuperChat)
        } }));
      }
    }
  }

  function start() {
    if (recovery) {
      if (!canRecover()) { cancelRecovery(); release(); return; }
      attempt++;
      detachWebview();
    }
    const url = guestSource(tile);
    if (!url) { status('failed', '直播地址不可用'); return; }
    status('loading');
    const guest = document.createElement('webview');
    let navigationFailed = false;
    wv = guest;
    guest.className = 'tile-webview';
    guest.setAttribute('muted', '');
    guest.setAttribute('partition', state.paths.partition || 'persist:livewall');
    if (state.paths.webviewPreloadUrl) guest.setAttribute('preload', state.paths.webviewPreloadUrl);
    const listen = (name, callback) => guest.addEventListener(name, e => {
      if (wv === guest) callback(e);
    });
    listen('did-start-navigation', e => {
      if (e.isMainFrame === false || e.isInPlace || e.isSameDocument) return;
      navigationFailed = false;
      protectedPage = /\/(?:login|signin|passport|consent|account)(?:[/?#]|$)/i.test(e.url || '');
      if (ready) { try { guest.setAudioMuted(true); } catch {} }
      ready = false;
      status('loading');
    });
    listen('dom-ready', () => {
      // Chromium may dispatch DOM ready for its own network error page.
      if (navigationFailed) return;
      if (stats.status === 'failed' && !ready) {
        try { if (guest.getURL?.()?.startsWith('chrome-error:')) return; } catch { return; }
      }
      ready = true;
      if (stats.status === 'loading' || recovery) status('first-frame');
      configureGuest();
    });
    listen('did-fail-load', e => {
      if (e.errorCode === -3 || e.isMainFrame === false) return;
      navigationFailed = true;
      ready = false;
      const reasons = { '-105': '域名解析失败', '-106': '网络未连接', '-118': '连接超时', '-130': '无法连接代理' };
      status('failed', reasons[e.errorCode] || '载入失败 (' + e.errorCode + ')', NETWORK_FAILURES.has(e.errorCode));
    });
    listen('render-process-gone', e => {
      ready = false;
      const crashed = ['crashed', 'oom', 'abnormal-exit'].includes(e.details?.reason || e.reason);
      status('failed', '播放进程已退出', crashed);
    });
    listen('unresponsive', () => status('failed', '播放器无响应'));
    listen('responsive', () => { if (ready) configureGuest(); });
    listen('ipc-message', receive);
    // A retry reuses the last verified content position. Never persist a
    // timestamp in the saved URL or convert a channel /live link to a VOD.
    guest.src = attempt && resumeAt > 2 && tile.platform === 'youtube' &&
      tile.roomKey.startsWith('video:') && state.runtime.liveStatuses[tile.roomId]?.state !== 'live'
      ? url + '&t=' + (resumeAt - 2) + 's' : url;
    body.appendChild(guest);
  }

  function control(btn, text, active, glyph) {
    if (glyph && btn.dataset.playerIcon !== glyph) {
      btn.innerHTML = icon(glyph, 15);
      btn.dataset.playerIcon = glyph;
    }
    btn.title = text;
    btn.setAttribute('aria-label', text);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  function syncButtons() {
    const zoomed = state.runtime.focusZoomTileId === tile.id;
    const main = state.workspace.mainTileId === tile.id;
    const key = [zoomed, main, tile.locked, tile.pinnedTop, tile.mode].join('|');
    if (key === lastButtonState) return;
    lastButtonState = key;
    control(button('zoom'), zoomed ? '还原窗口' : '独占放大', zoomed, zoomed ? 'shrink' : 'expand');
    control(button('pin'), tile.pinnedTop ? '取消置顶' : '置顶此窗', Boolean(tile.pinnedTop));
    control(button('lock'), tile.locked ? '解除锁定' : '锁定布局', Boolean(tile.locked), tile.locked ? 'lock' : 'unlock');
    const mainAction = menu.querySelector('[data-action="main"]');
    mainAction.classList.toggle('active', main);
    mainAction.querySelector('span').textContent = main ? '当前主窗' : '设为主窗';
    for (const action of ['zoom', 'pin', 'lock']) {
      const actionButton = menu.querySelector(`[data-action="${action}"]`);
      actionButton.querySelector('span').textContent = button(action).title;
      actionButton.classList.toggle('active', button(action).classList.contains('active'));
    }
    modeButton.textContent = modes[tile.mode] || modes.danmaku;
    modeButton.title = '当前为' + modeButton.textContent + '模式，点击切换';
    for (const b of menu.querySelectorAll('[data-mode]')) {
      b.classList.toggle('active', b.dataset.mode === tile.mode);
      b.setAttribute('aria-pressed', String(b.dataset.mode === tile.mode));
    }
  }

  function changeMode(mode) {
    tile.mode = mode;
    if (mode === 'original') cancelRecovery();
    send('lw:set-mode', mode);
    overlay.classList.toggle('hidden', stats.status === 'playing' || (mode === 'original' && ready && stats.status !== 'failed'));
    syncButtons();
    scheduleWorkspaceSave();
  }

  const actions = {
    main: () => setMainTile(tile.id),
    swap: () => {
      if (!swapTileWithMain(tile.id)) showToast(tile.id === state.workspace.mainTileId ? '此窗已是主画面' : '请先解除窗口布局锁定');
    },
    pin: () => { tile.pinnedTop = !tile.pinnedTop; refreshAllTileRects(); scheduleWorkspaceSave(); },
    lock: () => { tile.locked = !tile.locked; refreshAllTileRects(); scheduleWorkspaceSave(); },
    zoom: () => toggleFocusZoom(tile.id),
    reload: retry,
    ext: () => {
      if (tile.platform === 'youtube') return watchInBrowser([tile]);
      if (!tile.demo) window.liveWall.openExternal(tile.url);
    },
    close: () => closeTile(tile.id),
    mute: () => toggleTileMute(tile.id)
  };
  for (const [name, action] of Object.entries(actions)) button(name)?.addEventListener('click', action);
  modeButton.addEventListener('click', () => changeMode(modeOrder[(modeOrder.indexOf(tile.mode) + 1) % modeOrder.length]));
  retryButton.addEventListener('click', retry);
  cancelButton.addEventListener('click', () => { userStopped = true; cancelRecovery(); });
  for (const slider of sliders) slider.addEventListener('input', () => setTileVolume(tile.id, Number(slider.value) / 100));
  button('more').addEventListener('click', () => {
    if (menu.matches(':popover-open')) { menu.hidePopover(); return; }
    menu.showPopover();
    const rect = button('more').getBoundingClientRect();
    menu.style.left = Math.max(6, Math.min(innerWidth - menu.offsetWidth - 6, rect.right - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(6, Math.min(innerHeight - menu.offsetHeight - 6, rect.bottom + 5)) + 'px';
  });
  menu.addEventListener('click', e => {
    const target = e.target.closest('button');
    if (!target) return;
    if (target.dataset.mode) changeMode(target.dataset.mode);
    else actions[target.dataset.action]?.();
    if (menu.matches(':popover-open')) menu.hidePopover();
  });
  header.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.tile-header-right')) return;
    controller.interact();
    if (!tile.locked) startTileDrag(tile, el, e);
  });
  header.addEventListener('dblclick', e => {
    if (!e.target.closest('.tile-header-right')) toggleFocusZoom(tile.id);
  });
  for (const handle of el.querySelectorAll('.resize-handle')) {
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0 || tile.locked) return;
      controller.interact();
      startTileResize(tile, el, handle.dataset.dir, e);
    });
  }

  const controller = {
    tile, el, stats, start, retry, waitForLive, cancelRecovery, get wv() { return wv; },
    reloadAfterLogin() {
      if (tile.demo || tile.mode === 'original' || userStopped || protectedPage ||
          !wv || ['paused','ended','waiting','queued'].includes(stats.status)) return false;
      retry();
      return true;
    },
    interact() {
      if (performance.now() - lastInteraction < 80) return;
      lastInteraction = performance.now();
      onTileInteract(tile.id, { bringFront: true });
    },
    bringToFront() {
      tile.z = ++state.runtime.zCounter;
      applyTileElementRect(el, tile);
    },
    applyAudioState(audible, volume) {
      if (paintedAudible !== audible) {
        el.classList.toggle('audio-active', audible);
        control(mute, audible ? '静音此窗' : '开启此窗声音', audible, audible ? 'volume' : 'muted');
        mute.classList.toggle('muted-btn', !audible);
        paintedAudible = audible;
      }
      const value = String(Math.round(level(tile.volume) * 100));
      sliders.forEach(slider => { if (slider.value !== value) slider.value = value; });
      if (volumeOutput.textContent !== value + '%') volumeOutput.textContent = value + '%';
      if (!ready) return;
      setGuestMute(!audible);
      send('lw:set-volume', volume, !audible);
    },
    updateTitle(text) {
      tile.title = String(text || tile.roomKey).slice(0, 180);
      title.textContent = tile.title;
      title.title = tile.title;
    },
    updateZoomIcon: syncButtons,
    sendDanmakuPrefs(prefs) {
      if (!canRecover()) cancelRecovery();
      send('lw:danmaku-prefs', prefs);
    },
    restore(data) {
      const prevMode = tile.mode;
      Object.assign(tile, data);
      el.dataset.tileId = tile.id;
      controller.updateTitle(tile.title);
      if (tile.mode !== prevMode) changeMode(tile.mode);
      if (shouldWait(tile) && stats.status !== 'playing') waitForLive();
      else if (stats.status === 'waiting' && !shouldWait(tile)) retry();
    },
    destroy() {
      dropWebview();
      el.remove();
    }
  };
  controllers.set(tile.id, controller);
  controller.updateTitle(tile.title);
  tilesLayerEl.appendChild(el);
  applyTileElementRect(el, tile);
  syncButtons();
  if (shouldWait(tile)) waitForLive();
  else retry();
  return controller;
}


function rememberVolume(tiles) {
  let changed = false;
  for (const tile of tiles) {
    const room = roomFor(tile);
    if (!room || !Number.isFinite(tile.volume) || room.lastVolume === tile.volume) continue;
    if (room.lastVolume == null && tile.volume === 1) continue;
    room.lastVolume = tile.volume;
    changed = true;
  }
  if (changed) saveRooms().catch(() => showToast('未能保存独立音量', 'error'));
}

function roomFields(room) {
  return {
    roomId: room.id || null, platform: room.platform, roomKey: room.roomKey, url: room.url,
    title: room.demo ? room.title || getRoomDisplayName(room) : getRoomDisplayName(room),
    customAlias: Boolean(room.alias?.trim()), demo: isDemo(room), waitForLive: Boolean(room.waitForLive)
  };
}

function newRoom(room, dropPoint) {
  const ws = state.workspace;
  if (dropPoint) ws.layoutKind = 'free';
  const mode = room.defaultMode || (room.platform === 'bilibili' ? state.settings.defaultBiliMode : state.settings.defaultYtMode);
  const tile = {
    id: genId('tile'), ...roomFields(room), ...computeNewTileRect(ws.tiles, dropPoint),
    z: ++state.runtime.zCounter, locked: false, pinnedTop: false, manualMuted: false,
    mode: modeOrder.includes(mode) ? mode : 'danmaku', volume: level(room.lastVolume)
  };
  ws.tiles.push(tile);
  if (!ws.mainTileId) ws.mainTileId = tile.id;
  mountTile(tile);
  return tile;
}

function commitTiles({ grid = false } = {}) {
  const ws = state.workspace;
  resetLayoutHistory();
  if (!ws.tiles.some(t => t.id === ws.mainTileId)) ws.mainTileId = ws.tiles[0]?.id || null;
  if (!ws.tiles.some(t => t.id === ws.activeAudioTileId)) {
    ws.activeAudioTileId = ws.tiles.find(t => !t.manualMuted)?.id || ws.tiles[0]?.id || null;
    ws.audioLocked = false;
  }
  if (grid) applyAutoGrid();
  else refreshAllTileRects();
  updateEmptyState();
  syncAllAudio();
  onTilesChangedCb?.();
  window.dispatchEvent(new CustomEvent('lw:layout'));
}

export function openRoomOnCanvas(room, { dropPoint = null } = {}) {
  const ws = state.workspace;
  const existing = ws.tiles.find(t => sourceKey(t) === sourceKey(room));
  if (existing) {
    if (state.runtime.focusZoomTileId && state.runtime.focusZoomTileId !== existing.id) toggleFocusZoom(existing.id);
    onTileInteract(existing.id, { bringFront: true });
    controllers.get(existing.id)?.el.animate?.(
      [{ boxShadow: '0 0 0 2px var(--media-accent)' }, { boxShadow: '0 0 0 8px transparent' }],
      { duration: 420 }
    );
    return existing;
  }
  if (ws.tiles.length >= MAX_TILES) {
    showToast('画布最多容纳 100 个窗口，关闭部分窗口后再打开', 'error');
    return null;
  }
  state.runtime.focusZoomTileId = null;
  const tile = newRoom(room, dropPoint);
  if (ws.audioMode === 'solo' && !ws.audioLocked && !shouldWait(tile)) ws.activeAudioTileId = tile.id;
  commitTiles();
  return tile;
}

export function openRoomsBatch(rooms) {
  const seen = new Set(state.workspace.tiles.map(sourceKey));
  let count = 0;
  for (const room of rooms || []) {
    const key = sourceKey(room);
    if (seen.has(key)) continue;
    if (state.workspace.tiles.length >= MAX_TILES) {
      showToast('画布最多容纳 100 个窗口，已跳过超出部分', 'info');
      break;
    }
    seen.add(key);
    newRoom(room);
    count++;
  }
  if (state.workspace.tiles.length) commitTiles({ grid: true });
  return count;
}

export function closeTile(id) {
  const tiles = state.workspace.tiles;
  const idx = tiles.findIndex(t => t.id === id);
  if (idx < 0) return;
  rememberVolume(tiles.splice(idx, 1));
  if (state.runtime.focusZoomTileId === id) state.runtime.focusZoomTileId = null;
  controllers.get(id)?.destroy();
  controllers.delete(id);
  commitTiles();
}

export function clearAllTiles() {
  rememberVolume(state.workspace.tiles);
  for (const ctrl of controllers.values()) ctrl.destroy();
  controllers.clear();
  state.workspace.tiles = [];
  state.runtime.focusZoomTileId = null;
  commitTiles();
}

function restoredTile(raw, id) {
  const room = roomFor(raw);
  const x = level(raw.x ?? 0), y = level(raw.y ?? 0);
  return {
    id, roomId: raw.roomId || null, platform: raw.platform, roomKey: raw.roomKey, url: raw.url,
    title: room?.alias?.trim() || raw.title || raw.roomKey,
    customAlias: room ? Boolean(room.alias?.trim()) : Boolean(raw.customAlias),
    waitForLive: Boolean(room?.waitForLive ?? raw.waitForLive),
    x, y, w: Math.min(1 - x, level(raw.w ?? 0.5)), h: Math.min(1 - y, level(raw.h ?? 0.5)),
    z: Number.isFinite(raw.z) ? raw.z : 20,
    pinnedTop: Boolean(raw.pinnedTop), locked: Boolean(raw.locked), demo: isDemo(raw),
    mode: modeOrder.includes(raw.mode) ? raw.mode : 'danmaku',
    volume: level(raw.volume), manualMuted: Boolean(raw.manualMuted)
  };
}

export function restoreTilesFromList(tileList, options = {}) {
  // Keep the exact WebView node connected for common sources. A scene may use
  // different IDs for the same source or reuse old IDs for different rooms.
  const ws = state.workspace;
  const available = new Map([...controllers.values()].map(c => [sourceKey(c.tile), c]));
  const wanted = new Map();
  const aliases = new Map();
  for (const raw of tileList || []) {
    if (!raw?.roomKey || !raw?.url) continue;
    const key = sourceKey(raw);
    if (!wanted.has(key)) wanted.set(key, { raw, ctrl: available.get(key) });
    if (raw.id) aliases.set(raw.id, wanted.get(key));
  }
  const removed = [...controllers.values()].filter(ctrl => wanted.get(sourceKey(ctrl.tile))?.ctrl !== ctrl);
  rememberVolume(removed.map(ctrl => ctrl.tile));
  for (const ctrl of removed) ctrl.destroy();
  const used = new Set([...wanted.values()].filter(row => row.ctrl).map(row => row.ctrl.tile.id));
  for (const row of wanted.values()) {
    row.id = row.ctrl?.tile.id || (row.raw.id && !used.has(row.raw.id) ? row.raw.id : genId('tile'));
    used.add(row.id);
  }
  const mapId = id => id ? aliases.get(id)?.id || null : null;
  ws.activeAudioTileId = mapId(options.activeAudioTileId);
  ws.mainTileId = mapId(options.mainTileId);
  ws.audioLocked = Boolean(options.audioLocked && ws.activeAudioTileId);
  if (['solo', 'all', 'mix', 'muted'].includes(options.audioMode)) ws.audioMode = options.audioMode;
  ws.previousAudioMode = ['solo','all','mix'].includes(options.previousAudioMode)
    ? options.previousAudioMode : ws.audioMode === 'muted' ? 'solo' : ws.audioMode;
  state.runtime.previousAudioMode = ws.previousAudioMode;
  for (const key of ['masterVolume', 'secondaryVolume']) {
    if (Number.isFinite(options[key])) ws[key] = level(options[key]);
  }
  if (Number.isFinite(options.gap)) ws.gap = options.gap;
  ws.layoutKind = options.layoutKind || 'free';
  state.runtime.focusZoomTileId = null;
  state.runtime.zCounter = 20;
  ws.tiles = [];
  controllers.clear();
  for (const { raw, ctrl, id } of wanted.values()) {
    const tile = restoredTile(raw, id);
    if (ctrl) {
      ctrl.restore(tile);
      controllers.set(id, ctrl);
    }
    ws.tiles.push(ctrl?.tile || tile);
    if (!ctrl) mountTile(tile);
    state.runtime.zCounter = Math.max(state.runtime.zCounter, tile.z);
  }
  commitTiles();
}

export function updateTileTitleByRoom(room) {
  const name = getRoomDisplayName(room);
  for (const tile of state.workspace.tiles) {
    if (sourceKey(tile) !== sourceKey(room)) continue;
    const hadAlias = tile.customAlias;
    tile.customAlias = Boolean(room.alias?.trim());
    if (tile.customAlias || hadAlias || !tile.title || tile.title === tile.roomKey) controllers.get(tile.id)?.updateTitle(name);
  }
}

export function handleRoomStatus(room, status) {
  if (!status) return;
  if (status.state === 'unknown') {
    for (const tile of state.workspace.tiles) {
      if (sourceKey(tile) !== sourceKey(room)) continue;
      const ctrl=controllers.get(tile.id);
      if(ctrl?.stats.status==='waiting') {
        const label=ctrl.el.querySelector('.tile-state-label');
        if(label)label.textContent='暂时无法确认开播，可手动打开';
      }
    }
    return;
  }
  for (const tile of state.workspace.tiles) {
    if (sourceKey(tile) !== sourceKey(room)) continue;
    const ctrl = controllers.get(tile.id);
    if (!ctrl) continue;
    if (blocksRecovery(tile, status)) ctrl.cancelRecovery();
    if (status.state === 'live' && ctrl.stats.status === 'waiting') ctrl.retry();
    if (status.state === 'offline' && room.waitForLive === true &&
        !['playing', 'paused', 'buffering'].includes(ctrl.stats.status)) ctrl.waitForLive();
  }
}

export function refreshRoomSource(room) {
  const tile = state.workspace.tiles.find(t => t.roomId && t.roomId === room.id);
  if (!tile) return;
  const changed = sourceKey(tile) !== sourceKey(room);
  const duplicate = state.workspace.tiles.find(t => t !== tile && sourceKey(t) === sourceKey(room));
  if (duplicate) {
    duplicate.roomId = room.id;
    closeTile(tile.id);
    updateTileTitleByRoom(room);
    return;
  }
  Object.assign(tile, roomFields(room));
  const ctrl = controllers.get(tile.id);
  if (changed) {
    delete tile.aspectRatio;
    ctrl?.destroy();
    controllers.delete(tile.id);
    mountTile(tile);
    commitTiles();
  } else {
    ctrl?.updateTitle(tile.title);
    if (ctrl?.stats.status === 'waiting' && !room.waitForLive) ctrl.retry();
    if (shouldWait(tile)) handleRoomStatus(room, { state: 'offline' });
    scheduleWorkspaceSave();
  }
}

