'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const preload = fs.readFileSync(path.resolve(__dirname, '../src/preload/webviewPreload.js'), 'utf8');
const ranges = (...pairs) => ({length:pairs.length, start:i=>pairs[i][0], end:i=>pairs[i][1]});

function player(options = {}) {
  const reports = [], hooks = {}, input = {}, timers = new Map(), classes = new Set(['ytp-live']);
  let now = 0, serial = 0, callback;
  const video = Object.assign(new EventTarget(), {
    tagName:'VIDEO', currentTime:20, duration:Infinity, volume:1, videoWidth:1280, videoHeight:720,
    paused:false, ended:false, readyState:4, total:60, dropped:0, plays:0, error:null,
    buffered:ranges([0,20], [24,29]), seekable:ranges([0,30]),
    getVideoPlaybackQuality(){return {totalVideoFrames:this.total,droppedVideoFrames:this.dropped}},
    requestVideoFrameCallback(fn){callback=fn;return 1;},
    cancelVideoFrameCallback(){callback=null;},
    play(){this.plays++;return Promise.resolve();},
    emit(name){this.dispatchEvent(new Event(name))},
    ...options.video
  });
  const player = {
    classList:{contains: name => classes.has(name)}, watchId:'abc123def45', liveBadge:false, hasDuration:true,
    contains: node => node===video,
    closest(selector){return selector==='ytd-watch-flexy[video-id]' ? {getAttribute:()=>this.watchId} : null},
    querySelector(selector){
      if(selector==='.ytp-time-duration' && this.hasDuration)return {getClientRects:()=>[1]};
      return selector==='.ytp-live-badge' && this.liveBadge ? {getClientRects:()=>[1]} : null;
    }
  };
  const location={hostname:'www.youtube.com',pathname:'/watch',protocol:'https:',search:'?v=abc123def45&unused=not-for-ipc'};
  const error = {
    innerText:options.message || '', hidden:false, getClientRects(){return this.hidden ? [] : [1]},
    closest(selector){return selector.includes('.ytp-error') ? this : null}
  };
  const document = {
    title:'fixture', body:{}, addEventListener(){}, video:options.noVideo ? null : video, modal:false,
    getElementById:id=>id==='movie_player'?player:null,
    querySelector(selector) {
      if (selector.includes('.ad-showing') && classes.has('ad-showing')) return player;
      if (selector.includes('#movie_player video')) return this.video;
      if (selector === 'video') return video; // an unrelated autoplaying preview
      return null;
    },
    querySelectorAll(selector){
      if(selector.includes('.ytp-error')) return [error];
      if(selector.includes('dialog') && this.modal) return [{getClientRects:()=>[1]}];
      return [];
    }
  };
  const ipcRenderer = {
    on(name, fn){hooks[name]=fn}, send(){},
    sendToHost(channel, data){ reports.push({channel,data:structuredClone(data)}) }
  };
  vm.runInNewContext(preload,{
    require:()=>({ipcRenderer}), document, performance:{now:()=>now}, AbortController,
    location,
    window:{addEventListener(name,fn){(input[name]??=[]).push(fn)}},
    setTimeout(fn,ms){timers.set(++serial,{fn,at:now+ms});return serial},
    clearTimeout(id){timers.delete(id)}, requestAnimationFrame(){}
  });
  function advance(ms){
    const end=now+ms;
    for(;;) {
      const task=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      if (!task || task[1].at > end) break;
      now=task[1].at;
      timers.delete(task[0]);
      task[1].fn();
    }
    now=end;
  }
  const send = (name,data) => hooks[name](null,data);
  const values = channel => reports.filter(e=>e.channel===channel).map(e=>e.data);
  send('lw:config',{mode:options.mode || 'pure',autoRetry:options.autoRetry!==false});
  return {
    video,document,error,classes,advance,reports,values,send,location,player,
    playback:()=>values('tile-playback').at(-1),
    input:name=>input[name].forEach(fn=>fn({isTrusted:true})),
    frame(){const fn=callback; callback=null;fn?.()}
  };
}

