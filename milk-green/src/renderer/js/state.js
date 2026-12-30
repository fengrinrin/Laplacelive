export const state = {
  paths:{partition:'persist:livewall',webviewPreloadUrl:'',userAgent:''},
  groups:[],rooms:[],scenes:[],
  workspace:{tiles:[], audioMode:'solo',previousAudioMode:'solo',activeAudioTileId:null, audioLocked:false,
    masterVolume:1,secondaryVolume:0.22,mainTileId:null,layoutKind:'free',gap:4,
    snapEnabled:true,sidebarOpen:true,immersiveHeaders:false},
  settings:{proxyMode:'system',customProxy:'',pollIntervalSec:90,floristTheme:'day',floristDay:'day',
    defaultBiliMode:'danmaku',defaultYtMode:'danmaku',youtubeBrowser:'auto',ytDanmakuOpacity:0.9,ytDanmakuFontSize:18,
    ytDanmakuSpeed:1,ytDanmakuArea:0.6,ytDanmakuDensity:1,blockedWords:'',
    performanceMode:'balanced',loadConcurrency:3,autoRetry:true,rail:false,statusBar:true,alwaysOnTop:false,shortcuts:{}},
  runtime:{liveStatuses:{},filterMode:'all',groupFilter:'all',searchQuery:'',focusZoomTileId:null,
    previousAudioMode:'solo',zCounter:20,isRefreshingStatuses:false,chatOpen:false}
};
export function genId(prefix='id'){
  return prefix+'_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8);
}
let timer=null, pending=null;
export function snapshotWorkspace(){
  const ws=state.workspace;
  return {...ws,tiles:ws.tiles.map(t=>{
    const out={};
    for(const key of ['id','roomId','platform','roomKey','url','title','pinnedTop','mode','manualMuted','locked','customAlias','demo','waitForLive','z','volume','x','y','w','h']){
      if (t[key]!==undefined) out[key]=typeof t[key]==='number'?Number(t[key].toFixed(6)):t[key];
    }
    return out;
  })};
}
export function scheduleWorkspaceSave(){
  clearTimeout(timer);
  timer=setTimeout(()=>flushWorkspace().catch(()=>showToast('画布保存失败，请检查磁盘空间','error')),220);
}
export async function flushWorkspace(){
  if(timer!==null){
    clearTimeout(timer);timer=null;
    const job=window.liveWall.replaceSection('workspace',snapshotWorkspace());
    pending=job;
    try {await job} finally {if(pending===job)pending=null}
  }else if(pending) await pending;
}
export const saveRooms=()=>window.liveWall.replaceSection('rooms',state.rooms,'ack');
export const saveGroups=()=>window.liveWall.replaceSection('groups',state.groups,'ack');
export const saveScenes=()=>window.liveWall.replaceSection('scenes',state.scenes,'ack');
export async function saveSettings(patch){
  const updated=await window.liveWall.updateStore({settings:patch},'settings');
  Object.assign(state.settings,updated?.settings||patch);
  return updated;
}
export function showToast(message,type='info',duration=2600,action){
  const container=document.getElementById('toast-container');
  if(!container)return;
  const el=document.createElement('div');
  el.className='toast '+type;
  el.textContent=message;
  if(action){
    const button=document.createElement('button');
    button.textContent=action.label;
    button.onclick=()=>{el.remove();action.run()};
    el.append(button);
  }
  while(container.children?.length>=4)container.firstChild.remove();
  container.appendChild(el);
  setTimeout(()=>el.remove(),duration);
}
export async function confirmAction(title,message,okLabel='确认'){
  const dialog=document.getElementById('confirm-dialog');
  dialog.querySelector('h3').textContent=title;
  dialog.querySelector('p').textContent=message;
  dialog.querySelector('[value="ok"]').textContent=okLabel;
  dialog.returnValue='cancel';
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='ok'),{once:true});
    dialog.showModal();
  });
}
export function getRoomDisplayName(room){
  if(!room)return '未知直播间';
  const st=state.runtime.liveStatuses[room.id];
  return room.alias?.trim()||st?.streamer||room.cachedStreamer||st?.title||room.cachedTitle||room.displayId||room.roomKey||'直播间';
}
