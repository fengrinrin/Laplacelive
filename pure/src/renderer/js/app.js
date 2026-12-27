import {state,genId,saveRooms,saveGroups,showToast,flushWorkspace,scheduleWorkspaceSave} from './state.js';
import {initSidebar,renderGroupPills,renderRoomList,renderSceneList,refreshSingleRoomStatus,refreshAllStatuses,restartStatusPolling} from './sidebar.js';
import {initLayoutEngine,applyLayout,setMainTile,undoLayout,exitFocusZoom} from './layoutEngine.js';
import {initTileManager,restoreTilesFromList,refreshAllTileRects,openRoomOnCanvas,openRoomsBatch,refreshRoomSource,retryFailedTiles} from './tileManager.js';
import {toggleMasterMute,cycleSoloAllMode,selectAudio,updateAudioModeButtons} from './audioEngine.js';
import {bindStudio,lock,toggleSidebar} from './studio.js';
import {keys,combo,openModal,closeModals,bindPreferences} from './preferences.js';
import {hydrate} from './icons.js';
import {initFollowing} from './following.js';
import {titles} from '../demo/landscape.js';
import {initTheme} from './theme.js';
const $=id=>document.getElementById(id);
const api=window.liveWall;
const same=(r,p)=>r.platform===p.platform && r.roomKey===p.roomKey;
function fillGroups(id,selected){
  $(id).replaceChildren(...state.groups.map(g=>new Option(g.name,g.id)));
  $(id).value=selected||'default';
}
function openRoomModal(room){
  $('modal-room-title').textContent=room?'编辑直播间':'添加直播间';
  $('rf-id').value=room?.id||'';
  $('rf-input').value=room?.url||'';
  $('rf-alias').value=room?.alias||'';
  $('rf-mode').value=room?.defaultMode||'auto';
  $('rf-notify').checked=!!room?.notify;
  $('rf-wait').checked=!!room?.waitForLive;
  $('rf-open-now-wrap').classList.toggle('hidden',!!room);
  $('rf-open-now').checked=true;
  fillGroups('rf-group',room?.groupId||(state.runtime.groupFilter==='all'?'default':state.runtime.groupFilter));
  openModal('modal-room');
  $('rf-input').focus();
}
function createRoom(parsed,groupId='default'){
  return {...parsed,id:genId('room'),groupId,alias:'',defaultMode:parsed.platform==='youtube'?state.settings.defaultYtMode:state.settings.defaultBiliMode,
    cachedStreamer:'',cachedAvatar:'',cachedTitle:''};
}
async function parse(text){
  try{return await api.parseRoomInput(text.trim())}catch{return null}
}
function invalid(){showToast('无法识别房间，请检查 B 站房间号、直播链接或 YouTube 频道','error',3600)}
function submit(id,action){
  const form=$(id);
  form.onsubmit=async e=>{
    e.preventDefault();
    if(form.dataset.busy)return;
    const btn=form.querySelector('button[type="submit"]');btn.disabled=true;form.dataset.busy='1';
    try{await action()}catch{showToast('本次操作未完成，请检查输入和本地存储权限','error')}
    finally{btn.disabled=false;delete form.dataset.busy}
  };
}
function bindForms(){
  $('rf-mode').prepend(new Option('使用当前平台默认','auto'));
  $('rf-alias').maxLength=120;
  $('start-add').onclick=()=>openRoomModal(null);
  $('try-demo').onclick=()=>{
    openRoomsBatch(titles.slice(0,4).map((title,i)=>({
      platform:'demo',id:'sample-'+(i+1),demo:true,title,roomKey:String(i+1),url:'demo:'+(i+1),defaultMode:'danmaku'
    })));
    showToast('本地静音样片 · 可拖动标题栏交换位置，双击放大', 'info',3200);
  };
  submit('quick-open-form',async()=>{
    const input=$('quick-open-input');
    const raw=input.value;
    const p=await parse(raw);
    if(raw!==input.value)return;
    if(!p)return invalid();
    let room=state.rooms.find(r=>same(r,p));
    if(!room){
      room=createRoom(p);
      state.rooms.unshift(room);
      try{await saveRooms()}catch(err){state.rooms=state.rooms.filter(r=>r!==room);throw err}
      renderRoomList();refreshSingleRoomStatus(room);
    }
    openRoomOnCanvas(room);
    input.value='';input.blur();
  });
  submit('room-form',async()=>{
    const id=$('rf-id').value,raw=$('rf-input').value;
    const p=await parse(raw);
    if(!p)return invalid();
    if($('modal-room').classList.contains('hidden')||raw!==$('rf-input').value)return;
    const old=state.rooms.find(r=>r.id===id),duplicate=state.rooms.find(r=>same(r,p)&&r!==old);
    if(duplicate){
      if(!old&&$('rf-open-now').checked)openRoomOnCanvas(duplicate);
      showToast('房间已在收藏中，请在房间库中编辑');
      if(!old)closeModals();return;
    }
    const replacement=old&&!same(old,p);
    const next={...(old&&!replacement?old:createRoom(p)),...p,id:old?.id||genId('room'),
      alias:$('rf-alias').value.trim(),groupId:$('rf-group').value,waitForLive:$('rf-wait').checked,
      notify:$('rf-notify').checked,pinned:!!old?.pinned};
    if($('rf-mode').value!=='auto')next.defaultMode=$('rf-mode').value;
    else next.defaultMode=p.platform==='youtube'?state.settings.defaultYtMode:state.settings.defaultBiliMode;
    const prev=state.rooms;
    state.rooms=old?prev.map(r=>r===old?next:r):[next,...prev];
    try{await saveRooms()}catch(err){state.rooms=prev;throw err}
    if(replacement)delete state.runtime.liveStatuses[next.id];
    const shouldOpen=!old&&$('rf-open-now').checked;
    closeModals();renderRoomList();
    if(old)refreshRoomSource(next);
    const check=refreshSingleRoomStatus(next);
    if(shouldOpen){
      if(next.waitForLive)await check;
      if(state.rooms.includes(next))openRoomOnCanvas(next);
    }
    showToast(old?'房间已更新':'已添加到房间库','success');
  });
  $('batch-add').onclick=()=>{fillGroups('batch-group','default');openModal('modal-batch');$('batch-text').focus()};
  submit('batch-form',async()=>{
    const lines=[...new Set($('batch-text').value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean))];
    if(!lines.length||lines.length>50)return showToast('请输入 1 到 50 个房间','error');
    const added=[],skipped=[];
    for(let i=0;i<lines.length;i+=4){
      const results=await Promise.all(lines.slice(i,i+4).map(parse));
      if($('modal-batch').classList.contains('hidden'))return;
      results.forEach((p,j)=>{
        if(!p)skipped.push(lines[i+j]);
        else if(![...state.rooms,...added].some(r=>same(r,p)))added.push(createRoom(p,$('batch-group').value));
      });
    }
    state.rooms=[...added,...state.rooms];
    try{await saveRooms()}catch(err){state.rooms=state.rooms.filter(r=>!added.includes(r));throw err}
    renderRoomList();
    if(added.length&&$('batch-now').checked)openRoomsBatch(added);
    if(added.length)refreshAllStatuses(false);
    $('batch-text').value=skipped.join('\n');
    if(!skipped.length)closeModals();
    showToast('新增 '+added.length+' 个房间，跳过重复 '+(lines.length-added.length-skipped.length)+' 个'+(skipped.length?'，未识别的条目已留在输入框中':''),'info',4000);
  });
  submit('group-form',async()=>{
    const name=$('gf-name').value.trim();
    if(!name)return;
    if(state.groups.some(g=>g.name===name))return showToast('该分组已存在');
    const group={id:genId('grp'),name};
    state.groups.push(group);
    try{await saveGroups()}catch(err){state.groups=state.groups.filter(g=>g!==group);throw err}
    renderGroupPills();closeModals();$('gf-name').value='';
  });
}
function runShortcut(binding){
  if(binding==='ESCAPE'){
    const menu=document.querySelector('.tile-actions:popover-open');
    if(menu)menu.hidePopover();else if(!closeModals()&&!exitFocusZoom()&&state.runtime.fullscreen)api.windowControl('toggle-fullscreen');
    return true;
  }
  if(document.querySelector('dialog[open],.modal-backdrop:not(.hidden)'))return false;
  const w=state.workspace;
  const idx=binding.match(/^(Alt|Ctrl)\+([1-9])$/);
  if(idx){
    const tile=w.tiles[Number(idx[2])-1];
    if(tile)idx[1]==='Alt'?setMainTile(tile.id):selectAudio(tile.id);
    return true;
  }
  const action=Object.keys(keys).find(k=>(state.settings.shortcuts?.[k]||keys[k][1])===binding);
  const main=w.tiles.find(t=>t.id===w.mainTileId)||w.tiles[0];
  const el=main&&[...document.querySelectorAll('.stream-tile')].find(n=>n.dataset.tileId===main.id);
  const actions={
    'toggle-fullscreen':()=>$('btn-fullscreen').click(),'toggle-master-mute':()=>{toggleMasterMute();showToast(w.audioMode==='muted'?'已全局静音':'已恢复原有音量')},
    'toggle-sidebar':toggleSidebar,'cycle-audio-mode':cycleSoloAllMode,lock,grid:()=>applyLayout('smart'),
    undo:()=>{if(!undoLayout())showToast('暂无可撤销的布局')},retry:()=>showToast('重试 '+retryFailedTiles()+' 个异常窗口'),
    search:()=>{if($('app').classList.contains('fullscreen-mode'))$('app').classList.add('peek-topbar');$('quick-open-input').focus();$('quick-open-input').select()},
    save:()=>{toggleSidebar(true);document.querySelector('[data-tab="scenes"]').click();$('scene-name-input').focus()},
    reload:()=>el?.querySelector('.btn-tile-reload')?.click(),
    dm:()=>el?.querySelector('[data-mode="'+(main.mode==='danmaku'?'pure':'danmaku')+'"]')?.click()
  };
  if(!actions[action])return false;
  actions[action]();return true;
}
function bindWindow(){
  const root=$('app');
  api.onHotkey(runShortcut);
  window.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.repeat||e.isComposing||document.querySelector('dialog[open]'))return;
    if(e.key!=='Escape' && e.key!=='F11' && e.target.closest('input:not([type="range"]),select,textarea,[contenteditable]'))return;
    if(runShortcut(combo(e)))e.preventDefault();
  });
  for(const [id,cmd] of Object.entries({'win-min':'minimize','win-max':'maximize','win-close':'close','btn-fullscreen':'toggle-fullscreen'})){
    $(id).onclick=()=>api.windowControl(cmd);
  }
  let peek;
  api.onWindowState(({fullscreen})=>{
    if(state.runtime.fullscreen!==fullscreen)root.classList.remove('reveal-chat','reveal-rooms');
    state.runtime.fullscreen=fullscreen;
    root.classList.toggle('fullscreen-mode',fullscreen);root.classList.remove('peek-topbar');
    $('btn-fullscreen').classList.toggle('active',fullscreen);
    if(fullscreen && state.runtime.chatOpen){
      root.classList.add('reveal-chat');$('chat-close').click();
    }
    window.dispatchEvent(new CustomEvent('lw:prefs'));
  });
  $('fullscreen-peek-zone').onmouseenter=()=>{clearTimeout(peek);root.classList.add('peek-topbar')};
  $('topbar').onmouseenter=()=>clearTimeout(peek);
  $('topbar').onmouseleave=()=>{peek=setTimeout(()=>{if(document.activeElement!==$('quick-open-input'))root.classList.remove('peek-topbar')},350)};
  $('quick-open-input').onblur=()=>root.classList.remove('peek-topbar');
  api.onNotice(msg=>showToast(msg,'error'));
  api.onFlush(async()=>{scheduleWorkspaceSave();await flushWorkspace()});
}
async function bootstrap(){
  hydrate();
  const [paths,data]=await Promise.all([api.getPaths(),api.getStore()]);
  state.paths=paths;state.rooms=data.rooms;state.scenes=data.scenes;state.groups=data.groups;
  Object.assign(state.workspace,data.workspace);Object.assign(state.settings,data.settings);
  initLayoutEngine({canvas:$('canvas'),guides:$('snap-guides'),shield:$('drag-shield'),onUpdate:refreshAllTileRects});
  initTileManager({tilesLayer:$('tiles-layer'),emptyState:$('canvas-empty'),onTilesChanged:renderRoomList});
  initSidebar({onOpenEditModal:openRoomModal,onOpenGroupModal:()=>{openModal('modal-group');$('gf-name').focus()}});
  bindPreferences();bindForms();bindWindow();bindStudio();updateAudioModeButtons();
  initFollowing(createRoom);
  initTheme();
  $('welcome-follows').onclick=()=>{toggleSidebar(true);$('follow-tab').click()};
  renderGroupPills();renderSceneList();
  if(data.workspace.tiles.length)restoreTilesFromList(data.workspace.tiles,data.workspace);else renderRoomList();
  refreshAllStatuses(false);restartStatusPolling();
  if(paths.notice)showToast(paths.notice,'error',9000);
  $('app').dataset.ready='true';
}
window.addEventListener('unhandledrejection',()=>showToast('操作未完成，请检查网络或本地存储权限','error'));
bootstrap().catch(err=>{console.error(err);showToast('启动未完成，请重启应用并检查数据文件','error',60000)});
