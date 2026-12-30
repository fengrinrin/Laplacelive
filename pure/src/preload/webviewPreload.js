const { ipcRenderer } = require('electron');

// Do not manipulate a document until its own host configuration arrives.
const IS_BILI = location.hostname === 'live.bilibili.com';
const IS_YT = ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(location.hostname);
const IS_DEMO = location.protocol === 'file:' && location.pathname.endsWith('/renderer/demo/index.html');
const supported = IS_BILI || IS_YT || IS_DEMO;
let currentMode = 'original';
let configured = false;
let hostAudioMuted = true;
let targetVolume = 1;
let previousInteract = -Infinity;
let prefs = {
  fontSize: 18, opacity: 0.9, area: 0.6, density: 1, speed: 1,
  chatOpen: false, blockedWords: '', performanceMode: 'balanced', autoRetry: true
};
let filters = [];
let media = null;
let modeClasses = [];
let timer;
const clamp = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

function notify(channel, data) {
  try { ipcRenderer.sendToHost(channel, data); } catch { /* guest is closing */ }
}

function notifyHostInteract(e) {
  if (!e.isTrusted || performance.now() - previousInteract < 80) return;
  previousInteract = performance.now();
  notify('tile-interact');
}

function applyVolume(unmute = false, explicit = false) {
  if (!media || !configured || IS_DEMO) return;
  // By default, original mode keeps the site's own level and mute state.
  // An explicit mix or slider adjustment still controls the output level.
  if (currentMode === 'original' && targetVolume === 1 && !explicit) return;
  if (Math.abs(media.volume - targetVolume) > 0.001) media.volume = targetVolume;
  if (unmute && !hostAudioMuted && currentMode !== 'original' && media.muted) media.muted = false;
}

// -------------------- Style Injection Utility --------------------

function setStyleTag(doc, id, cssText) {
  if (!doc || !doc.head) return;
  let el = doc.getElementById(id);
  if (!cssText) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = doc.createElement('style');
    el.id = id;
    doc.head.appendChild(el);
  }
  if (el.textContent !== cssText) {
    el.textContent = cssText;
  }
}

function triggerLayoutResize() {
  try {
    window.dispatchEvent(new Event('resize'));
  } catch {}
}

// ==================== BILIBILI LIVE OPTIMIZER ====================

const BILI_HIDE_POPUPS = `
  .bili-mini-mask,
  .passport-login-container,
  .unlogin-popover,
  .login-tip-container,
  .bili-dialog-bomb,
  .link-popup-panel,
  .room-bg-img,
  #link-navbar-vm,
  .link-navbar-ctnr,
  #sidebar-vm,
  .side-bar-cntr,
  .side-bar-popup-cntr,
  #sections-vm,
  .activity-banner,
  .room-info-down-row,
  .popular-and-hot-rank,
  .live-haruna-ctnr,
  #pk-vm,
  body #gift-control-vm,
  body.player-full-win #gift-control-vm,
  body .gift-control-section,
  body.player-full-win .gift-control-section,
  body .s14-rating-entrance-root,
  body #head-info-vm,
  body.player-full-win #head-info-vm {
    display: none !important;
    visibility: hidden !important;
    height: 0 !important;
    min-height: 0 !important;
    overflow: hidden !important;
    pointer-events: none !important;
  }
`;

const BILI_CSS_DANMAKU = `
  html, body {
    overflow: hidden !important;
    background: #000 !important;
    margin: 0 !important;
    padding: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
  }
  ${BILI_HIDE_POPUPS}
  body #aside-area-vm,
  body.player-full-win #aside-area-vm,
  body #rank-list-vm,
  body .room-info-ctnr,
  body .bottom-ctnr {
    display: none !important;
  }
  body #live-player-ctnr,
  body.player-full-win #live-player-ctnr {
    position: fixed !important;
    inset: 0 !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    max-width: none !important;
    max-height: none !important;
    min-width: 0 !important;
    min-height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    z-index: 99990 !important;
    background: #000 !important;
  }
  body #live-player,
  body.player-full-win #live-player {
    position: relative !important;
    width: 100% !important;
    height: 100% !important;
    max-width: none !important;
    max-height: none !important;
    background: #000 !important;
  }
  #live-player video,
  .live-player-mounter video {
    width: 100% !important;
    height: 100% !important;
    object-fit: contain !important;
  }
`;

const BILI_CSS_PURE = `
  ${BILI_CSS_DANMAKU}
  #web-player-danmaku,
  .web-player-danmaku,
  .danmaku-item-container,
  .bilibili-live-player-video-danmaku,
  .danmaku-wrapper {
    opacity: 0 !important;
    visibility: hidden !important;
  }
`;

