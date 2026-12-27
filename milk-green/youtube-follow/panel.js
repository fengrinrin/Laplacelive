'use strict';

(() => {
  if (window !== top || !liveWallLink(location.href)) return;
  const initialURL = location.href;
  const expires = Date.now() + 120000;
  const host = document.createElement('aside');
  host.setAttribute('aria-label', 'LaplaceLive 订阅同步');
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = [
    ':host { all: initial; position: fixed; right: 18px; bottom: 18px; z-index: 2147483647; color-scheme: light; }',
    'section { width: min(312px, calc(100vw - 72px)); padding: 16px; color: #163253; background: #f7fbff;',
    '  border: 1px solid #d2e2f0; border-radius: 14px; box-shadow: 0 8px 38px #0005; font: 14px/1.55 system-ui,sans-serif; }',
    'strong { font-size: 16px; } p { margin: 8px 0; } small { display: block; font-size: 12px; color: #475f7a; }',
    'button { width: 100%; margin-top: 12px; padding: 9px; border: 0; border-radius: 8px;',
    '  background: #155ebf; color: #ffffff; font: inherit; font-weight: 650; cursor: pointer; }',
    'button:disabled { background: #e3edf8; color: #445b78; cursor: default; }',
    'button:enabled:hover { background: #104a96; } button:focus-visible { outline: 2px solid #137eac; outline-offset: 3px; }'
  ].join('\n');
  const panel = document.createElement('section');
  const title = document.createElement('strong');
  title.textContent = 'LaplaceLive · 订阅直播';
  const info = document.createElement('p');
  info.setAttribute('role', 'status');
  const detail = document.createElement('small');
  detail.textContent = '仅发送主播名、标题和视频 ID 至本机。请在两分钟内确认。';
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '同步到 LaplaceLive';
  panel.append(title, info, detail, button);
  root.append(style, panel);
  document.body.append(host);

  let busy = false;
  let done = false;
  let failed = false;
  function active() {
    if (location.href === initialURL && host.isConnected) return true;
    clearInterval(timer);
    window.removeEventListener('hashchange', active);
    window.removeEventListener('popstate', active);
    document.removeEventListener('yt-navigate-finish', active);
    host.remove();
    return false;
  }
  function refresh() {
    if (!active() || busy || done) return;
    if (Date.now() >= expires) {
      clearInterval(timer);
      button.disabled = true;
      info.textContent = '同步已超时，请从 LaplaceLive 重新打开。';
      return;
    }
    const { rooms, hint } = liveWallFeed();
    const text = hint || (failed ? '同步失败，请重试或从 LaplaceLive 重新打开。' :
      '已识别 ' + rooms.length + ' 场直播。' + (rooms.length === 200 ? '已达同步上限。' : '下滑可加载更多。'));
    if (info.textContent !== text) info.textContent = text;
    button.disabled = !rooms;
    return rooms;
  }
  const timer = setInterval(() => {
    if (active() && !document.hidden) refresh();
  }, 1500);
  window.addEventListener('hashchange', active);
  window.addEventListener('popstate', active);
  document.addEventListener('yt-navigate-finish', active);
  button.addEventListener('click', async event => {
    if (!event.isTrusted || busy || done || !active()) return;
    const rooms = refresh();
    if (!rooms?.length) return;
    busy = button.disabled = true;
    info.textContent = '正在发送至本机…';
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'sync-live', rooms });
      done = reply?.ok === true;
    } catch { /* Closed or expired local sync window. */ }
    busy = false;
    if (!active()) return;
    if (done) {
      clearInterval(timer);
      info.textContent = '已同步 ' + rooms.length + ' 场直播，可以关闭此页。';
      button.textContent = '已同步';
      detail.hidden = true;
    } else {
      failed = true;
      button.textContent = '重试同步';
      refresh();
    }
  });
  refresh();
})();