test('visible player failures are classified before the first frame without leaking their text',()=>{
  const cases=[
    ['An error occurred. Please try again later. (Playback ID: hidden-text)', 'player',true],
    ['此内容不可用，请稍后再试。', 'player',true],
    ['请检查你的网络连接', 'network',true],
    ['Sign in to confirm you’re not a bot. Please try again later.', 'restricted',false],
    ['仅限会员专享，可登录查看', 'restricted',false],
    ['Live stream has ended', 'ended',false],
    ['Waiting for this channel to go live', 'upcoming',false],
    ['This video is private (Playback ID: masked)', 'unavailable',false],
  ];
  for (const [message,reason,retry] of cases) {
    const f=player({noVideo:true,message});
    assert.equal(f.playback().reason,reason);
    assert.equal(f.playback().status,reason==='ended'?'ended':'failed');
    assert.equal(f.playback().networkError,retry);
    assert.equal(f.values('tile-protected').includes(true),!retry);
    assert.ok(!JSON.stringify(f.reports).includes(message));
  }
});

test('source loss after playback is recoverable despite a preceding pause event and no MediaError',()=>{
  const f=player();
  f.video.paused=true;
  f.video.emit('pause');
  Object.assign(f.video,{readyState:0,total:0,currentTime:0});
  f.video.emit('emptied');
  assert.equal(f.playback().status,'buffering');
  f.error.innerText='發生錯誤。請稍後再試。';
  f.advance(2000);
  assert.equal(f.playback().reason,'player');
  assert.ok(f.playback().networkError);
  assert.ok(!f.values('tile-playback').some(e=>e.status==='paused'));
  f.error.hidden=true;
  Object.assign(f.video,{readyState:4,paused:false,total:1});
  f.video.emit('playing');f.frame();
  assert.equal(f.playback().status,'playing');
});

test('a genuine pause survives polling, source changes during autoplay never mark a user pause',async()=>{
  const f=player();
  f.input('keydown');
  f.video.paused=true;
  f.video.emit('pause');
  assert.equal(f.playback().status,'paused');
  f.advance(20000);
  assert.equal(f.playback().status,'paused');
  assert.equal(f.video.plays,0);
  const g=player({video:{
    paused:true,total:0,play(){this.paused=true;this.readyState=0;return Promise.reject({name:'AbortError'})}
  }});
  await Promise.resolve();
  g.advance(2000);
  assert.equal(g.playback().status,'first-frame');
});

test('a restored source can resume once without touching ads, consent or a user pause',()=>{
  for (const kind of ['ordinary','disabled','ad','modal','paused']){
    const f=player({autoRetry:kind!=='disabled'});
    if (kind==='ad') f.classes.add('ad-showing');
    if (kind==='paused') f.input('pointerdown');
    f.video.paused=true;
    f.video.emit('pause');
    f.video.readyState=0;
    f.video.emit('emptied');
    if (kind==='modal') f.document.modal=true;
    f.video.readyState=4;
    f.video.emit('loadeddata');
    f.video.emit('canplay');
    assert.equal(f.video.plays,kind==='ordinary'?1:0,kind);
  }
});

test('ticking audio and dropped frames cannot conceal a frozen YouTube picture',()=>{
  const f=player();
  for(let i=0;i<3;i++){
    f.video.currentTime+=1.8;
    f.video.total+=50;
    f.video.dropped+=50;
    f.advance(1800);
  }
  assert.equal(f.playback().status,'buffering');
  assert.equal(f.values('tile-stats').at(-1).fps,0);
  f.video.emit('playing');
  assert.equal(f.playback().status,'buffering');
  f.video.total+=1;
  f.frame();
  assert.equal(f.playback().status,'playing');
});

test('a silent loss of the media source cannot remain stuck on playing',()=>{
  const f=player();
  Object.assign(f.video,{paused:true,readyState:0,total:0,currentTime:0});
  f.advance(5400);
  assert.equal(f.playback().status,'buffering');
});

