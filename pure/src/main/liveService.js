const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const ytHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const shortHosts = new Set(['b23.tv', 'www.b23.tv']);
const handlePattern = /^@[\p{L}\p{M}\p{N}._·-]{1,100}$/u;
const videoPattern = /^[A-Za-z0-9_-]{6,20}$/;
const channelIDPattern = /^UC[A-Za-z0-9_-]{22}$/;
const playerAssignment = /(?:^|[;>\n])[ \t]*(?:(?:var|const|let)\s+)?(?:(?:window\.)?ytInitialPlayerResponse|window\s*\[\s*["']ytInitialPlayerResponse["']\s*\])\s*=\s*(?=\{)/;
const channelAssignment = /(?:^|[;>\n])[ \t]*(?:(?:var|const|let)\s+)?(?:(?:window\.)?ytInitialData|window\s*\[\s*["']ytInitialData["']\s*\])\s*=\s*(?=\{)/;

function prepareInput(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const input = String(raw).trim();
  if (input.length > 4096) return '';
  // Shared messages sometimes contain a caption and trailing punctuation.
  const url = input.match(/(?:^|[\s，：。】）(（])((?:https?:\/\/)[^\s，。！？、【】（）<>"]+)/i);
  return url ? url[1].replace(/[),.!?;]+$/, '') : input;
}

function parseURL(input) {
  if (!input || /[\s\\\u0000-\u001f]/.test(input)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input);
    if (url.username || url.password || url.port) return null;
    return url;
  } catch { return null; }
}

function biliRoom(id) {
  if (!/^\d{1,12}$/.test(id) || Number(id) === 0) return null;
  const key = String(Number(id));
  return { platform: 'bilibili', roomKey: key, url: 'https://live.bilibili.com/' + key, displayId: key };
}

function videoRoom(videoId) {
  if (!videoPattern.test(videoId)) return null;
  return {
    platform: 'youtube', roomKey: 'video:' + videoId, displayId: videoId,
    url: 'https://www.youtube.com/watch?v=' + videoId, videoId, isChannelLive: false
  };
}

function channelRoom(id, type = '') {
  if (!type ? !handlePattern.test(id) : !/^[\p{L}\p{M}\p{N}._·-]{1,120}$/u.test(id)) return null;
  if (id === '.' || id === '..') return null;
  const segment = encodeURIComponent(id).replace(/^%40/, '@');
  return {
    platform: 'youtube', roomKey: 'channel:' + id, displayId: id, isChannelLive: true,
    url: 'https://www.youtube.com/' + (type ? type + '/' : '') + segment + '/live'
  };
}

function parseRoomInput(rawInput) {
  const input = prepareInput(rawInput);
  if (!input) return null;
  if (/^\d+$/.test(input)) return biliRoom(input);
  if (input.startsWith('@')) return channelRoom(input.normalize('NFC'));
  const parsed = parseURL(input);
  if (!parsed) return null;
  const { hostname, pathname, searchParams } = parsed;
  if (hostname === 'live.bilibili.com') {
    const match = pathname.match(/^\/(?:(?:blanc|h5)\/)?(\d{1,12})\/?$/);
    return match ? biliRoom(match[1]) : null;
  }
  const segments = pathname.replace(/^\/|\/$/g, '').split('/');
  if (hostname === 'youtu.be' && segments.length === 1) return videoRoom(segments[0]);
  if (!ytHosts.has(hostname)) return null;
  const [type, value = ''] = segments;
  if (type === 'watch' && segments.length === 1) return videoRoom(searchParams.get('v') || '');
  if (['live', 'embed', 'shorts'].includes(type) && segments.length === 2) return videoRoom(value);
  try {
    const handle = decodeURIComponent(type).normalize('NFC');
    if (handle.startsWith('@') && (segments.length === 1 || (segments.length === 2 && ['live', 'streams'].includes(value)))) {
      return channelRoom(handle);
    }
    if (segments.length === 2 || (segments.length === 3 && ['live', 'streams'].includes(segments[2]))) {
      if (type === 'channel' && /^UC[A-Za-z0-9_-]+$/.test(value)) return channelRoom(value, type);
      if (type === 'c' || type === 'user') return channelRoom(decodeURIComponent(value).normalize('NFC'), type);
    }
  } catch { /* malformed percent encoding */ }
  return null;
}

async function withDeadline(ms, work) {
  const controller = new AbortController();
  let timeout;
  try {
    return await Promise.race([
      work(controller.signal),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          reject(new Error('检测超时'));
          controller.abort();
        }, ms);
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

// The session determines proxy and partition. Never copy cookies or request headers to logs.
function getResponse(session, url, init) {
  if (typeof session?.fetch === 'function') return session.fetch(url, init);
  return require('electron').net.fetch(url, init);
}

function readRedirect(session, url, signal) {
  // Electron's redirect event exposes the Location before any follow-up request.
  // Declining followRedirect() cancels the navigation in manual mode.
  const request = require('electron').net.request({ session, url, redirect: 'manual', credentials: 'omit' });
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => request.abort(), { once: true });
    request.on('redirect', (code, _method, location) => resolve({ code, location }));
    request.on('response', () => { resolve(null); request.abort(); });
    request.on('error', reject);
    request.end();
  });
}

async function resolveRoomInput(session, rawInput, redirect = readRedirect) {
  const direct = parseRoomInput(rawInput);
  if (direct) return direct;
  const parsed = parseURL(prepareInput(rawInput));
  if (!parsed || !shortHosts.has(parsed.hostname) || !/^\/[a-zA-Z0-9_-]{2,64}\/?$/.test(parsed.pathname)) return null;
  try {
    return await withDeadline(7000, async (signal) => {
      // Resolve exactly one hop. Do not fetch untrusted redirect targets.
      const shortURL = 'https://b23.tv' + parsed.pathname;
      const redirectInfo = await redirect(session, shortURL, signal);
      if (!redirectInfo?.location || ![301, 302, 303, 307, 308].includes(redirectInfo.code)) return null;
      const result = parseRoomInput(new URL(redirectInfo.location, shortURL).href);
      return result?.platform === 'bilibili' ? result : null;
    });
  } catch { return null; }
}

async function readBody(resp, format) {
  if (!resp.ok) throw new Error('服务响应异常 ' + Number(resp.status || 0));
  const limit = format === 'json' ? 1024 * 1024 : 10 * 1024 * 1024;
  if (Number(resp.headers?.get?.('content-length')) > limit) {
    await resp.body?.cancel?.();
    throw new Error('响应过大');
  }
  if (!resp.body?.getReader) return format === 'json' ? resp.json() : resp.text();
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  let playerFound = false;
  let tail = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('响应过大');
    }
    const chunk = decoder.decode(value, { stream: true });
    text += chunk;
    if (format === 'html') {
      // A watch page can keep streaming recommendations long after the player
      // data has arrived. Avoid letting that tail stall status polling.
      const part = tail + chunk;
      const match = !playerFound && playerAssignment.exec(part);
      if (match) playerFound = true;
      if (playerFound && part.includes('</script>', match ? match.index : 0)) {
        reader.cancel().catch(() => {});
        return text;
      }
      tail = part.slice(playerFound ? -8 : -128);
    }
  }
  text += decoder.decode();
  return format === 'json' ? JSON.parse(text) : text;
}

// Only coalesce concurrent reads of a canonical URL. The room library and
// the subscriptions tab may request the same stream at the same time.
// Keep the proxy/cookie partition boundary and never reuse a completed result.
const requests = new WeakMap();
function request(session, url, format, timeoutMs) {
  if (!session) return readRemote(session, url, format, timeoutMs);
  let pending = requests.get(session);
  if (!pending) requests.set(session, pending = new Map());
  const key = format + ':' + timeoutMs + ':' + url;
  if (!pending.has(key)) {
    const job = readRemote(session, url, format, timeoutMs).finally(() => pending.delete(key));
    pending.set(key, job);
  }
  return pending.get(key);
}

async function readRemote(session, url, format, timeoutMs) {
  return withDeadline(timeoutMs, async (signal) => {
    const headers = {
      'User-Agent': session?.getUserAgent?.() || CHROME_UA,
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
    };
    if (format === 'json') headers.Referer = 'https://live.bilibili.com/';
    else headers.Accept = 'text/html,application/xhtml+xml';
    const options = { headers, signal };
    if (format === 'html') options.cache = 'no-store';
    const resp = await getResponse(session, url, options);
    return readBody(resp, format);
  });
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim().slice(0, 500) : '';
}

function safeImageURL(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) return '';
  try {
    const url = new URL(value.startsWith('//') ? 'https:' + value : value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return '';
    if (!/(^|\.)(hdslb\.com|biliimg\.com|ytimg\.com|ggpht\.com|googleusercontent\.com)$/.test(url.hostname)) return '';
    url.protocol = 'https:';
    return url.href;
  } catch { return ''; }
}

function unknown(room, reason) {
  return { platform: room.platform, roomKey: room.roomKey, state: 'unknown', isLive: null, checkedAt: Date.now(), error: reason };
}

function known(room, isLive, values) {
  return {
    platform: room.platform, roomKey: room.roomKey, isLive,
    state: isLive ? 'live' : 'offline', checkedAt: Date.now(), ...values
  };
}

const profiles = new Map();
async function getProfile(session, uid) {
  const key = String(uid);
  if (!/^\d+$/.test(key)) return {};
  const cached = profiles.get(key);
  if (cached?.expires > Date.now()) return cached.value;
  try {
    const res = await request(session, 'https://api.live.bilibili.com/live_user/v1/Master/info?uid=' + key, 'json', 2400);
    if (res.code === 0 && res.data?.info) {
      const value = { streamer: cleanText(res.data.info.uname), avatar: safeImageURL(res.data.info.face) };
      if (profiles.size >= 500) profiles.delete(profiles.keys().next().value);
      profiles.set(key, { expires: Date.now() + 6 * 3600 * 1000, value });
      return value;
    }
  } catch { /* A missing avatar does not invalidate the live status. */ }
  return cached?.value || {};
}

async function fetchBilibiliStatus(session, room) {
  const data = await request(session, 'https://api.live.bilibili.com/room/v1/Room/get_info?room_id=' + room.roomKey, 'json', 9000);
  const d = data?.data;
  if (data?.code !== 0 || !d || ![0, 1, 2].includes(d.live_status)) return unknown(room, '未获有效开播信息');
  const profile = await getProfile(session, d.uid);
  return known(room, d.live_status === 1, {
    realRoomId: String(d.room_id || room.roomKey), title: cleanText(d.title),
    cover: safeImageURL(d.user_cover || d.keyframe), areaName: cleanText(d.area_name || d.parent_area_name),
    online: Number(d.online) || 0, ...profile
  });
}

// Read the named top-level JSON assignment, never evaluate page script.
function extractInitialJSON(html, assignment) {
  const match = assignment.exec(html);
  if (!match) return null;
  const start = match.index + match[0].length;
  let depth = 0;
  let quoted = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quoted && ch === '\\') { i++; continue; }
    if (ch === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) {
      try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

function channelIdentity(id, profileURL) {
  const channelId = typeof id === 'string' && channelIDPattern.test(id) ? id : '';
  const owner = parseRoomInput(profileURL);
  const handle = owner?.displayId?.startsWith('@') ? owner.displayId : '';
  return { channelId, handle };
}

function channelMatches(room, owner) {
  const key = room.roomKey.slice('channel:'.length);
  if (key.startsWith('@')) return !!owner.handle && key.toLowerCase() === owner.handle.toLowerCase();
  if (room.url?.includes('/channel/') || channelIDPattern.test(key)) return key === owner.channelId;
  // Legacy /user and /c names do not have to equal the channel's current handle.
  return !!owner.channelId;
}

// /live sometimes returns the channel's own streams tab instead of a watch
// page. Only use cards from that selected tab, never shelves or suggestions.
function channelTabStatus(html, room) {
  const data = extractInitialJSON(html, channelAssignment);
  const metadata = data?.metadata?.channelMetadataRenderer;
  const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs;
  if (!metadata || !Array.isArray(tabs)) return unknown(room, '页面未提供频道直播信息');
  const owner = channelIdentity(metadata.externalId, metadata.vanityChannelUrl);
  if (!channelMatches(room, owner)) return unknown(room, '频道信息不匹配');
  const tab = tabs.find(item => item?.tabRenderer?.selected === true)?.tabRenderer;
  const path = tab?.endpoint?.commandMetadata?.webCommandMetadata?.url;
  const items = tab?.content?.richGridRenderer?.contents;
  const streamTarget = typeof path === 'string' && /^\/[^/?].*\/streams\/?(?:\?|$)/.test(path) &&
    parseRoomInput('https://www.youtube.com' + path);
  if (!streamTarget?.isChannelLive || !channelMatches(streamTarget, owner) || !Array.isArray(items)) {
    return unknown(room, '页面未提供直播列表');
  }
  const fields = { ...owner, streamer: cleanText(metadata.title), areaName: 'YouTube',
    avatar: safeImageURL(metadata.avatar?.thumbnails?.[0]?.url) };
  let confirmedInactive = 0;
  let incomplete = false;
  for (const item of items) {
    if (item?.continuationItemRenderer) continue;
    const card = item?.richItemRenderer?.content?.lockupViewModel;
    const overlays = card?.contentImage?.thumbnailViewModel?.overlays;
    if (card?.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO' || typeof card.contentId !== 'string' || !videoPattern.test(card.contentId) ||
        !Array.isArray(overlays)) {
      incomplete = true;
      continue;
    }
    const styles = overlays.flatMap(o => {
      const badges = o?.thumbnailBottomOverlayViewModel?.badges;
      return Array.isArray(badges) ? badges.map(b => b?.thumbnailBadgeViewModel?.badgeStyle) : [];
    });
    if (styles.includes('THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE')) {
      return known(room, true, { ...fields, broadcastState: 'live', videoId: card.contentId,
        title: cleanText(card.metadata?.lockupMetadataViewModel?.title?.content) });
    }
    if (styles.includes('THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT')) confirmedInactive++;
    else incomplete = true;
  }
  return confirmedInactive && !incomplete ? known(room, false, { ...fields, broadcastState: 'offline' }) :
    unknown(room, '未获有效开播信息');
}

function parseYouTubeStatus(html, room) {
  const player = extractInitialJSON(html, playerAssignment);
  const channel = room.roomKey.startsWith('channel:');
  if (!player) return channel ? channelTabStatus(html, room) : unknown(room, '页面未提供播放器信息');
  const details = player.videoDetails || {};
  const detail = player.microformat?.playerMicroformatRenderer || {};
  const broadcast = detail.liveBroadcastDetails;
  const status = player.playabilityStatus?.status;
  if (status && !['OK', 'LIVE_STREAM_OFFLINE'].includes(status)) {
    return unknown(room, status === 'LOGIN_REQUIRED' ? '平台要求登录' : '播放器暂不可用');
  }
  const videoId = details.videoId;
  if (typeof videoId !== 'string' || !videoPattern.test(videoId) || (!channel && room.roomKey !== 'video:' + videoId)) {
    return unknown(room, '视频信息不匹配');
  }
  const owner = channelIdentity(details.channelId || detail.externalChannelId, detail.ownerProfileUrl);
  if (channel && !channelMatches(room, owner)) return unknown(room, '频道信息不匹配');
  // "isLiveContent" includes archived streams. Preserve the legacy live-only
  // filter but distinguish playable replays and videos from waiting rooms.
  let broadcastState;
  if (broadcast?.endTimestamp || details.isPostLiveDvr === true) broadcastState = 'replay';
  else if (details.isUpcoming === true) broadcastState = 'upcoming';
  else if (status === 'LIVE_STREAM_OFFLINE') broadcastState = 'offline';
  else if (broadcast?.isLiveNow === true) broadcastState = 'live';
  else if (broadcast?.isLiveNow === false && details.isLive === true) return unknown(room, '开播信息不一致');
  else if (details.isLive === true) broadcastState = 'live';
  else if (details.isLiveContent === false && !channel) broadcastState = 'video';
  else if (broadcast?.isLiveNow === false || details.isLive === false) {
    broadcastState = details.isLiveContent === true && Number(details.lengthSeconds) > 0 ? 'replay' : 'offline';
  } else return unknown(room, '未获有效开播信息');
  return known(room, broadcastState === 'live', {
    ...owner, videoId, broadcastState,
    title: cleanText(details.title || detail.title?.simpleText),
    streamer: cleanText(details.author || detail.ownerChannelName), areaName: 'YouTube',
    cover: safeImageURL(details.thumbnail?.thumbnails?.at(-1)?.url),
    online: Number(details.concurrentViewers) || 0
  });
}

async function fetchRoomStatus(session, room) {
  if (!room) return null;
  const target = room.platform === 'bilibili' ? biliRoom(String(room.roomKey)) : parseRoomInput(room.url);
  if (!target || target.platform !== room.platform || target.roomKey !== room.roomKey) return unknown(room, '房间地址无效');
  try {
    if (room.platform === 'bilibili') return await fetchBilibiliStatus(session, target);
    const html = await request(session, target.url, 'html', 12000);
    return parseYouTubeStatus(html, target);
  } catch (err) {
    const reason = /^(检测超时|响应过大|服务响应异常 \d+)$/.test(err.message) ? err.message : '网络或服务暂不可用';
    return unknown(room, reason);
  }
}

async function fetchManyRoomStatuses(session, rooms, concurrency = 4) {
  const results = Object.create(null);
  let index = 0;
  const workers = Array.from({ length: Math.min(8, Math.max(1, concurrency), rooms.length) }, async () => {
    while (index < rooms.length) {
      const room = rooms[index++];
      const status = await fetchRoomStatus(session, room);
      if (status) results[room.id] = status;
    }
  });
  await Promise.all(workers);
  return results;
}

module.exports = {
  CHROME_UA, parseRoomInput, resolveRoomInput, safeImageURL, fetchRoomStatus,
  fetchManyRoomStatuses, parseYouTubeStatus, withDeadline
};
