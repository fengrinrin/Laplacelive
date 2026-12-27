// A short-lived local launch page in a standalone browser. No opener, no
// session access, no network until the final navigation to YouTube.
(() => {
  try {
    const m = /^#([0-9a-f]{32}):(.{1,1600})$/.exec(location.hash);
    if (!m) throw Error();
    const dest = new URL(decodeURIComponent(m[2]));
    const path = decodeURIComponent(dest.pathname);
    const channel = /^\/(?:@[\p{L}\p{M}\p{N}._·-]{1,100}|(?:channel|c|user)\/[\p{L}\p{M}\p{N}._·-]{1,120})\/live$/u.test(path);
    const video = path === '/watch' && /^\?v=[A-Za-z0-9_-]{6,20}$/.test(dest.search);
    if (dest.origin !== 'https://www.youtube.com' || dest.username || dest.password ||
        dest.hash || !(video || (channel && !dest.search))) throw Error();
    document.title = 'LiveWall-' + m[1];
    setTimeout(() => location.replace(dest.href), 3000);
  } catch {
    document.querySelector('p').textContent='直播间地址无效，请回到 LaplaceLive 重新打开。';
    document.querySelector('div').hidden=true;
  }
})();