test('only a seekable replay of the matching watch video supplies a resume position',()=>{
  const f=player();
  const stats=()=>f.values('tile-stats').at(-1);
  assert.equal(stats().resumeAt,undefined);
  f.video.duration=300;
  f.video.currentTime=21.93;
  f.video.total+=30;
  f.advance(1800);
  assert.equal(stats().resumeAt,undefined,'a DVR live player can have a finite duration');
  f.classes.clear();
  f.video.total+=30;
  f.advance(1800);
  assert.equal(stats().resumeAt,21);
  assert.equal(stats().resumeVideoId,'abc123def45');
  assert.ok(!JSON.stringify(f.reports).includes('not-for-ipc'));
  for(const change of [
    f=>f.classes.add('ad-showing'),
    f=>f.classes.add('ad-interrupting'),
    f=>{f.player.liveBadge=true},
    f=>{f.player.hasDuration=false},
    f=>{f.player.watchId='def123abc45'},
    f=>{f.location.pathname='/@NASA/live'},
    f=>{f.location.search='?v=invalid'},
    f=>{f.video.duration=Infinity},
    f=>{f.video.seekable=ranges([0,2],[28,30])},
    f=>{f.video.seekable=ranges([19,30])},
    f=>{f.video.videoHeight=0},
    f=>{f.video.paused=true},
    f=>{f.video.seeking=true},
    f=>{f.video.readyState=1},
    f=>{f.video.total=0;f.video.dropped=0;f.video.emit('emptied')},
    f=>f.send('lw:set-mode','original')
  ]){
    const f=player();
    f.video.duration=300;
    f.video.total+=30;
    f.classes.clear();
    change(f);
    f.advance(1800);
    const sample=f.values('tile-stats').at(-1);
    assert.equal('resumeAt' in sample,false,String(change));
    assert.equal('resumeVideoId' in sample,false,String(change));
  }
});

test('an actual live buffer gap can be crossed once before host replacement',()=>{
  const f=player();
  f.video.duration=600755; // observed on live DVR streams without ytp-live
  f.classes.clear();
  f.player.liveBadge=true;
  f.video.readyState=1;
  f.video.emit('waiting');
  f.advance(5400);
  assert.equal(f.video.currentTime,20);
  f.advance(1800);
  assert.equal(f.video.currentTime,24.15);
  assert.equal(f.playback().status,'buffering');
  f.video.currentTime=20;
  f.advance(9000);
  assert.equal(f.video.currentTime,20);
  f.video.total+=10;
  f.video.readyState=4;
  f.advance(1800);
  assert.equal(f.playback().status,'playing');
});

test('autonomous gap repair is limited to active live video and respects consent and preferences',()=>{
  for(const update of [
    f=>f.send('lw:danmaku-prefs',{autoRetry:false}),
    f=>f.send('lw:set-mode','original'),
    f=>f.classes.add('ad-showing'),
    f=>{f.classes.clear();f.video.duration=120},
    f=>f.input('pointerdown'),
    f=>{f.document.modal=true},
    f=>{f.video.seeking=true},
    f=>{f.video.paused=true},
    f=>{f.video.seekable=ranges([0,22])},
    f=>{f.video.buffered=ranges([0,21],[24,30])},
    f=>{f.video.buffered=ranges([200,230]);f.video.seekable=ranges([0,230])}
  ]){
    const f=player();
    f.video.readyState=1;
    update(f);
    f.advance(9000);
    assert.equal(f.video.currentTime,20,String(update));
  }
});

test('an unrelated preview cannot clear the failure, network and decoder errors can retry',()=>{
  const f=player({noVideo:true});
  f.advance(1800);
  assert.equal(f.playback(),undefined);
  f.document.video=f.video;
  f.advance(1800);
  assert.equal(f.playback().status,'playing');
  for (const [code,reason,retry] of [[2,'network',true],[3,'decode',true],[4,'',false]]){
    f.video.error={code};
    f.video.emit('error');
    assert.equal(f.playback().reason,reason);
    assert.equal(f.playback().networkError,retry);
  }
});

