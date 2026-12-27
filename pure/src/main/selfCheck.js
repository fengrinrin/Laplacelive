// Opt-in, offline diagnostics for the portable binary. The entry point selects
// an isolated profile before acquiring the instance lock and before app.ready.
const { app } = require('electron');
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
async function run(win) {
  const read = script => win.webContents.executeJavaScript(script);
  const stop = Date.now()+32000;
  async function wait(check){
    while(Date.now()<stop){if(await read(check))return;await pause(90)}
    throw new Error('Self-check timeout');
  }
  try{
    await wait("document.getElementById('app')?.dataset.ready==='true'");
    if(app.isPackaged){
      const fs=require('fs'), path=require('path'), root=path.dirname(process.execPath);
      if(app.getName()!=='laplacelive-pure')throw Error('Application identity');
      for(const file of ['使用说明.html','YouTube 订阅插件安装说明.html','youtube-follow/manifest.json']){
        if(!fs.statSync(path.join(root,file)).isFile())throw Error('Release file');
      }
    }
    await read("document.getElementById('try-demo').click()");
    await wait("document.querySelectorAll('.stream-tile[data-status=playing]').length===4");
    await read(`document.getElementById('launch-layout').click();document.querySelector('[data-kind=side]').click();document.getElementById('master-mute').click();`);
    await wait("document.querySelectorAll('webview').length===4 && [...document.querySelectorAll('webview')].every(v=>v.isAudioMuted())");
    await pause(450);
    const count=await read("window.liveWall.getStore().then(d=>d.workspace.tiles.length)");
    if(count!==4)throw new Error('Workspace not committed');
    await read(`window.pureTestViews=[...document.querySelectorAll('webview')].map(v=>v.getWebContentsId());
      document.getElementById('theme-toggle').click();
      document.querySelector('button[data-preset=forest]').click();
      document.getElementById('theme-save').click();`);
    await wait("document.documentElement.dataset.preset==='forest' && document.querySelectorAll('.stream-tile[data-status=playing]').length===4 && [...document.querySelectorAll('webview')].every((v,i)=>v.getWebContentsId()===window.pureTestViews[i])");
    console.log('LaplaceLive Pure self-check passed: theme, 4 players, layout, mute, persistence.');
    app.exit(0);
  }catch{
    console.error('LaplaceLive Pure self-check failed.');app.exit(1);
  }
}
module.exports={run};
