// Offline Chromium benchmark. From an edition root, run
// electron tests/preload-perf-bench.cjs [path/to/baseline/webviewPreload.js]
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'laplace-perf-')));
app.commandLine.appendSwitch('force-device-scale-factor', '1');

function fixture(source) {
  const iframe = document.createElement('iframe');
  iframe.id = 'chatframe';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  const list = doc.createElement('div');
  list.id = 'items';
  list.className = 'yt-live-chat-item-list-renderer';
  doc.body.appendChild(list);
  const hooks = {};
  let now = 0;
  const requireMock = () => ({ ipcRenderer: { on: (k, cb) => hooks[k] = cb, sendToHost() {} } });
  // Use actual Chromium layout, selectors, MutationObserver and animation.
  // Stub only the host, page URL, clock and periodic background work.
  new Function('require', 'location', 'performance', 'setTimeout', 'requestAnimationFrame', source)(
    requireMock, { hostname: 'www.youtube.com', pathname: '/watch' }, { now: () => now }, () => 0, () => 0);
  const rows = Array.from({length: 500}, (_, i) => {
    const row = doc.createElement('yt-live-chat-text-message-renderer');
    row.id = 'msg' + i;
    const span = doc.createElement('span');
    span.id = 'message';
    span.textContent = '弹幕测试 · Sample Message Number ' + i;
    row.appendChild(span);
    return row;
  });
  hooks['lw:config'](null, {mode:'danmaku', chatOpen:true});
  window.burst = async function (words) {
    hooks['lw:danmaku-prefs'](null, {blockedWords: Array.from({length: words}, (_, i) => 'blocked' + i).join(',')});
    now += 60000;
    document.getElementById('lw-yt-danmaku-layer')?.replaceChildren();
    void document.body.offsetWidth;
    const start = performance.now();
    list.replaceChildren(...rows);
    await Promise.resolve();
    const ms = performance.now() - start;
    const layer = document.getElementById('lw-yt-danmaku-layer');
    return { ms, shown: layer.childElementCount, expected: Math.floor((innerHeight * 0.6 - 8) / 28) };
  };
}

async function run(file, label) {
  const win = new BrowserWindow({ show:false, width:1920, height:1080, frame:false,
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false, partition:'preload-performance'} });
  try {
    const web = win.webContents;
    await win.loadURL('data:text/html,<!doctype html><body></body>');
    const source = fs.readFileSync(file, 'utf8');
    await web.executeJavaScript('(' + fixture.toString() + ')(' + JSON.stringify(source) + ')');
    web.debugger.attach();
    await web.debugger.sendCommand('Performance.enable');
    async function layouts() {
      const { metrics } = await web.debugger.sendCommand('Performance.getMetrics');
      return metrics.find(v => v.name === 'LayoutCount').value;
    }
    for (const words of [0, 100]) {
      const samples = [];
      const burst = () => web.executeJavaScript('window.burst(' + words + ')');
      for (let i = 0; i < 4; i++) await burst();
      const before = await layouts();
      let shown;
      for (let i = 0; i < 21; i++) {
        const result = await burst();
        assert.equal(result.shown, result.expected);
        shown = result.shown;
        samples.push(result.ms);
      }
      const layoutCount = (await layouts()) - before;
      samples.sort((a,b) => a - b);
      console.log(JSON.stringify({ label, words, messages:500, shown, rounds:samples.length,
        medianMs:+samples[10].toFixed(3), layoutsPerRound:+(layoutCount/samples.length).toFixed(2) }));
    }
  } finally { win.destroy(); }
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  if (process.argv[2]) await run(path.resolve(process.argv[2]), 'baseline');
  await run(process.argv[3] ? path.resolve(process.argv[3]) : path.join(__dirname, '../src/preload/webviewPreload.js'), 'candidate');
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