const BILI_CSS_CHAT = `
  :root {
    --lw-bili-chat-w: min(45vw, clamp(180px, 28vw, 290px));
  }
  html, body {
    overflow: hidden !important;
    background: #0b0e14 !important;
    margin: 0 !important;
    padding: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
  }
  ${BILI_HIDE_POPUPS}
  body #rank-list-vm,
  body .rank-list-section,
  body #chat-control-panel-vm,
  body .chat-control-panel,
  body .chat-input-ctnr,
  body .bottom-actions,
  body #brush-prompt,
  body .danmaku-menu,
  body .penury-gift-msg,
  body .welcome-msg,
  body .top-ad-ctnr {
    display: none !important;
    height: 0 !important;
  }
  body #live-player-ctnr {
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    bottom: 0 !important;
    right: var(--lw-bili-chat-w) !important;
    width: calc(100vw - var(--lw-bili-chat-w)) !important;
    height: 100vh !important;
    max-width: none !important;
    max-height: none !important;
    margin: 0 !important;
    padding: 0 !important;
    z-index: 99980 !important;
    background: #000 !important;
  }
  body #live-player {
    position: relative !important;
    width: 100% !important;
    height: 100% !important;
    background: #000 !important;
  }
  #live-player video,
  .live-player-mounter video {
    width: 100% !important;
    height: 100% !important;
    object-fit: contain !important;
  }
  body #aside-area-vm,
  body .aside-area {
    position: fixed !important;
    top: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    left: auto !important;
    width: var(--lw-bili-chat-w) !important;
    height: 100vh !important;
    max-height: 100vh !important;
    margin: 0 !important;
    padding: 0 !important;
    border-radius: 0 !important;
    border: none !important;
    border-left: 1px solid #1e2636 !important;
    z-index: 99985 !important;
    background: #10141d !important;
    color: #e2e8f0 !important;
    display: block !important;
    overflow: hidden !important;
  }
  body #aside-area-vm .chat-history-panel,
  body #aside-area-vm #chat-history-list {
    position: relative !important;
    width: 100% !important;
    height: 100vh !important;
    max-height: 100vh !important;
    padding-bottom: 12px !important;
    background: #10141d !important;
    box-sizing: border-box !important;
  }
  body #aside-area-vm .chat-item {
    color: #d8dee9 !important;
  }
`;

function unwrapActivityPlayer() {
  const roomId = location.pathname.match(/^\/(\d+)\/?$/)?.[1];
  if (!roomId) return false;
  const frame = document.querySelector('iframe[src*="live.bilibili.com/blanc/"]');
  if (!frame) return false;
  try {
    const url = new URL(frame.src);
    if (url.origin !== 'https://live.bilibili.com' || url.pathname !== '/blanc/' + roomId) return false;
    location.replace(url.origin + url.pathname);
    return true;
  } catch { return false; }
}

function applyBilibiliMode() {
  if (currentMode !== 'original' && unwrapActivityPlayer()) return;
  const styles = { danmaku: BILI_CSS_DANMAKU, pure: BILI_CSS_PURE, chat: BILI_CSS_CHAT };
  setStyleTag(document, 'lw-platform-style', styles[currentMode]);
  for (const cls of modeClasses) document.body?.classList.remove(cls);
  modeClasses = [];
  if (document.body && ['danmaku', 'pure'].includes(currentMode)) {
    for (const cls of ['player-full-win', 'hide-aside-area']) {
      if (!document.body.classList.contains(cls)) {
        document.body.classList.add(cls);
        modeClasses.push(cls);
      }
    }
  }
}

// ==================== YOUTUBE LIVE OPTIMIZER & DANMAKU ENGINE ====================

const YT_CSS_BASE_FULL = `
  html, body, ytd-app, #page-manager, ytd-watch-flexy {
    overflow: hidden !important;
    background: #000 !important;
    margin: 0 !important;
    padding: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    max-height: 100vh !important;
  }
  #masthead-container,
  ytd-masthead,
  #guide,
  tp-yt-app-drawer,
  #below > *:not(#chat-container):not(ytd-live-chat-frame):not(#chat):not(#panels),
  #secondary-inner > *:not(#chat-container):not(ytd-live-chat-frame):not(#chat):not(#panels),
  #panels > *:not(#chat-container):not(ytd-live-chat-frame):not(#chat),
  #related,
  #comments,
  #meta,
  #info,
  #above-the-fold,
  #donation-shelf,
  #merch-shelf,
  #ticket-shelf,
  ytd-popup-container tp-yt-iron-dropdown,
  .ytp-pause-overlay,
  .ytp-scroll-min,
  .ytp-featured-product,
  .ytp-suggested-action,
  .ytp-cards-teaser,
  .ytp-ce-element,
  .ytp-iv-video-content,
  .ytp-overlay-bottom-left {
    display: none !important;
  }
  ytd-app, #page-manager, ytd-watch-flexy, #columns, #primary, #primary-inner, #player, #full-bleed-container, #player-full-bleed-container, #player-container-outer, #player-container-inner, #player-container, #ytd-player {
    margin: 0 !important;
    padding: 0 !important;
    max-width: none !important;
    min-width: 0 !important;
    background: #000 !important;
  }
  .ytp-chrome-bottom {
    width: calc(100% - 24px) !important;
    left: 12px !important;
  }
`;

const YT_CSS_DANMAKU = `
  ${YT_CSS_BASE_FULL}
  #movie_player,
  .html5-video-player {
    position: fixed !important;
    inset: 0 !important;
    top: 0 !important;
    left: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    max-width: none !important;
    max-height: none !important;
    z-index: 99980 !important;
    background: #000 !important;
  }
  #movie_player .html5-video-container,
  #movie_player video.html5-main-video {
    width: 100% !important;
    height: 100% !important;
    left: 0 !important;
    top: 0 !important;
    object-fit: contain !important;
  }
  /* Keep live chat iframe mounted & active offscreen at ANY viewport width (even narrow tiles < 1015px) */
  #below,
  #secondary,
  #secondary-inner,
  #panels {
    display: block !important;
    visibility: visible !important;
  }
  #chat-container,
  ytd-live-chat-frame,
  #chat {
    position: fixed !important;
    left: -4500px !important;
    top: 0 !important;
    width: 340px !important;
    height: 440px !important;
    min-height: 440px !important;
    opacity: 0.01 !important;
    pointer-events: none !important;
    display: block !important;
    visibility: visible !important;
    z-index: -1 !important;
  }
  ytd-live-chat-frame iframe#chatframe,
  #chat iframe#chatframe {
    width: 340px !important;
    height: 440px !important;
    display: block !important;
    visibility: visible !important;
  }
`;

