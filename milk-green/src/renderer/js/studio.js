import {createCardList} from './sidebar.js';
import {state,showToast,scheduleWorkspaceSave,getRoomDisplayName} from './state.js';
import {setAudioMode,toggleMasterMute,selectAudio,toggleAudioLock,setTileVolume,toggleTileMute,setLevel,isTileAudible} from './audioEngine.js';
import {applyLayout,undoLayout,canUndoLayout,setMainTile} from './layoutEngine.js';
import {openRoomOnCanvas,broadcastDanmakuPrefs,getPlaybackStats,retryFailedTiles,refreshAllTileRects} from './tileManager.js';
import {icon} from './icons.js';
import {openModal} from './preferences.js';
const $=id=>document.getElementById(id);
const ws=()=>state.workspace, tiles=()=>ws().tiles;
const find=id=>tiles().find(t=>t.id===id);
const visible=id=>!$(id).classList.contains('hidden');
const active=(el,on)=>el.classList.toggle('active',!!on);
const percent=v=>Math.round(100*v);
function button(name,title,action){
  const b=document.createElement('button');
  b.type='button';b.title=title;b.setAttribute('aria-label',title);
  b.innerHTML=icon(name);b.onclick=action;
  return b;
}
function paintControl(el,symbol,title,selected){
  if(el.dataset.symbol!==symbol){el.innerHTML=icon(symbol);el.dataset.symbol=symbol}
  if(title&&el.title!==title)el.title=title;
  active(el,selected);
}
function setText(el,text){if(el.textContent!==text)el.textContent=text}
function setDisabled(el,value){if(el.disabled!==value)el.disabled=value}
function slider(el,v){
  if(el.valueAsNumber!==percent(v))el.value=String(percent(v));setText(el.nextElementSibling,el.value+'%');
}
const layouts=[
 ['smart','智能','0,0,28,28 31,0,15,13 31,16,15,12'],
 ['grid','平铺','0,0,22,13 25,0,21,13 0,16,22,12 25,16,21,12'],
 ['side','主屏 + 侧栏','0,0,31,28 34,0,12,8 34,10,12,8 34,20,12,8'],
 ['bottom','主屏 + 底栏','0,0,46,17 0,20,14,8 16,20,14,8 32,20,14,8'],
 ['stage','一主五副','0,0,30,18 33,0,13,8 33,10,13,8 0,20,14,8 16,20,14,8 32,20,14,8'],
 ['pip','画中画','0,0,46,28 26,14,17,11']
];
const messages=[];
function refreshPanel(){
  const w=ws();
  const compact=innerWidth<=1090 && state.runtime.chatOpen;
  active($('btn-toggle-sidebar'),state.runtime.fullscreen?$('app').classList.contains('reveal-rooms'):w.sidebarOpen&&!compact);
  active($('toggle-chat'),state.runtime.fullscreen?$('app').classList.contains('reveal-chat'):state.runtime.chatOpen);
  $('sidebar').classList.toggle('collapsed',!w.sidebarOpen);
  $('rail').classList.toggle('hidden',w.sidebarOpen||!state.settings.rail);
  $('status').classList.toggle('hidden',!state.settings.statusBar);
  $('app').classList.toggle('immersive-headers',w.immersiveHeaders);
  active($('btn-toggle-immersive-headers'),w.immersiveHeaders);active($('btn-toggle-snap'),w.snapEnabled);
  active($('btn-always-on-top'),state.settings.alwaysOnTop);
  setDisabled($('btn-clear-canvas'),!w.tiles.length);
  setDisabled($('quick-clear'),!w.tiles.length);
  setDisabled($('undo-layout'),!canUndoLayout());
  for(const el of $('layouts').children)active(el,el.dataset.kind===w.layoutKind);
  for(const el of $('gaps').children)active(el,Number(el.dataset.gap)===w.gap);
  if(visible('rail'))renderRail();
  refreshAudio();
}
// The compact rail shares scrolling and keyboard navigation with the library.
// Rebuild the index only after room edits. Selection only visits mounted buttons.
let drawRail,railSource,railDirty=true,railActive=new Set();
function railButton(room,cached){
  if(!room)return cached||{el:button('plus','添加房间',()=>$('btn-add-room').click())};
  const entry=cached||{el:document.createElement('button')};
  const b=entry.el,label=getRoomDisplayName(room);
  const src=state.runtime.liveStatuses[room.id]?.avatar||room.cachedAvatar||'';
  if(!cached){b.type='button';b.onclick=()=>openRoomOnCanvas(entry.room)}
  entry.room=room;
  if(entry.label!==label){
    b.title=label;b.setAttribute('aria-label',label);
    if(!src)b.textContent=label.slice(0,1);
    else if(entry.src===src)b.firstChild.alt=label[0];
  }
  if(entry.src!==src){
    if(src){
      const img=document.createElement('img');
      img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.alt=label[0];img.src=src;
      b.replaceChildren(img);
    }else if(entry.src)b.textContent=label.slice(0,1);
    entry.src=src;
  }
  entry.label=label;
  active(b,railActive.has(room.id));
  return entry;
}
function renderRail(){
  if(!visible('rail'))return;
  const rail=$('rail');
  const open=new Set(tiles().map(t=>t.roomId).filter(Boolean));
  const changed=open.size!==railActive.size||[...open].some(id=>!railActive.has(id));
  railActive=open;
  if(railDirty||railSource!==state.rooms){
    drawRail??=createCardList(rail,room=>room?.id||'',{height:33,gap:12,padding:12,selector:'button'});
    drawRail([null,...state.rooms],railButton);
    railDirty=false;railSource=state.rooms;
  }else if(changed){
    for(const b of rail.querySelectorAll('button'))active(b,open.has(b.dataset.cardKey));
  }
}
function mixRows(){
  const root=$('mix-rows');
  if(root.dataset.ids!==JSON.stringify(tiles().map(t=>t.id))){
    root.dataset.ids=JSON.stringify(tiles().map(t=>t.id));root.replaceChildren();
    if(!tiles().length)root.textContent='打开直播间后可在这里单独调节音量';
    for(const tile of tiles()){
      const row=document.createElement('div');
      row.className='mix-row';
      const title=document.createElement('span');
      const input=document.createElement('input');input.type='range';input.min=0;input.max=100;
      input.oninput=()=>setTileVolume(tile.id,Number(input.value)/100);
      input.onwheel=e=>{e.preventDefault();setTileVolume(tile.id,tile.volume-Math.sign(e.deltaY)*.05)};
      row.append(button('screen','设为主画面',()=>setMainTile(tile.id)),button('headphones','设为主听',()=>selectAudio(tile.id)),
        title,button('volume','切换此窗声音',()=>toggleTileMute(tile.id)),input,document.createElement('output'));
      root.append(row);
    }
  }
  tiles().forEach((t,i)=>{
    const [main,listen,title,mute,vol]=root.children[i].children;
    setText(title,t.title);if(title.title!==t.title){title.title=t.title;vol.title=t.title+' 音量'}
    active(main,t.id===ws().mainTileId);active(listen,t.id===ws().activeAudioTileId);
    paintControl(mute,isTileAudible(t)?'volume':'muted','切换此窗声音',isTileAudible(t));slider(vol,t.volume);
  });
}
function refreshAudio(){
  const w=ws();
  const muted=w.audioMode==='muted';
  const label={solo:'主听',muted:'已静音',mix:'主副音',all:'同时全开'}[w.audioMode];
  setText($('listen-label'),label+(['solo','mix'].includes(w.audioMode)?'  ·  '+(find(w.activeAudioTileId)?.title||'未选择'):''));
  paintControl($('status-lock'),w.audioLocked?'lock':'unlock','锁定主听',w.audioLocked);
  paintControl($('master-mute'),muted||!w.masterVolume?'muted':'volume','全局静音或恢复',muted);
  slider($('master-level'),w.masterVolume);
  if(visible('fly-mix')){
    active($('lock-mix'),w.audioLocked);
    $('mix-sub').classList.toggle('hidden',w.audioMode!=='mix');
    slider($('secondary-level'),w.secondaryVolume);slider($('mix-master'),w.masterVolume);mixRows();
  }
}
export function toggleSidebar(force=false){
  if(state.runtime.fullscreen){
    const root=$('app');
    if(innerWidth<=1090)root.classList.remove('reveal-chat');
    root.classList.toggle('reveal-rooms',force===true||!root.classList.contains('reveal-rooms'));
    refreshPanel();return;
  }
  const compact=innerWidth<=1090 && state.runtime.chatOpen;
  if(compact)toggleChat();
  ws().sidebarOpen=force===true||compact||!ws().sidebarOpen;
  refreshPanel();scheduleWorkspaceSave();
}
export function lock(){
  if(!tiles().length)return showToast('请先打开一个直播间');
  showToast(toggleAudioLock()?'已锁定主听窗口':'已解除主听锁定');
}
const statusNames={queued:'排队',loading:'连接中','first-frame':'等待首帧',playing:'播放中',paused:'已暂停',waiting:'等待开播',buffering:'缓冲中',ended:'已结束',failed:'失败'};
async function monitor(){
  const stats=getPlaybackStats();
  setText($('stat-label'),stats.length?stats.filter(s=>s.status==='playing').length+' / '+stats.length+' 路播放中':'播放监控');
  if(!visible('modal-monitor'))return;
  const m=await window.liveWall.getMetrics();
  $('metrics').replaceChildren();
  for(const [key,value] of [['CPU',m.cpu.toFixed(1)+'%'],['内存',Math.round(m.memory)+' MB'],['进程',m.processes]]){
    const el=document.createElement('span'),b=document.createElement('b');b.textContent=value;el.append(key,b);$('metrics').append(el);
  }
  const root=$('stat-list');root.replaceChildren();
  const row=values=>{
    const r=document.createElement('div');
    for(const val of values){
      const cell=document.createElement('span');cell.textContent=val;cell.title=String(val);r.append(cell);
    }
    root.append(r);
  };
  row(['窗口','状态','分辨率','FPS','丢帧']);
  for(const s of stats)row([find(s.id)?.title,statusNames[s.status]||'—',s.width?s.width+'×'+s.height:'—',s.fps??'—',s.dropped??'—']);
}
// A message stays in the 180-entry history even when hidden by the current filter.
// Rebuild only when the selected source, title, or sender color has changed.
let chatSequence=0,renderedThrough=0,chatMatch,senders=[],options=[];
function senderList(){
  return tiles().map(({id,title})=>({id,title}));
}
function sameSenders(snapshot){
  return snapshot.length===tiles().length&&snapshot.every((s,i)=>s.id===tiles()[i].id&&s.title===tiles()[i].title);
}
function renderChat(){
  if(!state.runtime.chatOpen)return;
  const id=$('chat-filter').value;
  const match=id==='main'?ws().mainTileId:id==='listen'?ws().activeAudioTileId:id;
  const rebuild=match!==chatMatch||!sameSenders(senders);
  if(!rebuild&&renderedThrough===chatSequence)return;
  const feed=$('chat-feed');
  const pending=[];
  for(let i=messages.length-1;i>=0;i--){
    const msg=messages[i];
    if(!rebuild&&msg.seq<=renderedThrough)break;
    if(match&&msg.id!==match)continue;
    const index=tiles().findIndex(t=>t.id===msg.id);
    if(index>=0)pending.push({msg,index});
  }
  renderedThrough=chatSequence;
  const oldest=messages[0]?.seq??Infinity;
  if(!rebuild&&!pending.length&&!(feed.firstElementChild?.messageSeq<oldest))return;
  const follow=feed.scrollHeight-feed.scrollTop-feed.clientHeight<40;
  if(rebuild){
    chatMatch=match;senders=senderList();feed.replaceChildren();
  }else{
    while(feed.firstElementChild?.messageSeq<oldest)feed.firstElementChild.remove();
  }
  if(pending.length){
    if(!feed.firstElementChild)feed.replaceChildren();
    const fragment=document.createDocumentFragment();
    for(const {msg,index} of pending.reverse()){
      const p=document.createElement('p'),b=document.createElement('b');
      b.textContent=tiles()[index].title;b.style.color='var(--sender-'+(index%5)+')';
      p.messageSeq=msg.seq;
      p.append(b,msg.text);if(msg.isSuperChat)p.className='paid';fragment.append(p);
    }
    feed.append(fragment);
  }
  if(!feed.firstElementChild)feed.textContent='等待新消息。部分页面需要切换到弹幕或侧聊模式，示例窗口仅展示本地画面。';
  if(follow)feed.scrollTop=feed.scrollHeight;
}
function chatOptions(){
  const el=$('chat-filter');
  if(el.options.length<3||!sameSenders(options)){
    const v=el.value;
    options=senderList();
    el.replaceChildren(new Option('所有直播间',''),new Option('跟随主画面','main'),new Option('跟随主听','listen'));
    for(const tile of options)el.add(new Option(tile.title,tile.id));
    el.value=v;if(el.selectedIndex<0)el.selectedIndex=0;
  }
  renderChat();
}
function toggleChat(){
  if(state.runtime.fullscreen){
    const root=$('app');
    if(innerWidth<=1090)root.classList.remove('reveal-rooms');
    state.runtime.chatOpen=root.classList.toggle('reveal-chat');
  }else state.runtime.chatOpen=!state.runtime.chatOpen;
  active($('toggle-chat'),state.runtime.chatOpen);
  $('chat-panel').classList.toggle('hidden',!state.runtime.chatOpen);
  if(!state.runtime.chatOpen){messages.length=0;chatMatch=undefined;senders=[];$('chat-feed').replaceChildren()}
  chatOptions();broadcastDanmakuPrefs();refreshPanel();
}
export function bindStudio(){
  for(const [kind,name,rects] of layouts){
    const b=document.createElement('button');
    const shapes=rects.split(' ').map(vals=>{
      const [x,y,w,h]=vals.split(',');
      return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="1.8"/>';
    });
    b.innerHTML='<svg viewBox="-1 -1 48 30" width="42" height="28">'+shapes.join('')+'</svg>'+name;
    b.dataset.kind=kind;
    b.onclick=()=>{applyLayout(kind);refreshPanel()};
    $('layouts').append(b);
  }
  for(const n of [0,2,4,8]){
    const b=document.createElement('button');b.dataset.gap=n;b.textContent=n+' px';
    b.onclick=()=>{ws().gap=n;refreshAllTileRects();refreshPanel();scheduleWorkspaceSave()};
    $('gaps').append(b);
  }
  $('undo-layout').onclick=()=>undoLayout();
  for(const kind of ['mix','layout']){
    const b=$('launch-'+kind),fly=$('fly-'+kind);
    b.onclick=()=>{
      const opening=!visible(fly.id);
      for(const el of document.querySelectorAll('.fly'))el.classList.add('hidden');
      if(opening){
        fly.classList.remove('hidden');
        fly.style.right=Math.max(10,innerWidth-b.getBoundingClientRect().right-12)+'px';
        refreshPanel();
      }
    };
  }
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('.fly,#launch-mix,#launch-layout,#listen-label'))for(const el of document.querySelectorAll('.fly'))el.classList.add('hidden');
  },true);
  for(const [id,key] of [['btn-toggle-snap','snapEnabled'],['btn-toggle-immersive-headers','immersiveHeaders']]){
    $(id).onclick=()=>{ws()[key]=!ws()[key];refreshPanel();refreshAllTileRects();scheduleWorkspaceSave()};
  }
  $('btn-toggle-sidebar').onclick=toggleSidebar;
  $('btn-always-on-top').onclick=async()=>{state.settings.alwaysOnTop=await window.liveWall.windowControl('toggle-always-on-top');refreshPanel()};
  for(const b of $('audio-mode-group').children)b.onclick=()=>b.dataset.audioMode==='muted'?toggleMasterMute():setAudioMode(b.dataset.audioMode);
  $('master-mute').onclick=toggleMasterMute;
  $('listen-label').onclick=()=>$('launch-mix').click();
  $('lock-mix').onclick=$('status-lock').onclick=lock;
  for(const id of ['master-level','mix-master','secondary-level']){
    const el=$(id);
    el.oninput=()=>setLevel(id==='secondary-level'?'secondaryVolume':'masterVolume',Number(el.value)/100);
    el.onwheel=e=>{e.preventDefault();el.value=Number(el.value)-5*Math.sign(e.deltaY);el.oninput()};
  }
  $('stats').onclick=$('settings-stats').onclick=()=>{openModal('modal-monitor');monitor()};
  $('retry-failed').onclick=()=>showToast('已重试 '+retryFailedTiles()+' 个异常窗口');
  $('toggle-chat').onclick=$('chat-close').onclick=toggleChat;
  $('chat-filter').onchange=renderChat;
  let chatTimer=null;
  window.addEventListener('lw:chat',e=>{
    if(!state.runtime.chatOpen)return;
    messages.push({...e.detail,seq:++chatSequence});if(messages.length>180)messages.shift();
    if(!chatTimer)chatTimer=setTimeout(()=>{chatTimer=null;renderChat()},180);
  });
  window.addEventListener('lw:audio',()=>{refreshAudio();if($('chat-filter').value==='listen')renderChat()});
  window.addEventListener('lw:rooms',()=>{railDirty=true;renderRail()});
  window.addEventListener('lw:layout',()=>{refreshPanel();chatOptions();monitor()});
  window.addEventListener('lw:prefs',refreshPanel);
  window.addEventListener('resize',refreshPanel);
  refreshPanel();monitor();setInterval(monitor,1500);
}
