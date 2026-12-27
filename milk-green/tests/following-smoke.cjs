// End-to-end desktop smoke for the following tab. No real accounts, browser
// processes or remote pages. The renderer, IPC, storage, session, video
// webviews and one-shot loopback subscription receiver are real.
'use strict';
const {app, BrowserWindow, session} = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-following-'));
for (const key of ['userData', 'sessionData']) app.setPath(key, dir);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('disable-background-networking');
const target = process.argv.find(a => a.startsWith('--package-dir='));
const source = target ? path.resolve(target.slice(14), 'resources/app') : path.join(__dirname, '..');
const out = path.join(__dirname, '../../reports/milk-green', 'v'+require('../package.json').version);
fs.mkdirSync(out, {recursive: true});
const {DEFAULT_DATA} = require(path.join(source, 'src/main/store.js'));
const data = structuredClone(DEFAULT_DATA);
Object.assign(data.settings, {pollIntervalSec: 0, youtubeBrowser: 'msedge', autoRetry: false});
fs.writeFileSync(path.join(dir, 'livewall-data.json'), JSON.stringify(data));
const checks = [], shots = [], dimensions = {};
const check = (name, value) => { assert.ok(value, name); checks.push(name); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let win;
const ev = code => win.webContents.executeJavaScript(code, true);
async function until(name, predicate) {
  for (let i = 0; i < 130; i++) {
    if (await (typeof predicate === 'function' ? predicate() : ev(predicate))) return;
    await sleep(70);
  }
  throw Error('timeout: ' + name);
}
async function capture(name) {
  const shoot = () => win.webContents.capturePage(undefined, {stayHidden: true, stayAwake: true});
  await ev('by("toast-container").replaceChildren()');
  await sleep(300);
  await shoot();
  win.webContents.invalidate();
  await sleep(260);
  const image = await shoot();
  assert.ok(!image.isEmpty(), 'empty screenshot');
  const file = 'following-' + name + '.png';
  fs.writeFileSync(path.join(out, file), image.toPNG());
  shots.push(file);
}

// Only stub the browser executable. Emulate the extension callback over the
// local HTTP endpoint. The temporary URL and nonce never go into reports.
const openedPaths=[];
require('electron').shell.openPath=async file=>{openedPaths.push(path.resolve(file));return ''};
const playback = require(path.join(source, 'src/main/browserPlayback.js'));
const create = playback.createBrowserPlayback;
let handoff, launches = 0, unexpected = 0;
playback.createBrowserPlayback = options => create({...options, paths: {msedge: 'msedge', chrome: 'chrome'},
  run: async (browser,args) => {
    const match = /^https:\/\/www\.youtube\.com\/feed\/subscriptions#livewall-v1-(\d{4,5})-([a-f0-9]{48})$/.exec(args[0]);
    if (browser !== 'msedge' || args.length !== 1 || !match) {
      unexpected++;
      throw Error('unexpected browser action');
    }
    launches++;
    handoff = {port: Number(match[1]), nonce: match[2]};
  },
  systemOpen: async () => { unexpected++; throw Error('unexpected system action'); }
});
const imports = [
  {videoId: 'demo_A00001', name: '北极光观测站', title: '极夜星轨与远山'},
  {videoId: 'demo_B00002', name: 'Moon Harbor', title: '漫游霓虹海岸'},
  {videoId: 'demo_C00003', name: '日落放映室', title: '沿着古道看沙丘'}
];
function sendRows(rooms) {
  return new Promise((resolve, reject) => {
    const {port,nonce} = handoff;
    const req = http.request({hostname:'127.0.0.1', port, method:'POST', path:'/livewall/v1/subscriptions',
      headers:{origin:'chrome-extension://'+'a'.repeat(32),'content-type':'application/json'}}, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', () => reject(Error('loopback handoff failed')));
    req.end(JSON.stringify({nonce,rooms}));
  });
}

const feed = [
  ['青岚小筑','清晨的群山与云海',12560], ['澄海','天色将晚，去港口看海',8210],
  ['远行手帐','城市漫游 · 街角咖啡店',4156], ['星野天文台','今夜寻找猎户座',2072],
  ['小满的花园','阳台上的多肉植物',1138], ['城市印象','冬日的第一场雪',820],
  ['朔风','深夜聊聊自然摄影',726], ['晨曦绘画室','风景速写与水彩',365]
].map(([uname,title,online],i) => ({uname,title,online,room_id:710000+i,live_status:1}));
let signed = true, mode = 'initial', calls = 0, authCalls = 0, releaseStale, staleFinished = false;
async function followingResponse() {
  calls++;
  if (mode === 'expired') return Response.json({code:-101});
  if (mode === 'failure') return new Response('service error', {status:503});
  if (mode === 'delayed') {
    await new Promise(resolve => { releaseStale = resolve; });
    staleFinished = true;
    return Response.json({code:0, data:{rooms:[{...feed[0], uname:'过期的关注列表'}]}});
  }
  const rows = mode === 'initial' ? feed : feed.slice(0,7);
  return Response.json({code:0,data:{rooms:[...rows,rows[0],{...feed[0],room_id:710009,uname:'未开播样例',live_status:0}]}});
}
const reel = fs.readFileSync(path.join(source,'src/renderer/demo/landscape.js'),'utf8');
function page(index) {
  const label = index === 4 ? '北极光观测站' : '青岚小筑';
  return new Response(`<!doctype html><meta charset="utf-8"><title>${label}</title>
    <style>body{margin:0;background:#090b10}video{width:100vw;height:100vh}</style>
    <div id="movie_player"><video class="html5-main-video" muted autoplay playsinline></video></div>
    <script type="module">${reel}
      const frame = document.createElement('canvas');
      frame.width=960;frame.height=540;
      paint(frame,${index},true);
      const player=document.querySelector('video');
      player.srcObject=frame.captureStream(15);
      player.play().catch(()=>{});
    </script>`, {headers:{'Content-Type':'text/html; charset=utf-8'}});
}
const local = /^(file:|about:|data:|blob:)/;
const lock = ss => ss.webRequest.onBeforeRequest((d,cb) => cb({cancel:!local.test(d.url)}));
app.on('session-created', lock);
app.whenReady().then(() => {
  lock(session.defaultSession);
  const live = session.fromPartition('persist:livewall');
  live.protocol.handle('https', req => {
    const {hostname,pathname} = new URL(req.url);
    if (hostname === 'api.bilibili.com' && pathname === '/x/web-interface/nav') {
      authCalls++;
      return Response.json({code:signed ? 0 : -101,data:{isLogin:signed}});
    }
    if (hostname === 'api.live.bilibili.com' && pathname.endsWith('/xfetter/GetWebList')) return followingResponse();
    if (hostname === 'live.bilibili.com') return page(1);
    if (hostname === 'www.youtube.com') return page(4);
    return new Response('',{status:404});
  });
  live.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!local.test(d.url) && !d.url.startsWith('https:')}));
});
require(path.join(source, 'src/main/main.js'));