const YT_CSS_PURE = `
  ${YT_CSS_BASE_FULL}
  #below,
  #secondary,
  #chat-container,
  ytd-live-chat-frame,
  #chat {
    display: none !important;
  }
  #movie_player,
  .html5-video-player {
    position: fixed !important;
    inset: 0 !important;
    top: 0 !important;
    left: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    max-width: none !important;
    max-height: none !important;
    z-index: 99980 !important;
    background: #000 !important;
  }
  #movie_player .html5-video-container,
  #movie_player video.html5-main-video {
    width: 100% !important;
    height: 100% !important;
    left: 0 !important;
    top: 0 !important;
    object-fit: contain !important;
  }
`;

const YT_CSS_CHAT = `
  :root {
    --lw-yt-chat-w: min(45vw, clamp(180px, 30vw, 320px));
  }
  ${YT_CSS_BASE_FULL}
  #below,
  #secondary,
  #secondary-inner,
  #panels {
    display: block !important;
    visibility: visible !important;
  }
  #movie_player,
  .html5-video-player {
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    bottom: 0 !important;
    right: var(--lw-yt-chat-w) !important;
    width: calc(100vw - var(--lw-yt-chat-w)) !important;
    height: 100vh !important;
    max-width: none !important;
    max-height: none !important;
    z-index: 99980 !important;
    background: #000 !important;
  }
  #movie_player .html5-video-container,
  #movie_player video.html5-main-video {
    width: 100% !important;
    height: 100% !important;
    left: 0 !important;
    top: 0 !important;
    object-fit: contain !important;
  }
  #chat-container,
  ytd-live-chat-frame,
  #chat {
    position: fixed !important;
    top: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    left: auto !important;
    width: var(--lw-yt-chat-w) !important;
    height: 100vh !important;
    min-height: 100vh !important;
    max-height: 100vh !important;
    margin: 0 !important;
    padding: 0 !important;
    border-radius: 0 !important;
    border: none !important;
    border-left: 1px solid #1e2636 !important;
    z-index: 99988 !important;
    background: #0f1219 !important;
    display: block !important;
    visibility: visible !important;
  }
  ytd-live-chat-frame iframe#chatframe,
  #chat iframe#chatframe {
    width: 100% !important;
    height: 100vh !important;
    min-height: 100vh !important;
    border: none !important;
    display: block !important;
  }
`;

const YT_CHATFRAME_READONLY_CSS = `
  html, body, yt-live-chat-app, yt-live-chat-renderer, #chat, #contents, #item-list, #items, yt-live-chat-header-renderer {
    background: #10141d !important;
    color: #e2e8f0 !important;
    overflow-x: hidden !important;
  }
  yt-live-chat-text-message-renderer,
  yt-live-chat-paid-message-renderer,
  yt-live-chat-membership-item-renderer {
    padding: 4px 10px !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  #content.yt-live-chat-text-message-renderer {
    overflow-wrap: anywhere !important;
    word-break: break-word !important;
  }
  #author-name {
    color: #94a3b8 !important;
  }
  #message {
    color: #edf2f7 !important;
  }
  #input-panel,
  yt-live-chat-message-input-renderer,
  #reaction-control-panel,
  #pickers,
  #action-panel,
  #ticker,
  yt-live-chat-restricted-participation-renderer,
  #chat-messages > yt-live-chat-header-renderer {
    display: none !important;
  }
`;

const YT_DANMAKU_OVERLAY_CSS = `
  #lw-yt-danmaku-layer {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 62vh;
    pointer-events: none;
    overflow: hidden;
    z-index: 99999;
    user-select: none;
  }
  .lw-dm-bullet {
    position: absolute;
    left: 100%;
    white-space: nowrap;
    font-family: "Microsoft YaHei", "Segoe UI", "PingFang SC", sans-serif;
    font-weight: 700;
    line-height: 1.3;
    color: #ffffff;
    text-shadow:
      -1px -1px 0 rgba(0, 0, 0, 0.85),
       1px -1px 0 rgba(0, 0, 0, 0.85),
      -1px  1px 0 rgba(0, 0, 0, 0.85),
       1px  1px 0 rgba(0, 0, 0, 0.85),
       0px  2px 6px rgba(0, 0, 0, 0.75);
    will-change: transform;
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .lw-dm-bullet.lw-dm-superchat {
    color: #fde047;
    background: rgba(180, 83, 9, 0.65);
    border: 1px solid rgba(253, 224, 71, 0.65);
    border-radius: 999px;
    padding: 2px 10px;
  }
  .lw-dm-bullet.lw-dm-member {
    color: #86efac;
  }
  .lw-dm-bullet img {
    height: 1.15em;
    width: auto;
    vertical-align: middle;
  }
`;


// Observe only the active message list. New chat frames or lists may replace the
// old one without a full navigation. Existing history should never flood the wall.
let chatTarget = null;
let chatObserver = null;
let chatDocument = null;
let laneReleaseAt = [];
const seenIds = new Set();
const recentIds = new Array(400);
let nextId = 0;
const chatQueue = [];
let flushTimer = null;
let editing = false;
let protectedPage = false;

