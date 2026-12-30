// Offline end-to-end comparison. Both builds use the exact same Electron and workload.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const [source,report]=process.argv.slice(2);
if(!source||!report)throw Error('Usage: electron tools/performance-smoke.cjs <edition-root> <output.json>');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'laplace-bench-'));
app.setPath('userData',dir);app.setPath('sessionData',dir);
app.commandLine.appendSwitch('mute-audio');
const errors=[];
app.on('web-contents-created',(_,c)=>c.on('console-message',({level,message})=>{
  if(level==='error'&&!message.includes('ERR_BLOCKED_BY_CLIENT'))errors.push(message.slice(0,160));
}));
app.whenReady().then(()=>{
  for(const ss of [session.defaultSession,session.fromPartition('persist:livewall')]){
    ss.webRequest.onBeforeRequest((d,cb)=>cb({cancel:! /^(file|data|about|blob|devtools):/.test(d.url)}));
  }
});
require(path.resolve(source,'src/main/main.js'));
async function workload(){
  const {state,saveSettings}=await import('./js/state.js');
  const side=await import('./js/sidebar.js'),w=state.workspace;
  const $=id=>document.getElementById(id);
  const check=(condition,s)=>{if(!condition)throw Error('Failed: '+s)};
  const send=(name,detail)=>window.dispatchEvent(new CustomEvent(name,{detail}));
  const flush=()=>document.body.offsetHeight;
  const result={};
  const sample=(name,fn,n=16,batch=1)=>{
    fn(0);flush();
    const times=[];
    for(let i=0;i<n;i++){
      const t=performance.now();
      for(let j=0;j<batch;j++){fn(1+i*batch+j);flush()}
      times.push((performance.now()-t)/batch);
    }
    times.sort((a,b)=>a-b);
    result[name]={medianMs:(times[(n-1)>>1]+times[n>>1])/2,p90Ms:times[Math.ceil(n*.9)-1],samples:n,batch};
  };
  function additions(el,fn){
    const obs=new MutationObserver(()=>{});obs.observe(el,{childList:true});
    fn();const count=obs.takeRecords().reduce((n,r)=>n+r.addedNodes.length,0);
    obs.disconnect();return count;
  }
  check(!state.rooms.length&&!w.tiles.length,'empty profile');
  state.settings.rail=true;
  w.sidebarOpen=true;send('lw:prefs');
  state.rooms=Array.from({length:1000},(_,i)=>({
    id:'r'+i,roomKey:String(10000+i),url:'https://live.bilibili.com/'+(10000+i),
    platform:'bilibili',alias:'测试'+(i*727%1000),groupId:'default'
  }));
  const list=$('room-list');
  const draw=()=>{side.renderRoomList();return list.scrollHeight};
  const allRooms=state.rooms;
  state.rooms=allRooms.slice(0,9);
  sample('nineRooms',i=>{
    state.runtime.liveStatuses.r3={state:i%2?'live':'offline',isLive:Boolean(i%2),lastSuccessAt:Date.now()};
    draw();
  },16);
  delete state.runtime.liveStatuses.r3;
  state.rooms=allRooms;
  const start=performance.now();draw();flush();result.firstDrawMs=performance.now()-start;
  result.cardCount=list.querySelectorAll('.room-card').length;
  check(result.cardCount>=3&&list.scrollHeight>list.clientHeight,'room library');
  sample('roomChange',i=>{
    state.runtime.liveStatuses['r'+i]={state:'live',isLive:true,lastSuccessAt:Date.now()};
    draw();
  },10);
  state.settings.roomSort='name';draw();flush();
  sample('nameSort',i=>{
    state.runtime.liveStatuses['r'+(45+i)]={state:'live',isLive:true,lastSuccessAt:Date.now()};
    draw();
  },9,4);
  check(list.querySelector('.room-card').textContent.includes('测试0'),'name order');
  sample('visibleNameSort',i=>{
    state.runtime.liveStatuses.r0={state:i%2?'live':'offline',isLive:Boolean(i%2),lastSuccessAt:Date.now()};
    draw();
    check(!!list.querySelector('.room-card').querySelector('.badge-live')===Boolean(i%2),'visible live state changed');
  },10);
  state.runtime.searchQuery='测试999';draw();
  check(list.querySelectorAll('.room-card').length===1&&list.innerText.includes('测试999'),'search');
  state.runtime.searchQuery='';draw();
  await window.liveWall.replaceSection('rooms',state.rooms);
  const unchanged=(await window.liveWall.getStore()).rooms;
  check(unchanged.length===1000,'save library');
  const ipcTimes=[];
  for(let i=0;i<17;i++){
    const t=performance.now();
    await saveSettings({rail:Boolean(i%2===0)});
    if(i)ipcTimes.push(performance.now()-t);
    check(state.settings.rail===Boolean(i%2===0),'saved rail');
  }
  const stored=await window.liveWall.getStore();
  check(stored.rooms.length===1000&&stored.settings.rail,'settings did not overwrite rooms');
  ipcTimes.sort((a,b)=>a-b);
  result.settingsRoundTrip={medianMs:(ipcTimes[7]+ipcTimes[8])/2,p90Ms:ipcTimes[14],samples:16};
  w.sidebarOpen=false;send('lw:prefs');flush();
  const rail=$('rail');
  const buttons=()=>rail.querySelectorAll('button');
  result.railCount=buttons().length;
  check(buttons().length>=5&&rail.clientWidth>0&&rail.scrollHeight>44000,'compact rail');
  const pos=buttons()[1].getBoundingClientRect();
  check(pos.width===33&&pos.top>buttons()[0].getBoundingClientRect().bottom,'rail spacing');
  rail.scrollTop=rail.scrollHeight;rail.dispatchEvent(new Event('scroll'));flush();
  const last=rail.querySelector('button:last-child');
  check(last.title===state.rooms[999].alias&&last.getBoundingClientRect().bottom<=rail.getBoundingClientRect().bottom+1,'rail tail');
  rail.scrollTop=0;rail.dispatchEvent(new Event('scroll'));flush();
  const app=$('app');
  sample('railResize',i=>{
    app.style.width=1380+(i%40)+'px';
    send('resize');
  },18,3);
  app.style.width='';flush();
  result.resizeButtons=additions(rail,()=>send('resize'));
  const tile=i=>({id:'t'+i,roomId:'r'+i,roomKey:String(10000+i),platform:'bilibili',title:'直播间'+i,volume:1});
  w.tiles=[tile(0),tile(1)];w.activeAudioTileId='t0';w.mainTileId='t1';
  sample('railSelect',i=>{w.tiles[1]=tile(1+i%2);send('lw:layout')},18,2);
  check(buttons()[1].classList.contains('active')&&rail.querySelectorAll('.active').length===2,'rail active');
  state.rooms[0]={...state.rooms[0],alias:'新房间'};
  send('lw:rooms');check(buttons()[1].title==='新房间','renamed room');
  const [removed]=state.rooms.splice(6,1);
  state.rooms.unshift(state.rooms.pop());send('lw:rooms');
  check(buttons()[buttons().length-1].title===state.rooms.at(-1).alias&&buttons()[1].title===state.rooms[0].alias&&
    !Array.from(rail.children).some(b=>b.title===removed.alias),'rail order and removal');
  w.sidebarOpen=true;w.tiles=[tile(0),tile(1)];send('lw:layout');
  $('toggle-chat').click();
  const feed=$('chat-feed'),filter=$('chat-filter');
  const chat=i=>send('lw:chat',{id:'t'+(i%2),text:'消息'+i,isSuperChat:i%7===0});
  const commit=()=>filter.dispatchEvent(new Event('change'));
  for(let i=0;i<180;i++)chat(i);commit();flush();
  check(feed.children.length===180&&feed.firstElementChild.classList.contains('paid'),'paid message');
  let seq=180;
  // Force a synchronous flush using the existing filter change handler rather
  // than measuring the timer's deliberate 180 ms waiting period.
  const append=()=>{chat(seq++);commit()};
  sample('chatAppend',append,24,3);
  result.chatRowsAdded=additions(feed,append);
  check(feed.children.length===180&&feed.firstElementChild.lastChild.data==='消息'+(seq-180)&&
    feed.lastElementChild.lastChild.data==='消息'+(seq-1),'chat order + trim');
  filter.value='listen';commit();
  check(feed.children.length===90&&feed.firstElementChild.firstChild.textContent==='直播间0','filtered chat');
  sample('listeningVolume',i=>{w.masterVolume=(i%10+1)/10;send('lw:audio')},20,4);
  w.activeAudioTileId='t1';send('lw:audio');
  check(feed.children.length===90&&feed.lastElementChild.firstChild.textContent==='直播间1','switch listening');
  w.tiles[1].title='新主播';send('lw:layout');check(feed.firstElementChild.firstChild.textContent==='新主播','rename');
  filter.value='t1';commit();w.tiles.pop();send('lw:layout');
  check(filter.value===''&&feed.children.length===90,'closed tile');
  $('chat-close').click();$('toggle-chat').click();
  check(feed.children.length===0,'chat reset');
  filter.value='t0';commit();
  chat(0);
  await new Promise(resolve=>setTimeout(resolve,320));
  check(feed.children.length===1,'natural timer delivered message');
  for(let i=0;i<180;i++)chat(1);
  commit();
  check(!feed.children.length&&feed.textContent.includes('等待'),'expired filtered rows');
  check(!(await window.liveWall.getStore()).rooms.some(r=>r.alias==='新房间'),'independent IPC copies');
  return result;
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function run(){
  await app.whenReady();
  for(let i=0;i<100;i++){
    const win=BrowserWindow.getAllWindows()[0];
    if(win&&!win.webContents.isLoading()&&await win.webContents.executeJavaScript("document.querySelector('#app')?.dataset.ready==='true'")){
      win.setSize(1440,860);await delay(350);
      const result=await win.webContents.executeJavaScript('('+workload.toString()+')()',true);
      if(errors.length)throw Error(errors.join(' | '));
      result.electron=process.versions.electron;
      fs.mkdirSync(path.dirname(report),{recursive:true});
      fs.writeFileSync(report,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
      console.log(JSON.stringify(result));return;
    }
    await delay(120);
  }
  throw Error('Application boot timed out');
}
setTimeout(()=>app.exit(2),120000).unref();
run().then(()=>app.exit(0),e=>{console.error(e);app.exit(1)});
