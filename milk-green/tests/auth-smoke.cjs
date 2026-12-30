// Offline Electron UI/IPC test. Only the account probe is simulated. No account data.
// Run node_modules/.bin/electron tests/auth-smoke.cjs [--package-dir=../dist/V1.1/LaplaceLive-MilkGreen-V1.1]
'use strict';
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-auth-qa-'));
for (const key of ['userData', 'sessionData']) app.setPath(key, scratch);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('disable-background-networking');
const output = path.join(__dirname, '../../reports/milk-green','v'+require('../package.json').version,'auth');
fs.mkdirSync(path.dirname(output), {recursive: true});
const target = process.argv.find(arg => arg.startsWith('--package-dir='));
const source = target ? path.resolve(target.slice(14), 'resources/app') : path.join(__dirname, '..');
const accounts = {bilibili:'signed-out'};
const calls = {bilibili: 0, youtube: 0};
const checks = [];
let live, main, shared = true, blocked = 0, visible = false;
function disableNetwork(ses) {
  ses.webRequest.onBeforeRequest((details, done) => {
    const cancel = !/^(file:|data:|about:|blob:)/.test(details.url);
    if (cancel) blocked++;
    done({cancel});
  });
}
app.on('session-created', disableNetwork);
app.on('browser-window-created', (_event, window) => {
  window.on('show', () => { visible = true; window.hide(); });
});
app.whenReady().then(() => {
  live = session.fromPartition('persist:livewall');
  disableNetwork(live);
  disableNetwork(session.defaultSession);
});
require(path.join(source, 'src/main/authProbe.js')).probeAccount = async (ses, platform) => {
  if (ses !== live) shared = false;
  calls[platform]++;
  return accounts[platform] || 'unknown';
};
require(path.join(source, 'src/main/main.js'));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = script => main.webContents.executeJavaScript(script, true);
const click = id => evaluate('document.getElementById(' + JSON.stringify(id) + ').click()');
const children = () => BrowserWindow.getAllWindows().filter(win => win !== main && !win.isDestroyed());
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
async function until(label, predicate, timeout = 8500) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await wait(75);
  }
  throw Error('Timeout: ' + label);
}
const read = id => evaluate('document.getElementById(' + JSON.stringify(id) + ').textContent.trim()');
const signedIn = async id => (await read('auth-status-' + id)).includes('已登录');
async function openPanel() {
  const visible = () => evaluate('!document.getElementById("modal-auth").classList.contains("hidden")');
  if (!await visible()) await click('btn-open-auth');
  await until('account panel visible', visible);
}
async function login(platform, id, domain, name) {
  await openPanel();
  await until(id + ' login enabled', () => evaluate('!document.getElementById("btn-login-' + id + '").disabled'));
  await click('btn-login-' + id);
  await until(id + ' child opened', () => children().length === 1);
  const original = children()[0];
  const guest = original.contentView.children[0].webContents;
  check(guest.session===live,platform+': official site shares player session');
  await evaluate('window.liveWall.openLogin(' + JSON.stringify(platform) + ')');
  await wait(300);
  check(children().length === 1 && children()[0] === original, platform + ': repeated request reuses the same login window');
  const before = calls[platform];
  accounts[platform] = 'signed-in';
  // No cookie is set or read. Signal only the domain and name to the real event handler.
  live.cookies.emit('changed', {}, {domain, name}, 'explicit', false);
  await until(id + ' success closes child', () => original.isDestroyed() && children().length === 0);
  await until('dispose guest',()=>guest.isDestroyed());
  check(guest.isDestroyed(),platform+': login web contents released');
  check(calls[platform] > before, platform + ': sign-in confirmed by fresh simulated probe');
  await until(id + ' signed-in text', () => signedIn(id));
  check(!(await read('btn-login-' + id)).includes('去登录'), platform + ': status and action both reflect sign-in');
}
async function screenshot(suffix='') {
  const capture = () => main.webContents.capturePage(undefined, {stayHidden:true, stayAwake:true});
  await wait(300);
  await capture();
  main.webContents.invalidate();
  await wait(350);
  const img = await capture();
  assert.ok(!img.isEmpty(), 'account panel screenshot');
  fs.writeFileSync(output + suffix + '.png', img.toPNG());
}
async function run() {
  await app.whenReady();
  await until('main window', () => (main = BrowserWindow.getAllWindows()[0]));
  main.setSize(1120, 740);
  await until('ready', () => evaluate('document.querySelector("#app")?.dataset.ready==="true"'));
  await openPanel();
  await until('initial verification', () => calls.bilibili > 0);
  await wait(200);
  check(!await signedIn('bili'), 'no sign-in in a fresh profile');
  check(calls.youtube===0,'no in-app YouTube account requests');
  await screenshot('-guest');
  await click('btn-login-bili');
  await until('cancel test', () => children().length === 1);
  await until('login toolbar',()=>children()[0].webContents.executeJavaScript('!!document.getElementById("host")?.textContent').catch(()=>false));
  const priorChecks=calls.bilibili;
  await children()[0].webContents.executeJavaScript("document.getElementById('check').click()");
  await until('manual check',()=>calls.bilibili>priorChecks);
  check(children().length===1, 'manual verification while signed out does not close the child');
  children()[0].close();
  await until('cancelled child closed', () => children().length === 0);
  await wait(600);
  check(!await signedIn('bili'), 'manual cancellation does not report success');
  await login('bilibili', 'bili', '.bilibili.com', 'SESSDATA');
  check(calls.youtube===0,'Bilibili sign-in does not initiate any YouTube checks');
  await evaluate('document.getElementById("toast-container")?.replaceChildren()');
  await screenshot();
  const before = calls.bilibili;
  accounts.bilibili = 'signed-out';
  await until('refresh enabled', () => evaluate('!document.getElementById("btn-check-auth").disabled'));
  await click('btn-check-auth');
  await until('expiry refreshed', async () => calls.bilibili > before && (await read('auth-status-bili')).includes('未登录'));
  check(!await signedIn('bili'), 'refresh clears expired Bilibili session');
  check(calls.youtube===0, 'no embedded YouTube checks on refresh');
  check(shared, 'probe uses the same partition as players');
  check(blocked > 0, 'network filter blocked external requests');
  check(!visible, 'all QA windows stayed hidden');
  const summary = {test:'Offline login UI and IPC with simulated account states', packaged: !!target, checks, calls};
  fs.writeFileSync(output + '.json', JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
}
setTimeout(() => {console.error('Auth suite timeout'); app.exit(1);}, 55000);
run().then(() => app.exit(0), error => {
  console.error('Auth suite failed:', error.message, {checks, calls, childCount:children().length});
  app.exit(1);
});