function setEditing(next) {
  if (editing === next) return;
  editing = next;
  try { ipcRenderer.send('lw:editing', next); } catch {}
  checkProtection();
}
function focusIn(event) {
  const target = event.composedPath?.()[0] || event.target;
  setEditing(Boolean(target?.isContentEditable || target?.matches?.('input, textarea, select, [role="textbox"]')));
}
function focusOut() { setEditing(false); }
const editingFrames = new WeakSet();
function watchFrameEditing(frame) {
  if (frame?.tagName !== 'IFRAME') return;
  try {
    const doc = frame.contentDocument;
    if (doc && !editingFrames.has(doc)) {
      editingFrames.add(doc);
      doc.addEventListener('pointerdown', notifyHostInteract, {capture:true, passive:true});
      doc.addEventListener('focusin', focusIn, true);
      doc.addEventListener('focusout', focusOut, true);
    }
    if (document.activeElement === frame) focusIn({target:doc?.activeElement});
  } catch { /* no access to a third-party editor */ }
}

const YT_ERROR = '#movie_player .ytp-error, .ytp-error-content-wrap, #movie_player .ytp-offline-slate, ytd-player-error-message-renderer, .yt-playability-error-supported-renderers';
const TRANSIENT_ISSUES = new Set(['network', 'decode', 'player']);
function visiblePrompt(node) {
  if (!node.getClientRects().length || node.closest?.('[hidden], [aria-hidden="true"]')) return false;
  const css = window.getComputedStyle?.(node);
  return !css || (css.visibility !== 'hidden' && css.opacity !== '0');
}

