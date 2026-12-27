'use strict';

// Match the complete launch URL. No arbitrary paths, query strings, redirects,
// ports from a page message or extra data in the fragment.
function liveWallLink(url) {
  if (typeof url !== 'string') return null;
  const parts = /^https:\/\/www\.youtube\.com\/feed\/subscriptions#livewall-v1-([1-9]\d{3,4})-([a-f0-9]{48})$/.exec(url);
  if (!parts || +parts[1] < 1024 || +parts[1] > 65535) return null;
  return { port: +parts[1], nonce: parts[2] };
}

function liveWallRoom(videoId, name, title) {
  if (typeof videoId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  const clean = (text, limit) => typeof text === 'string'
    ? text.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit)
    : '';
  name = clean(name, 100);
  title = clean(title, 200);
  return name && title ? { videoId, name, title } : null;
}