async function run() {
  await app.whenReady();
  await until('app window', () => (win = BrowserWindow.getAllWindows()[0]));
  win.setSize(1220,800);
  await until('app initialization','document.querySelector("#app")?.dataset.ready==="true"');
  await ev(`(async()=>{
    window.by=id=>document.getElementById(id);
    window.q=s=>document.querySelector(s);
    window.click=id=>by(id).click();
    window.model=(await import('./js/state.js')).state;
    window.tiles=model.workspace.tiles;
    window.players=await import('./js/tileManager.js');
    window.views=()=>[...document.querySelectorAll('webview')];
    window.playing=n=>views().length===n && players.getPlaybackStats().filter(s=>s.status==='playing').length===n;
    window.cards=()=>[...by('follow-list').querySelectorAll('.follow-card')];
    window.tabsFit=()=>{
      const items=[...document.querySelectorAll('.sidebar-tab')];
      const top=by('follow-tab').getBoundingClientRect().top;
      return items.length===3 && items.every(tab=>Math.abs(tab.getBoundingClientRect().top-top)<1 &&
        tab.scrollWidth<=tab.clientWidth+1);
    };
    window.statusText=()=>by('follow-status').textContent;
    window.findText=term=>{by('follow-search').value=term;by('follow-search').dispatchEvent(new Event('input'))};
    window.visible=selector=>{
      const el=q(selector), b=el?.getBoundingClientRect();
      return !!b && b.width>0 && b.height>0 && b.left>=-1 && b.top>=-1 && b.right<=innerWidth+1 &&
        b.bottom<=innerHeight+1 && el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
    };
    window.dimensions=()=>Object.fromEntries(['#sidebar','#follow-list','.follow-watch','.follow-star',
      '#follow-sync','#account-follow','#account-subs'].map(s=>{
        const el=q(s),b=el?.getBoundingClientRect();
        return [s,b?[b.width,b.height,el.scrollWidth,el.clientWidth]:null];
      }));
  })()`);
  await until('automatic signed-in list','by("auth-status-bili").classList.contains("logged-in") && by("follow-count").textContent==="8"');
  check('signed-in session automatically loads follows and removes duplicates and offline rows',
    calls === 1 && authCalls > 0 && await ev('!by("follow-count").hidden && cards().length===8 && !by("follow-list").textContent.includes("未开播样例")'));
  check('startup has no browser or canvas side effects', launches === 0 && await ev('tiles.length===0 && model.rooms.length===0'));
  await ev('click("btn-open-auth")');
  await until('account panel','visible("#account-follow") && visible("#account-subs") && !by("btn-check-auth").disabled');
  await capture('accounts');
  dimensions.accounts = await ev('dimensions()');
  check('both account actions visible and the dialog fits the window', await ev(`
    visible("#account-follow") && visible("#account-subs") && visible("#btn-login-bili") &&
    visible("#btn-login-yt") && q("#modal-auth .modal-card").scrollWidth<=q("#modal-auth .modal-card").clientWidth+1
  `));
  await ev('click("account-follow")');
  await until('following tab','by("tab-following").classList.contains("active") && by("modal-auth").classList.contains("hidden")');
  check('search by streamer name', await ev('findText("星野");cards().length===1 && cards()[0].textContent.includes("猎户座")'));
  check('search by title', await ev('findText("水彩");cards().length===1 && cards()[0].textContent.includes("晨曦")'));
  check('empty search and badge preserve total', await ev('findText("不存在的主播");cards().length===0 && q(".follow-empty") && by("follow-count").textContent==="8"'));
  await ev('findText(""); q(".follow-watch").click()');
  await until('Bilibili fixture playback','playing(1) && !!q(".follow-card.is-open")');
  check('watching Bilibili adds one transient tile and no favorite',await ev(`
    tiles.length===1 && tiles[0].url==="https://live.bilibili.com/710000" && !tiles[0].roomId &&
    model.rooms.length===0 && window.liveWall.getStore().then(s=>s.rooms.length===0)
  `));
  const biliGuest = await ev('views()[0].getWebContentsId()');
  await ev('q(".follow-watch").click()');
  check('repeated click focuses the same Bilibili player', await ev('playing(1)&&tiles.length===1&&views()[0].getWebContentsId()') === biliGuest);
  await ev('q(".follow-star").click()');
  await until('starred favorite','model.rooms.length===1 && q(".follow-star").disabled && tiles[0].roomId===model.rooms[0].id');
  await ev('q(".follow-star").click()');
  check('only the star saves to the library and associates the existing player',await ev(`
    window.liveWall.getStore().then(s=>s.rooms.length===1 && s.rooms[0].roomKey==="710000" &&
    s.rooms[0].cachedStreamer==="青岚小筑" && model.runtime.liveStatuses[s.rooms[0].id].state==="live")
  `));
  mode = 'refresh';
  await ev('click("follow-refresh")');
  await until('manual refresh','!by("follow-refresh").disabled && cards().length===7 && by("follow-count").textContent==="7"');
  check('refresh replaces the list in place',calls===2 && await ev('playing(1)&&q(".follow-star").disabled'));
  await until('Bilibili playback indicator','by("stat-label").textContent.includes("1 / 1")');
  await capture('bili');
  dimensions.bilibili = await ev('dimensions()');
  check('Bilibili controls fit without horizontal overflow',await ev(`
    visible("#follow-account") && visible("#follow-refresh") && visible(".follow-watch") && visible(".follow-star") &&
    by("follow-list").scrollWidth<=by("follow-list").clientWidth+1
  `));
  mode = 'failure';
  await ev('click("follow-refresh")');
  await until('failure message','by("follow-status").classList.contains("warn") && !by("follow-refresh").disabled');
  check('temporary fetch failure is distinguished from an empty list',await ev('cards().length===7 && statusText().includes("失败")'));
  mode = 'delayed';
  await ev('click("follow-refresh")');
  await until('held refresh', () => !!releaseStale);
  signed = false;
  await ev('window.liveWall.refreshAuth()');
  await until('signed out while loading','cards().length===0 && by("follow-count").hidden && !by("follow-refresh").disabled');
  check('sign-out clears the list while a refresh is pending',await ev('statusText().includes("登录") && playing(1) && model.rooms.length===1'));
  mode = 'initial';
  signed = true;
  await ev('click("follow-refresh")');
  await until('new login','cards().length===8 && !by("follow-refresh").disabled');
  releaseStale();
  await until('stale response returned', () => staleFinished);
  await sleep(300);
  check('late response from previous account cannot replace the new list',await ev('cards().length===8&&!by("follow-list").textContent.includes("过期的关注列表")'));
  mode = 'expired';
  const beforeMismatch = calls;
  await ev('click("follow-refresh")');
  await until('conflicting follows and account data','cards().length===0 && by("follow-status").classList.contains("warn")');
  await sleep(380);
  check('conflicting account and follow responses cannot loop or retain private rows',
    calls === beforeMismatch + 1 && await ev('cards().length===0 && by("follow-count").hidden'));
  signed = false;
  await ev('click("follow-refresh")');
  await until('expired account','cards().length===0 && by("follow-count").hidden && !by("btn-open-auth").classList.contains("account-active") && !by("btn-check-auth").disabled');
  check('expired follow endpoint clears both account indicators and the private list',await ev('statusText().includes("登录")&&playing(1)'));
  mode = 'refresh';
  signed = true;
  await ev('click("follow-account")');
  await until('signed back in','visible("#account-subs") && by("btn-open-auth").classList.contains("account-active") && cards().length===7');
  await ev('click("account-subs")');
  await until('subscription tab','visible("#follow-sync") && visible("#follow-extension")');
  const release = target ? path.resolve(target.slice(14)) : source;
  check('installer guide and extension folder fit',await ev('visible("#follow-guide")&&visible("#follow-extension")'));
  await ev('click("follow-extension");click("follow-guide")');
  await until('local shortcuts',()=>openedPaths.length===2);
  check('subscription shortcuts reach the included folder and installation guide',openedPaths[0]===path.join(release,'youtube-follow') &&
     openedPaths[1]===path.join(release,'YouTube 订阅插件安装说明.html') && fs.existsSync(path.join(openedPaths[0],'manifest.json')) && fs.existsSync(openedPaths[1]));
  check('opening subscriptions does not launch a browser',launches===0 && await ev('cards().length===0 && by("follow-help").open'));
  await ev('click("follow-sync")');
  await until('browser request',()=>launches===1);
  check('pending handoff can be cancelled',await ev('by("follow-sync").textContent.includes("取消")'));
  await ev('click("follow-sync")');
  await until('cancelled','!by("follow-sync").textContent.includes("取消")');
  check('cancel leaves the subscription list and canvas untouched',await ev('!cards().length && playing(1)'));
  await ev('click("follow-sync")');
  await until('second browser request',()=>launches===2);
  check('real loopback receiver accepts simulated extension response',await sendRows([...imports,imports[0]])===200);
  handoff = null;
  await until('deduplicated subscriptions','cards().length===3 && by("follow-count").textContent==="10" && !by("follow-help").open');
  check('subscription cards display titles and search ignores case',await ev('findText("moon"); cards().length===1 && cards()[0].textContent.includes("海岸")'));
  await ev('findText(""); q(".follow-watch").click()');
  await until('YouTube fixture playback','playing(2)');
  const ytGuest = await ev('views()[1].getWebContentsId()');
  await ev('q(".follow-watch").click()');
  check('repeated click keeps two internal players and adds no implicit YouTube favorite',
    await ev('playing(2)&&tiles.length===2&&model.rooms.length===1&&tiles[1].url==="https://www.youtube.com/watch?v=demo_A00001"&&views()[1].getWebContentsId()')===ytGuest);
  check('Bilibili player retained throughout sync and no external process',unexpected===0 && launches===2 &&
    BrowserWindow.getAllWindows().length===1 && await ev('views()[0].getWebContentsId()')===biliGuest);
  await until('two active players in status bar','by("stat-label").textContent.includes("2 / 2")');
  await capture('youtube');
  check('all three sidebar tabs fit on one line with a double-digit badge',await ev('tabsFit()'));
  dimensions.youtube = await ev('dimensions()');
  check('YouTube cards and controls fit the panel',await ev('visible(".follow-watch") && visible(".follow-star") && visible("#follow-sync") && by("follow-list").scrollWidth<=by("follow-list").clientWidth+1'));
  await ev('q(".follow-star").click()');
  await until('YouTube saved','model.rooms.length===2 && tiles[1].roomId && q(".follow-star").disabled');
  check('YouTube star persists only one selected video',await ev('window.liveWall.getStore().then(s=>s.rooms.length===2 && s.rooms[0].roomKey==="video:demo_A00001")'));
  win.setSize(820,520);
  await sleep(450);
  check('all sidebar tabs still fit at minimum width',await ev('tabsFit()'));
  check('minimum size keeps subscription actions accessible',await ev('visible("#follow-sync") && visible(".follow-star") && visible(".follow-watch")'));
  await ev('q("[data-source=bilibili]").click()');
  await sleep(240);
  check('minimum size keeps Bilibili controls and list accessible',await ev('visible("#follow-account") && visible(".follow-star") && visible("#follow-refresh") && cards().length===7'));
}
function report(ok) {
  const report = {ok, packaged:!!target, syntheticAccounts:true, offlinePages:true, mockBrowser:true,
    realLoopback:true, authCalls, followingCalls:calls, simulatedBrowserRequests:launches, checks, dimensions, shots};
  fs.writeFileSync(path.join(out, 'following-smoke.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({ok,packaged:!!target,passed:checks.length,shots}));
}
setTimeout(()=>{report(false);app.exit(2)},52000).unref();
run().then(()=>{report(true);app.exit(0)}, err=>{
  console.error(err.message);
  report(false);
  app.exit(1);
});