function playerIssue() {
  // Read only visible player messages. Never forward page text or playback IDs.
  for (const node of document.querySelectorAll(YT_ERROR)) {
    if (!visiblePrompt(node)) continue;
    const message = (node.innerText ?? node.textContent ?? '').trim().slice(0, 700);
    if (!message) continue;
    if (/sign in|log in|verify|not a bot|age.restrict|member[s -]+only|ad block|登录|登入|验证|驗證|会员专|會員專|年[齡龄]|[广廣]告[拦攔]截|ログイン|メンバー限定/i.test(message)) return 'restricted';
    if (/private video|video is private|removed|copyright|in your (?:country|region)|已移除|私享|私人|版[权權]|地[区區]|非公開/i.test(message)) return 'unavailable';
    if (/live (?:stream|event) (?:has )?ended|直播[已經经]*[結结]束|ライブ配信は終了/i.test(message)) return 'ended';
    if (/waiting for|scheduled for|(?:live|premiere) in|stream (?:will )?start|尚未开播|尚未開播|預定|预定|等待.*(?:播|開始)|配信予定/i.test(message)) return 'upcoming';
    if (/internet|connection|network error|you[’']?re offline|网络|網路|網絡|オフライン/i.test(message)) return 'network';
    if (/an error occurred|something went wrong|playback error|try again later|[发發]生了?[错錯][误誤]|播放[錯错]|稍[后後].{0,5}(?:再[试試]|重[试試])|エラーが発生|(?:playback|播放|再生)\s*ID/i.test(message)) return 'player';
    return 'unavailable';
  }
  return '';
}

function hasVisibleDialog(issue) {
  for (const el of document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"], yt-confirm-dialog-renderer, ytd-consent-bump-v2-lightbox, .passport-login-container, .bili-mini-mask, .bili-dialog-bomb')) {
    if (!(issue && el.closest?.(YT_ERROR)) && visiblePrompt(el)) return true;
  }
  return false;
}

function checkProtection() {
  if (!configured || currentMode === 'original' || IS_DEMO) return '';
  const issue = IS_YT ? playerIssue() : '';
  const prompted = editing || Boolean(issue && !TRANSIENT_ISSUES.has(issue)) ||
    /\/(?:login|signin|passport|consent|account)(?:[/?#]|$)/i.test(location.pathname) ||
    hasVisibleDialog(issue);
  if (protectedPage !== prompted) {
    protectedPage = prompted;
    notify('tile-protected', prompted);
  }
  return issue;
}
const YT_MESSAGE = 'yt-live-chat-text-message-renderer,yt-live-chat-paid-message-renderer';
const BILI_MESSAGE = '.chat-item.danmaku-item, .chat-item[data-danmaku]';

function clearBullets() {
  document.getElementById('lw-yt-danmaku-layer')?.remove();
  setStyleTag(document, 'lw-yt-danmaku-css', '');
  laneReleaseAt = [];
}

function getLayer() {
  let layer = document.getElementById('lw-yt-danmaku-layer');
  if (!layer && document.body) {
    setStyleTag(document, 'lw-yt-danmaku-css', YT_DANMAKU_OVERLAY_CSS);
    layer = document.createElement('div');
    layer.id = 'lw-yt-danmaku-layer';
    document.body.appendChild(layer);
  }
  const height = (prefs.area * 100) + 'vh';
  if (layer && layer.style.height !== height) layer.style.height = height;
  return layer;
}

// Reserve free lanes once per mutation delivery. A full layer never prevents
// the same messages from reaching the chat panel.
function queueBullet(batch, node, text, isSuperChat) {
  if (!batch.items) {
    batch.items = [];
    batch.now = performance.now();
    batch.width = innerWidth;
    batch.laneHeight = Math.ceil(prefs.fontSize * 1.55);
    batch.lanes = Math.max(1, Math.floor((innerHeight * prefs.area - 8) / batch.laneHeight));
    batch.nextLane = 0;
  }
  while (batch.nextLane < batch.lanes && laneReleaseAt[batch.nextLane] > batch.now) batch.nextLane++;
  if (batch.nextLane >= batch.lanes) return;
  if (!batch.layer) {
    batch.layer = getLayer();
    batch.available = batch.layer ? Math.min(batch.lanes * 5, 100) - batch.layer.childElementCount : 0;
  }
  if (batch.items.length >= batch.available) return;
  const lane = batch.nextLane++;
  const isMember = !isSuperChat && node.querySelector('yt-live-chat-author-badge-renderer[type="member"]');
  const bullet = document.createElement('div');
  bullet.className = 'lw-dm-bullet' + (isSuperChat ? ' lw-dm-superchat' : isMember ? ' lw-dm-member' : '');
  bullet.style.fontSize = prefs.fontSize + 'px';
  bullet.style.opacity = prefs.opacity;
  bullet.style.top = 5 + lane * batch.laneHeight + 'px';
  bullet.textContent = text.slice(0, 100);
  batch.items.push({ lane, bullet });
}

function renderBullets(batch) {
  if (!batch?.items?.length) return;
  // Separate writes, geometry reads and animation starts. Chromium can lay
  // out the whole batch once while still measuring exact per-message widths.
  for (const item of batch.items) batch.layer.appendChild(item.bullet);
  for (const item of batch.items) item.width = item.bullet.offsetWidth || 150;
  const speed = Math.max(48, batch.width * 0.14) * prefs.speed;
  const now = performance.now();
  for (const { lane, bullet, width } of batch.items) {
    const distance = batch.width + width + 16;
    laneReleaseAt[lane] = now + 1000 * (width + 48 / prefs.density) / speed;
    const anim = bullet.animate(
      [{ transform: 'translate3d(0,0,0)' }, { transform: 'translate3d(-' + distance + 'px,0,0)' }],
      { duration: 1000 * distance / speed, easing: 'linear' }
    );
    anim.onfinish = () => bullet.remove();
  }
}

function readChat(node, batch) {
  const id = node.id || node.dataset?.id;
  if (id && seenIds.has(id)) return;
  let text = '';
  let isSuperChat = false;
  if (IS_YT) {
    const msg = node.querySelector('#message');
    if (!msg) return;
    for (const child of msg.childNodes) text += child.tagName === 'IMG' ? child.alt || '' : child.textContent || '';
    isSuperChat = node.tagName === 'YT-LIVE-CHAT-PAID-MESSAGE-RENDERER';
    const amount = isSuperChat && node.querySelector('#purchase-amount')?.textContent?.trim();
    if (amount) text = '[' + amount + '] ' + text;
  } else {
    text = node.dataset.danmaku || node.querySelector('.danmaku-content,.danmaku-item-right .text,.text')?.textContent || '';
  }
  text = text.trim().slice(0, 250);
  if (!text) return;
  if (id) {
    if (seenIds.size === recentIds.length) seenIds.delete(recentIds[nextId]);
    recentIds[nextId] = id;
    nextId = (nextId + 1) % recentIds.length;
    seenIds.add(id);
  }
  if (filters.length) {
    const normalized = text.toLowerCase();
    for (const word of filters) if (normalized.includes(word)) return;
  }
  if (batch) queueBullet(batch, node, text, isSuperChat);
  if (!prefs.chatOpen) return;
  if (chatQueue.length >= 24) chatQueue.shift();
  chatQueue.push({ text, isSuperChat });
  if (flushTimer === null) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const batch = chatQueue.splice(0);
      if (prefs.chatOpen && currentMode !== 'original' && batch.length) notify('tile-chat', batch);
    }, 200);
  }
}

function observeChat(target) {
  if (target === chatTarget) return;
  chatObserver?.disconnect();
  chatObserver = null;
  chatTarget = target;
  if (!target) return;
  const selector = IS_YT ? YT_MESSAGE : BILI_MESSAGE;
  chatObserver = new MutationObserver(records => {
    const batch = IS_YT && currentMode === 'danmaku' ? {} : null;
    for (const record of records) {
      for (const added of record.addedNodes) {
        if (added.nodeType !== 1) continue;
        if (added.matches(selector)) readChat(added, batch);
        else for (const child of added.querySelectorAll(selector)) readChat(child, batch);
      }
    }
    renderBullets(batch);
  });
  chatObserver.observe(target, { childList: true, subtree: !IS_YT });
}

function syncChat() {
  const needYtChat = IS_YT && (currentMode === 'chat' || currentMode === 'danmaku' || prefs.chatOpen && currentMode === 'pure');
  let doc = null;
  if (needYtChat) {
    try { doc = document.querySelector('iframe#chatframe')?.contentDocument || null; } catch {}
  }
  if (chatDocument !== doc) {
    try {
      chatDocument?.removeEventListener('pointerdown', notifyHostInteract, true);
      if (chatDocument) setStyleTag(chatDocument, 'lw-yt-chat-readonly', '');
    } catch {}
    chatDocument = doc;
    doc?.addEventListener('pointerdown', notifyHostInteract, { capture: true, passive: true });
    observeChat(null);
  }
  if (doc) {
    setStyleTag(doc, 'lw-yt-chat-readonly', currentMode === 'chat' ? YT_CHATFRAME_READONLY_CSS : '');
    if (currentMode === 'danmaku' || prefs.chatOpen) {
      const selector = '#items.yt-live-chat-item-list-renderer,yt-live-chat-item-list-renderer #items';
      const first = doc.getElementById('items');
      observeChat(first?.matches(selector) ? first : doc.querySelector(selector));
      return;
    }
  }
  if (IS_BILI && prefs.chatOpen && currentMode !== 'original') {
    observeChat(document.querySelector('#chat-history-list,.chat-history-list,.chat-history-panel'));
    return;
  }
  observeChat(null);
}

function applyMode() {
  if (!configured || !document.body) return;
  if (IS_BILI) applyBilibiliMode();
  if (IS_YT) {
    const styles = { chat: YT_CSS_CHAT, danmaku: YT_CSS_DANMAKU, pure: prefs.chatOpen ? YT_CSS_DANMAKU : YT_CSS_PURE };
    setStyleTag(document, 'lw-platform-style', styles[currentMode]);
    if (currentMode !== 'danmaku') clearBullets();
  }
  if (IS_DEMO) document.documentElement.dataset.mode = currentMode;
  syncChat();
  if (currentMode !== 'original') requestAnimationFrame(triggerLayoutResize);
}

function setPrefs(data) {
  const chatWasOpen = prefs.chatOpen;
  const oldWords = prefs.blockedWords;
  prefs = {
    speed: clamp(data.speed, 0.25, 3, prefs.speed),
    area: clamp(data.area, 0.1, 1, prefs.area),
    density: clamp(data.density, 0.1, 3, prefs.density),
    opacity: clamp(data.opacity, 0, 1, prefs.opacity),
    fontSize: clamp(data.fontSize, 10, 42, prefs.fontSize),
    blockedWords: typeof data.blockedWords === 'string' ? data.blockedWords : prefs.blockedWords,
    chatOpen: data.chatOpen ?? prefs.chatOpen,
    performanceMode: data.performanceMode || prefs.performanceMode,
    autoRetry: data.autoRetry ?? prefs.autoRetry
  };
  if (oldWords !== prefs.blockedWords) {
    filters = prefs.blockedWords.toLowerCase().split(/[\n,，]/).map(w => w.trim()).filter(Boolean).slice(0, 100);
  }
  if (!prefs.chatOpen) chatQueue.length = 0;
  if (chatWasOpen !== prefs.chatOpen && configured) applyMode();
  else if (configured) syncChat();
}



// Playback health is driven by the primary video, never by DOM readiness.
let observedPlayback = '';
let observedReason = '';
let framePresented = false;
let frameToken = null;
let priorSample = null;
let progressAt = 0;
let canAutoplay = false;
let playbackWatch = null;
let currentFps = 0;
let lastGapSeek = -Infinity;
let lastInput = -Infinity;
let pendingStop = null;

function clearPendingStop() {
  clearTimeout(pendingStop);
  pendingStop = null;
}

function report(status, reason = '') {
  if (!configured || (observedPlayback === status && observedReason === reason)) return;
  observedPlayback = status;
  observedReason = reason;
  notify('tile-playback', {
    status, width: media?.videoWidth || 0, height: media?.videoHeight || 0,
    reason, networkError: status === 'failed' && TRANSIENT_ISSUES.has(reason)
  });
}

function reportFailure(issue = checkProtection()) {
  if (issue === 'ended') return report('ended', issue);
  if (issue) return report('failed', issue);
  const code = media?.error?.code;
  // A source replacement aborts the previous resource, often between an ad and
  // the live video. Allow the new resource to produce a frame before retrying.
  if (IS_YT && code === 1) return report('first-frame');
  const reason = code === 2 ? 'network' : IS_YT && code === 3 ? 'decode' : '';
  report('failed', reason);
}

function presentFrame() {
  if (media.error || media.ended || pendingStop !== null && media.paused) return;
  framePresented = true;
  progressAt = performance.now();
  report(media.paused ? 'paused' : 'playing');
}

function requestFrame(resuming = false) {
  if (!media || (framePresented && !resuming) || frameToken !== null || !media.requestVideoFrameCallback) return;
  const video = media;
  frameToken = video.requestVideoFrameCallback(() => {
    if (media !== video) return;
    frameToken = null;
    presentFrame();
  });
}

function resetFrames() {
  clearPendingStop();
  if (frameToken !== null) media?.cancelVideoFrameCallback?.(frameToken);
  frameToken = null;
  framePresented = false;
  priorSample = null;
  currentFps = 0;
  progressAt = performance.now();
}

function autoplayOnce() {
  if (!canAutoplay || !media || media.readyState < 2 || media.error) return;
  canAutoplay = false;
  if (currentMode === 'original' || !media.paused || media.ended) return;
  if (IS_YT && (checkProtection() || protectedPage)) return;
  const video = media;
  video.play().catch(error => {
    if (video !== media || !video.paused || video.ended || error?.name === 'AbortError') return;
    if (video.error) reportFailure();
    else report('paused');
  });
}

function watchVideo() {
  // A preview in the recommendations can advance even while the main video
  // has failed. Its playback is never evidence that the tile has recovered.
  const video = IS_YT
    ? document.querySelector('#movie_player video.html5-main-video') || document.querySelector('#movie_player video, #player .html5-video-player video')
    : document.querySelector('#live-player video,.live-player-mounter video') || document.querySelector('video');
  if (media === video) return;
  resetFrames();
  lastGapSeek = -Infinity;
  playbackWatch?.abort();
  media = video;
  report('first-frame');
  if (!video) return;
  canAutoplay = currentMode !== 'original';
  playbackWatch = new AbortController();
  const listen = (name, callback) => video.addEventListener(name, callback, { signal: playbackWatch.signal });
  listen('playing', () => {
    clearPendingStop();
    if (IS_YT && currentMode !== 'original' && video.requestVideoFrameCallback) {
      requestFrame(true);
      return;
    }
    progressAt = performance.now();
    if (framePresented || !video.requestVideoFrameCallback && video.readyState >= 2) presentFrame();
    else requestFrame();
  });
  listen('loadeddata', () => { applyVolume(true); autoplayOnce(); requestFrame(); });
  listen('canplay', autoplayOnce);
  listen('waiting', () => {
    if (framePresented && !video.paused && !video.error && !video.ended) {
      checkProtection();
      report('buffering');
    }
  });
  // During a source reset YouTube sends pause/ended just before emptied. A
  // false user pause would permanently disable the host's recovery timer.
  function stop(status) {
    canAutoplay = false;
    if (!IS_YT || currentMode === 'original') return report(status);
    clearPendingStop();
    const confirm = () => {
      pendingStop = null;
      if (media !== video || video.error) return;
      const issue = checkProtection();
      if (issue) return reportFailure(issue);
      if (video.ended) report('ended');
      else if (video.paused && video.readyState > 0) report('paused');
    };
    if (performance.now() - lastInput < 1200) confirm();
    else pendingStop = setTimeout(confirm, 600);
  }
  listen('pause', () => {
    canAutoplay = false;
    if (!video.ended && !video.error && (framePresented || video.readyState >= 2)) stop('paused');
  });
  listen('ended', () => stop('ended'));
  listen('error', () => { clearPendingStop(); reportFailure(); });
  listen('emptied', () => {
    const interrupted = IS_YT && currentMode !== 'original' && framePresented &&
      ['playing', 'buffering'].includes(observedPlayback);
    resetFrames();
    const issue = IS_YT ? checkProtection() : '';
    if (issue) reportFailure(issue);
    else if (interrupted) {
      // Resume once when the same element gets a replacement source. Leave
      // interactive prompts, ad breaks and deliberate stops to the site.
      canAutoplay = prefs.autoRetry && !protectedPage && performance.now() - lastInput > 1200 &&
        !document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');
      report('buffering');
    } else report('first-frame');
  });
  applyVolume(true);
  autoplayOnce();
  requestFrame();
}

function livePlayer(player) {
  // YouTube also uses finite-duration DVR windows without the ytp-live class.
  return media.duration === Infinity || player.classList.contains('ytp-live') ||
    Boolean(player.querySelector('.ytp-live-badge')?.getClientRects().length);
}

// A live MSE player can get stuck at a gap after a short fetch interruption.
// Move only into a *buffered* and seekable segment. Never skip buffered
// content, touch ads, or chase the live edge on a deliberately delayed stream.
function bridgeLiveGap(now) {
  if (!IS_YT || currentMode === 'original' || !prefs.autoRetry || protectedPage ||
      media.seeking || media.paused || media.readyState < 1 || media.readyState > 2 ||
      now - progressAt < 6500 || now - lastInput < 12000 || now - lastGapSeek < 30000) return;
  const player = document.getElementById('movie_player');
  if (!player || player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting') ||
      !livePlayer(player)) return;
  const { buffered, seekable, currentTime } = media;
  if (!buffered?.length || !seekable?.length) return;
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i);
    if (buffered.end(i) <= currentTime + 0.1) continue;
    if (start <= currentTime || buffered.end(i) - start < 0.8) return;
    if (start - currentTime > 15 && currentTime >= seekable.start(0)) return;
    const target = start + 0.15;
    for (let j = 0; j < seekable.length; j++) {
      if (target < seekable.start(j) || target >= seekable.end(j)) continue;
      lastGapSeek = now;
      try { media.currentTime = target; } catch { /* the available range moved */ }
      return;
    }
    return;
  }
}

