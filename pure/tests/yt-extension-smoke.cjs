'use strict';
// Run with Electron. HTML and video IDs are synthetic, HTTPS is intercepted
// locally and the Chromium profile is isolated from all personal accounts.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'livewall-feed-test-'));
for (const name of ['userData', 'sessionData']) app.setPath(name, temp);
app.commandLine.appendSwitch('disable-logging');
const target = process.argv.find(arg => arg.startsWith('--package-dir='));
const project = target ? path.resolve(target.slice(14), 'resources/app') : path.join(__dirname, '..');
const source = path.join(target ? path.resolve(target.slice(14)) : project, 'youtube-follow');
const { createSubscriptionSync } = require(path.join(project, 'src/main/youtubeFollowing'));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let step = 'startup';

function card(id, badge, attrs = '') {
  return '<ytd-rich-item-renderer ' + attrs + '><yt-lockup-view-model>' +
    '<a href="/@artist"></a><yt-thumbnail-view-model>' + badge + '</yt-thumbnail-view-model>' +
    '<h3><a class="ytLockupMetadataViewModelTitle" href="/watch?v=' + id +
    '&amp;tracking=ignored"> 演出 ' + id + '</a></h3><a href="/@artist">主播甲</a>' +
    '</yt-lockup-view-model></ytd-rich-item-renderer>';
}
const badge = '<badge-shape class="ytBadgeShapeThumbnailLive">LIVE</badge-shape>';
const html = '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
  '<ytd-browse page-subtype="subscriptions">' +
  card('Alpha1234_-', badge) + card('Alpha1234_-', badge) +
  card('JapanLive12', '<badge-shape>ライブ配信中</badge-shape>').replace('主播甲', '歌手') +
  card('Archive1234', '<span class="yt-spec-avatar-shape--live-ring">LIVE</span>') +
  card('Upcoming123', badge + '<span overlay-style="UPCOMING"></span>') +
  card('MembersOnly', badge + '<span class="ytBadgeShapeMembership"></span>') +
  card('Invisible12', badge, 'hidden') + card('bad', badge) +
  card('Untrusted12', badge).replace('/watch?', 'https://example.com/watch?') +
  '<ytd-grid-video-renderer><a id="video-title" href="/live/Beta1234567">演出 2</a>' +
  '<ytd-thumbnail-overlay-time-status-renderer overlay-style="LIVE"></ytd-thumbnail-overlay-time-status-renderer>' +
  '<ytd-channel-name>主播乙</ytd-channel-name></ytd-grid-video-renderer>' +
  '</ytd-browse><ytd-browse page-subtype="home">' + card('NotOnFeed01', badge) + '</ytd-browse></body></html>';

async function run() {
  await app.whenReady();
  const ses = session.defaultSession;
  ses.protocol.handle('https', () => new Response(html, { headers: { 'content-type': 'text/html;charset=UTF-8' } }));
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses, backgroundThrottling: false } });
  const wc = win.webContents;
  const ev = js => wc.executeJavaScript(js);
  step = 'card parsing';
  await win.loadURL('https://www.youtube.com/feed/subscriptions');
  const scan = () => ev(['link.js', 'feed.js'].map(name => fs.readFileSync(path.join(source, name), 'utf8')).join('\n') + '\nliveWallFeed();');
  assert.deepEqual((await scan()).rooms.map(r => r.videoId), ['Alpha1234_-', 'JapanLive12', 'Beta1234567']);
  await ev('document.body.insertAdjacentHTML("afterbegin", \'<ytd-masthead><a href="/signin">Login</a></ytd-masthead>\')');
  assert.equal((await scan()).rooms, undefined);
  await ev('document.querySelector("ytd-masthead").remove();document.querySelector("ytd-browse").remove()');
  assert.equal((await scan()).rooms, undefined);
  console.log('Subscription card filtering & guest handling OK');
  step = 'load extension';
  await (ses.extensions || ses).loadExtension(source);
  await win.loadURL('about:blank');
  const panel = 'document.querySelector("aside[aria-label]")';
  let ready = false;
  const sync = createSubscriptionSync(async (_browser, url) => {
    await win.loadURL(url);
    ready = true;
  }, 11000);
  step = 'open launch URL';
  let reply;
  const request = sync.start('fixture').then(value => { reply = value; });
  for (let i = 0; i < 30 && !ready; i++) await wait(100);
  assert.ok(ready);
  step = 'content panel';
  for (let i = 0; i < 30 && !await ev('!!' + panel); i++) await wait(100);
  assert.ok(await ev('!!' + panel));
  const later = card('MoreLivE123', '<badge-shape>直播中</badge-shape>').replace('主播甲', '主播丙');
  await ev('document.querySelector("ytd-browse").insertAdjacentHTML("beforeend", ' + JSON.stringify(later) + ')');
  await wait(500);
  const pos = await ev('(() => { const b=' + panel + '.getBoundingClientRect(); return {x:Math.round(b.left+b.width/2), y:Math.round(b.bottom - 34)}; })()');
  await wait(300);
  assert.equal(reply, undefined);
  step = 'trusted user click and worker POST';
  for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...pos, button: 'left', clickCount: 1 });
  await request;
  assert.equal(reply.state, 'ok');
  assert.deepEqual(reply.rooms.map(r => r.name), ['主播甲', '歌手', '主播乙', '主播丙']);
  console.log('MV3 panel, user click, service worker and LaplaceLive loopback OK');
  win.close();
}
setTimeout(() => app.exit(2), 25000);
run().then(() => app.exit(0), error => { console.error('Failed', step, error.name); app.exit(1); });