// Optional anonymous smoke test: electron tests/videohealth.test.cjs --public
// Only booleans, dimensions and playback counters leave the isolated players.
if (process.versions.electron && process.argv.includes('--public')) {
  const {app,BrowserWindow,session}=require('electron');
  const {protectHost,lockNavigation}=require('../src/main/guard.js');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lw-resume-'));
  for (const key of ['userData','sessionData']) app.setPath(key,dir);
  app.commandLine.appendSwitch('mute-audio');
  app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
  app.on('web-contents-created',(_event,guest)=>{
    if(guest.getType()!=='webview')return;
    lockNavigation(guest);
    guest.setAudioMuted(true);
    guest.setBackgroundThrottling(false);
  });
  async function run(){
    await app.whenReady();
    session.defaultSession.webRequest.onBeforeRequest((d,done)=>done({cancel:!d.url.startsWith('file:')||d.url.endsWith('/js/app.js')}));
    session.fromPartition('persist:livewall').setPermissionRequestHandler((_wc,_permission,done)=>done(false));
    const win=new BrowserWindow({show:false,width:1280,height:560,webPreferences:{
      contextIsolation:true,sandbox:true,webviewTag:true,backgroundThrottling:false
    }});
    protectHost(win);
    await win.loadFile(path.resolve(__dirname,'../src/renderer/index.html'));
    const evaluate=fn=>win.webContents.executeJavaScript('('+fn+')()');
    await evaluate(()=>{
      document.body.replaceChildren();
      const sources=['https://www.youtube.com/watch?v=jNQXAC9IVRw','https://www.youtube.com/@NASA/live'];
      window.players=sources.map(url=>{
        const v=document.createElement('webview'), stats={};
        v.setAttribute('partition','persist:livewall');
        v.setAttribute('muted','');
        v.style.cssText='width:600px;height:480px';
        v.addEventListener('dom-ready',()=>v.send('lw:config',{mode:'pure',hostAudioMuted:true,autoRetry:false}));
        v.addEventListener('ipc-message',event=>{
          const data=event.args[0];
          if(event.channel==='tile-playback')stats.status=data.status;
          if(event.channel==='tile-stats' && data.resumeAt>0)stats.at=data.resumeAt;
        });
        v.src=url;
        document.body.appendChild(v);
        return {v,stats};
      });
    });
    let direct=false,confirmed=false;
    for(let i=0;i<20;i++){
      await new Promise(resolve=>setTimeout(resolve,2000));
      const rows=await evaluate(()=>Promise.all(window.players.map(async({v,stats})=>{
        function details(){
          const p=document.getElementById('movie_player'),v=p?.querySelector('video.html5-main-video');
          if(!v)return {loading:true};
          const id=new URL(location.href).searchParams.get('v');
          return {
            sameId:!!id && p.closest('ytd-watch-flexy[video-id]')?.getAttribute('video-id')===id,
            timerVisible:!!p.querySelector('.ytp-time-duration')?.getClientRects().length,
            ad:p.classList.contains('ad-showing'),
            declaredLive:!!p.getPlayerResponse?.()?.videoDetails?.isLive,
            badge:!!p.querySelector('.ytp-live-badge')?.getClientRects().length,
            frames:v.getVideoPlaybackQuality().totalVideoFrames
          };
        }
        try{return {...stats,...await v.executeJavaScript('('+details+')()')}}catch{return {loading:true}}
      })));
      console.log('sample',JSON.stringify(rows));
      const [vod,live]=rows;
      if(!confirmed && vod.at>=2 && !vod.ad && vod.sameId){
        confirmed=true;
        await evaluate(()=>window.players[0].v.remove());
      }
      if(live.declaredLive && live.at)throw Error('unexpected resume for live');
      if(live.status==='playing' && live.declaredLive && !live.ad && live.frames>120){
        if(direct && live.sameId && confirmed)return;
        if(!direct){
          await evaluate(async()=>{
            const {v}=window.players[1];
            const id=await v.executeJavaScript("document.getElementById('movie_player').getPlayerResponse().videoDetails.videoId");
            if(!/^[a-zA-Z0-9_-]{11}$/.test(id))throw Error('no public video');
            await v.loadURL('https://www.youtube.com/watch?v='+id);
          });
          direct=true;
        }
      }
    }
    throw Error('did not confirm both public player positions');
  }
  setTimeout(()=>app.exit(2),50000);
  run().then(()=>app.exit(0),error=>{console.error(error.name,error.message.slice(0,120));app.exit(1)});
}