// Keep only a playback position for the specific watch page the host opened.
// A finite duration alone is insufficient: DVR live players can expose one
// too, and the very same element is used for unrelated ad media.
function replayPosition() {
  if (!IS_YT || currentMode === 'original' || protectedPage || location.pathname !== '/watch' ||
      observedPlayback !== 'playing' || !framePresented || !media.videoWidth || !media.videoHeight ||
      media.paused || media.ended || media.error || media.seeking || media.readyState < 2) return;
  const { duration, currentTime, seekable } = media;
  const second = Math.floor(currentTime);
  if (!Number.isFinite(duration) || !Number.isFinite(second) || second < 1 || currentTime >= duration ||
      !seekable?.length || seekable.start(0) > 1) return;
  const id = location.search?.match(/[?&]v=([a-zA-Z0-9_-]{11})(?:&|$)/)?.[1];
  if (!id) return;
  const player = document.getElementById('movie_player');
  if (!player?.contains(media) || player.closest('ytd-watch-flexy[video-id]')?.getAttribute('video-id') !== id ||
      player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting') || livePlayer(player)) return;
  // While YouTube is creating controls, even a live stream can briefly have
  // no badge. Require positive evidence of a replay before offering a resume.
  if (!player.querySelector('.ytp-time-duration')?.getClientRects().length) return;
  for (let i = 0; i < seekable.length; i++) {
    if (second >= seekable.start(i) && currentTime < seekable.end(i)) {
      return { resumeAt:second, resumeVideoId:id };
    }
  }
}

function samplePlayback(issue) {
  if (issue) return reportFailure(issue);
  if (!media) return;
  const quality = media.getVideoPlaybackQuality?.();
  const total = quality?.totalVideoFrames || 0;
  const dropped = quality?.droppedVideoFrames || 0;
  const now = performance.now();
  const time = media.currentTime;
  // Chromium counts dropped frames in totalVideoFrames. Audio may continue
  // advancing currentTime on a frozen picture, even during decoder failure.
  const displayed = Math.max(0, total - dropped);
  const checkFrames = IS_YT && currentMode !== 'original' && quality && !(document.hidden && framePresented);
  const advancing = priorSample && (checkFrames
    ? displayed > priorSample.displayed
    : time !== priorSample.time || total > priorSample.total);
  if (priorSample) currentFps = Math.max(0, Math.round(1000 * (displayed - priorSample.displayed) / Math.max(1, now - priorSample.now)));
  if (media.error) reportFailure(issue);
  else if (media.ended && pendingStop === null) report('ended');
  else if (media.paused && media.readyState >= 2 && pendingStop === null) report('paused');
  else if (!media.paused && media.readyState >= 2 && (advancing || !framePresented && displayed > 0)) presentFrame();
  else if (!media.paused && now - progressAt > 4500) {
    if (framePresented) report('buffering');
    bridgeLiveGap(now);
  }
  else if (media.paused && media.readyState === 0 && IS_YT && currentMode !== 'original' &&
      observedPlayback === 'playing' && now - progressAt > 4500) report('buffering');
  priorSample = { total, displayed, now, time };
  notify('tile-stats', {
    width: media.videoWidth, height: media.videoHeight,
    total, dropped, fps: currentFps, ...replayPosition()
  });
}

function sendTitle() {
  const title = document.title.replace(/ - 哔哩哔哩直播.*$/i, '').replace(/ - YouTube$/i, '').trim();
  if (title && !IS_DEMO) notify('tile-meta', { title: title.slice(0, 180) });
}

function tick() {
  if (!configured) return;
  const issue = checkProtection();
  watchVideo();
  samplePlayback(issue);
  if (currentMode !== 'original') {
    if (IS_BILI) unwrapActivityPlayer();
    if (IS_YT || prefs.chatOpen) syncChat();
  }
  timer = setTimeout(tick, prefs.performanceMode === 'many' ? 3600 : 1800);
}

function configure(data) {
  if (!supported || !data) return;
  observedPlayback = '';
  currentMode = ['danmaku', 'chat', 'pure', 'original'].includes(data.mode) ? data.mode : 'original';
  hostAudioMuted = Boolean(data.hostAudioMuted);
  targetVolume = clamp(data.volume, 0, 1, 1);
  setPrefs(data);
  configured = true;
  applyMode();
  sendTitle();
  clearTimeout(timer);
  tick();
  applyVolume(true);
}

if (supported) {
  window.addEventListener('pointerdown', notifyHostInteract, { capture: true, passive: true });
  if (IS_YT) {
    const markInput = event => { if (event.isTrusted) lastInput = performance.now(); };
    window.addEventListener('pointerdown', markInput, { capture: true, passive: true });
    window.addEventListener('keydown', markInput, { capture: true, passive: true });
  }
  document.addEventListener('focusin', focusIn, true);
  document.addEventListener('focusout', focusOut, true);
  document.addEventListener('load', event => watchFrameEditing(event.target), true);
  window.addEventListener('blur', () => setTimeout(() => watchFrameEditing(document.activeElement), 0));
  ipcRenderer.on('lw:config', (_event, data) => configure(data));
  ipcRenderer.on('lw:set-mode', (_event, mode) => {
    if (!configured || !['danmaku', 'chat', 'pure', 'original'].includes(mode)) return;
    currentMode = mode;
    if (mode === 'original') { chatQueue.length = 0; canAutoplay = false; }
    applyMode();
  });
  ipcRenderer.on('lw:set-volume', (_event, volume, muted) => {
    const changed = targetVolume !== volume;
    targetVolume = clamp(volume, 0, 1, targetVolume);
    // A mixer update carries both values, so a slider drag needs only one IPC.
    if (typeof muted === 'boolean') hostAudioMuted = muted;
    applyVolume(muted === false, changed);
  });
  ipcRenderer.on('lw:set-host-muted', (_event, muted) => {
    hostAudioMuted = Boolean(muted);
    if (!hostAudioMuted) applyVolume(true);
  });
  ipcRenderer.on('lw:danmaku-prefs', (_event, data) => setPrefs(data || {}));
  const onVideo = e => {
    if (configured && e.target?.tagName === 'VIDEO' && media !== e.target) watchVideo();
  };
  document.addEventListener('loadedmetadata', onVideo, true);
  document.addEventListener('playing', onVideo, true);
  window.addEventListener('DOMContentLoaded', () => {
    const title = document.querySelector('title');
    if (title) new MutationObserver(sendTitle).observe(title, { childList: true, subtree: true, characterData: true });
  }, { once: true });
  window.addEventListener('yt-navigate-finish', () => {
    if (!configured) return;
    seenIds.clear();
    recentIds.fill(undefined);
    nextId = 0;
    observeChat(null);
    applyMode();
    watchVideo();
    sendTitle();
  });
  window.addEventListener('pagehide', () => {
    setEditing(false);
    clearPendingStop();
    clearTimeout(timer);
    clearTimeout(flushTimer);
    observeChat(null);
  });
  window.addEventListener('pageshow', e => {
    if (e.persisted && configured) { flushTimer = null; applyMode(); tick(); }
  });
}

