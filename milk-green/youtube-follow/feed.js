'use strict';

// Only inspect visible subscription video cards. A live avatar or the word
// "live" in a title can also appear next to a recording.
function liveWallFeed() {
  const signedOut = document.querySelector(
    'ytd-masthead a[href^="https://accounts.google.com/"], ytd-masthead a[href^="/signin"]'
  );
  if (signedOut && !signedOut.closest('[hidden]')) return { hint: '请在浏览器登录 YouTube，再从 LaplaceLive 打开同步页。' };
  const feed = document.querySelector('ytd-browse[page-subtype="subscriptions"]:not([hidden])');
  if (!feed) return { hint: '等待订阅页加载。请确认已登录 YouTube。' };

  const videos = new Map();
  const cards = feed.querySelectorAll(
    'ytd-rich-item-renderer, yt-lockup-view-model, ytd-grid-video-renderer, ytd-video-renderer'
  );
  for (const card of cards) {
    if (videos.size === 200) break;
    if (card.closest('[hidden], [inert], [aria-hidden="true"], ytd-ad-slot-renderer, ytd-promoted-video-renderer')) continue;
    if (card.querySelector('yt-lockup-view-model')) continue;
    if (card.querySelector(
      '[overlay-style="UPCOMING"], .ytBadgeShapeThumbnailUpcoming, .yt-badge-shape--thumbnail-upcoming,' +
      '.ytBadgeShapeMembership, .yt-badge-shape--membership, .badge-style-type-members-only,' +
      'ytd-upcoming-event-renderer, ytd-toggle-button-renderer[is-reminder]'
    )) continue;
    const live = card.querySelector(
      '.ytBadgeShapeThumbnailLive, .yt-badge-shape--thumbnail-live, .badge-style-type-live-now,' +
      '.badge-style-type-live-now-alternate, ytd-thumbnail-overlay-time-status-renderer[overlay-style="LIVE"]'
    );
    if (live?.closest('[hidden]')) continue;
    if (!live && !Array.from(card.querySelectorAll(
      'yt-thumbnail-view-model badge-shape, ytd-thumbnail-overlay-time-status-renderer'
    )).some(node => !node.closest('[hidden]') &&
      /^(live( now)?|正在直播|直播中|現正直播|直播|ライブ(配信中)?|실시간)$/i.test(node.textContent.trim()))) continue;

    const heading = card.querySelector(
      '#video-title-link, #video-title, .ytLockupMetadataViewModelTitle, .yt-lockup-metadata-view-model__title, h3'
    );
    const anchor = heading?.closest('a[href]') || heading?.querySelector('a[href]') ||
      card.querySelector('a[href^="/watch?"], a[href^="/live/"]');
    if (!anchor) continue;
    let url;
    try { url = new URL(anchor.getAttribute('href'), 'https://www.youtube.com'); } catch { continue; }
    if (url.origin !== 'https://www.youtube.com' || url.username || url.password) continue;
    const id = url.pathname === '/watch' && url.searchParams.getAll('v').length === 1
      ? url.searchParams.get('v') : /^\/live\/([^/]+)$/.exec(url.pathname)?.[1];

    const channelLinks = card.querySelectorAll(
      'ytd-channel-name, a[href^="/@"], a[href^="/channel/"], a[href^="/user/"], a[href^="/c/"]'
    );
    const name = Array.from(channelLinks, node => node.textContent.trim()).find(Boolean) ||
      card.querySelector('.ytContentMetadataViewModelMetadataRow > span, .yt-content-metadata-view-model__metadata-row > span')?.textContent;
    const title = heading?.textContent.trim() || heading?.getAttribute('title') || anchor.getAttribute('title');
    const room = liveWallRoom(id, name, title);
    if (room) videos.set(id, room);
  }
  if (!videos.size) return { hint: '暂未识别到直播。向下滚动可加载更多订阅。' };
  return { rooms: [...videos.values()] };
}
