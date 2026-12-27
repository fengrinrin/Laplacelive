'use strict';
importScripts('link.js');

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const target = liveWallLink(sender.url);
  if (!target || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      (sender.origin && sender.origin !== 'https://www.youtube.com') ||
      message?.type !== 'sync-live' || !Array.isArray(message.rooms) ||
      !message.rooms.length || message.rooms.length > 200) return false;

  const rooms = [];
  const seen = new Set();
  for (const item of message.rooms) {
    const room = liveWallRoom(item?.videoId, item?.name, item?.title);
    if (!room || seen.has(room.videoId)) return false;
    rooms.push(room);
    seen.add(room.videoId);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  fetch('http://127.0.0.1:' + target.port + '/livewall/v1/subscriptions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    body: JSON.stringify({ nonce: target.nonce, rooms }),
    signal: controller.signal
  }).then(response => response.status === 200, () => false)
    .then(ok => respond({ ok }))
    .finally(() => clearTimeout(timer));
  return true;
});
