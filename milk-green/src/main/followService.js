'use strict';

const { safeImageURL, withDeadline } = require('./liveService');

const API = 'https://api.live.bilibili.com/xlive/web-ucenter/';
const PAGE_SIZE = 10;
const MAX_PAGES = 15;
const MAX_ROOMS = 500;
const LIMIT = 2 * 1024 * 1024;

async function request(session, path, signal) {
  const response = await session.fetch(API + path, {
    signal, credentials: 'include', cache: 'no-store', redirect: 'error',
    headers: { Accept: 'application/json', Referer: 'https://live.bilibili.com/' }
  });
  // Older/retired routes can fall back to the paginated view. Do not retry
  // throttling, access denials or transient network failures on another route.
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error('unavailable');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '', bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return JSON.parse(text + decoder.decode());
    bytes += value.byteLength;
    if (bytes > LIMIT) {
      await reader.cancel();
      throw Error('oversize');
    }
    text += decoder.decode(value, { stream: true });
  }
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 500) : '';
}

function collect(rows, rooms) {
  let incomplete = false;
  for (const row of rows) {
    if ([0, '0', 2, '2'].includes(row?.live_status)) continue;
    if (![1, '1'].includes(row?.live_status)) { incomplete = true; continue; }
    const id = row.room_id || row.roomid;
    if (!['number', 'string'].includes(typeof id) || !/^\d{1,12}$/.test(id) || !Number(id)) {
      incomplete = true;
      continue;
    }
    const key = String(Number(id));
    if (rooms.has(key)) continue;
    if (rooms.size >= MAX_ROOMS) return true;
    const room = {
      platform: 'bilibili', url: 'https://live.bilibili.com/' + key,
      name: clean(row.uname) || clean(row.nickname) || '房间 ' + key,
      title: clean(row.title) || clean(row.roomname)
    };
    const avatar = safeImageURL(row.face);
    if (avatar) room.avatar = avatar;
    // The all-live endpoint often sends 0 even while a room has viewers.
    if (Number.isSafeInteger(row.online) && row.online > 0) room.viewers = row.online;
    rooms.set(key, room);
  }
  return incomplete;
}

async function fetchBiliFollowing(session) {
  const rooms = new Map();
  const failed = { state: 'error', rooms: [] };
  const signedOut = { state: 'signed-out', rooms: [] };
  function result(partial = false) {
    if (partial && !rooms.size) return failed;
    return { state: 'ok', rooms: [...rooms.values()], ...(partial && { partial: true }) };
  }

  try {
    // One deadline for the entire refresh, including response bodies and paging.
    return await withDeadline(12000, async signal => {
      const live = await request(session, 'v1/xfetter/GetWebList?hit_ab=true', signal);
      if (live?.code === -101) return signedOut;
      if (live && ![0, 1, -400, -404].includes(live.code)) return failed;
      if (live?.code === 0 && live.data) {
        const { rooms: primary, list, count } = live.data;
        const rows = Array.isArray(primary) && primary.length ? primary : list ?? primary;
        // With hit_ab=true count can be zero even for nonempty live lists.
        if (Array.isArray(rows)) {
          const incomplete = collect(rows, rooms);
          if (!incomplete && !(count > rows.length)) return result();
          if (rooms.size >= MAX_ROOMS) return result(true);
        }
      }

      // Fallback includes offline hosts. Stop as soon as live_count is reached.
      let incomplete = false;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const path = `user/following?page=${page}&page_size=${PAGE_SIZE}&ignoreRecord=1&hit_ab=true`;
        const response = await request(session, path, signal);
        if (response?.code === -101) return signedOut;
        const data = response?.data;
        if (response?.code !== 0 || !Array.isArray(data?.list)) return result(true);
        // Replace the primary snapshot rather than mixing results across requests.
        if (page === 1) rooms.clear();
        if (collect(data.list, rooms)) incomplete = true;
        const expected = Number.isSafeInteger(data.live_count) ? data.live_count : undefined;
        if (expected !== undefined && rooms.size >= expected) return result(incomplete);
        const last = Number.isSafeInteger(data.totalPage)
          ? page >= data.totalPage : data.list.length < PAGE_SIZE;
        if (last || !data.list.length) return result(incomplete || expected > rooms.size || !last);
      }
      return result(true);
    });
  } catch {
    return result(true);
  }
}

module.exports = { fetchBiliFollowing };
