// Run with Node. Two Electron processes share one newly-created, disposable profile.
// Optional arguments: a portable build and its freshly extracted archive.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
if(!process.versions.electron){
  const {spawnSync}=require('node:child_process');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pure-restart-'));
  const builds=process.argv.slice(2);
  for(const [n,phase] of ['write','read'].entries()){
    const build=builds[n]||builds[0];
    const appRoot=build?path.resolve(build,'resources/app'):path.resolve(__dirname,'..');
    const r=spawnSync(require('electron'),[__filename,phase,tmp,appRoot],{windowsHide:true,timeout:35000,encoding:'utf8'});
    if(r.status!==0)console.error(r.stderr,r.stdout);
    assert.equal(r.status,0,phase);
    console.log(phase+' OK');
  }
}else{
  const {app,session,BrowserWindow}=require('electron');
  const [phase,dir,root]=process.argv.slice(2);
  assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));
  assert.match(path.basename(dir),/^pure-restart-[a-zA-Z0-9]+$/);
  for(const key of ['userData','sessionData'])app.setPath(key,dir);
  app.commandLine.appendSwitch('mute-audio');
  app.commandLine.appendSwitch('disable-background-networking');
  app.whenReady().then(()=>{
    for(const ss of [session.defaultSession,session.fromPartition('persist:livewall')])
      ss.webRequest.onBeforeRequest((d,cb)=>cb({cancel:! /^(file|data|about|blob):/.test(d.url)}));
  });
  require(path.join(root,'src/main/main.js'));
  async function run(){
    await app.whenReady();
    const pause=ms=>new Promise(r=>setTimeout(r,ms));
    let win;
    const ev=code=>win.webContents.executeJavaScript(code,true);
    async function waitFor(fn){
      for(let i=0;i<120;i++){if(await fn())return;await pause(80)}
      throw new Error('UI wait timed out');
    }
    await waitFor(()=>(win=BrowserWindow.getAllWindows()[0]));
    assert.ok(!win.isVisible());
    await waitFor(()=>ev('document.getElementById("app")?.dataset.ready==="true"'));
    await ev('window.by=id=>document.getElementById(id);true');
    if(phase==='write'){
      await ev(`(async()=>{
        by('theme-toggle').click();
        document.querySelector('button[data-mode=light]').click();
        document.querySelector('button[data-preset=ember]').click();
        by('theme-name').value='跨进程恢复';
        by('theme-name').dispatchEvent(new Event('input'));
        const canvas=document.createElement('canvas');
        canvas.width=1920;canvas.height=1080;
        const ctx=canvas.getContext('2d');ctx.fillStyle='#2082bb';ctx.fillRect(0,0,1920,1080);
        const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg'));
        const dt=new DataTransfer();dt.items.add(new File([blob],'test.jpg',{type:'image/jpeg'}));
        by('theme-bg-file').files=dt.files;by('theme-bg-file').dispatchEvent(new Event('change'));
      })()`);
      await waitFor(()=>ev("!by('theme-save').disabled && getComputedStyle(by('canvas-empty')).backgroundImage.includes('data:image/webp')"));
      await ev("by('theme-save').click()");
    }else assert.equal(phase,'read');
    assert.ok(await ev(`(async()=>{
      const img=new Image(),root=document.documentElement;
      const stored=JSON.parse(localStorage.getItem('laplacelive-pure.theme.v1'));
      img.src=stored.wallpaper;await img.decode();
      return root.dataset.mode==='light' && root.dataset.preset==='ember' &&
        document.querySelector('.welcome h1').textContent==='跨进程恢复' &&
        getComputedStyle(by('canvas-empty')).backgroundImage.includes(stored.wallpaper) &&
        img.naturalWidth===1920 && img.naturalHeight===1080;
    })()`));
    win.close();
  }
  setTimeout(()=>app.exit(2),26000).unref();
  run().catch(e=>{console.error(e);app.exit(1)});
}

