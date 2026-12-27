import {state,scheduleWorkspaceSave} from './state.js';

let controllers;
const last = new WeakMap();
const ws = () => state.workspace;
const clamp = x => Math.max(0,Math.min(1,Number(x)||0));
const find = id => ws().tiles.find(t=>t.id===id);
const modes=['solo','all','mix'];
export function bindAudioControllers(map){controllers=map}
export function effectiveVolume(t){
  const w=ws();
  const factor=w.audioMode==='mix' && t.id!==w.activeAudioTileId ? w.secondaryVolume??0.22 : 1;
  return clamp(t.volume??1)*clamp(w.masterVolume??1)*clamp(factor);
}
export function isTileAudible(t){
  const w=ws();
  return w.audioMode!=='muted' && !t.manualMuted && (w.audioMode!=='solo'||t.id===w.activeAudioTileId) && effectiveVolume(t)>0;
}
export function syncAllAudio(){
  const w=ws();
  if(!find(w.activeAudioTileId)){
    w.activeAudioTileId=w.tiles.find(t=>!t.manualMuted)?.id||w.tiles[0]?.id||null;
    w.audioLocked=false;
  }
  for(const tile of w.tiles){
    const ctrl=controllers?.get(tile.id);
    if(!ctrl)continue;
    const volume=effectiveVolume(tile), audible=isTileAudible(tile);
    const key=[volume,audible,tile.volume,tile.manualMuted].join('|');
    if(last.get(ctrl)!==key){
      ctrl.applyAudioState(audible,volume);
      last.set(ctrl,key);
    }
  }
  updateAudioModeButtons();
  scheduleWorkspaceSave();
}
export function setAudioMode(mode){
  if(![...modes,'muted'].includes(mode))return;
  const w=ws();
  if(mode==='muted' && modes.includes(w.audioMode))w.previousAudioMode=w.audioMode;
  if(mode!=='muted')w.previousAudioMode=mode;
  state.runtime.previousAudioMode=w.previousAudioMode||'solo';
  w.audioMode=mode;
  syncAllAudio();
}
export function toggleMasterMute(){
  setAudioMode(ws().audioMode==='muted'?(modes.includes(ws().previousAudioMode)?ws().previousAudioMode:'solo'):'muted');
}
export function cycleSoloAllMode(){setAudioMode(ws().audioMode==='solo'?'all':'solo')}
export function selectAudio(id,{solo=false}={}){
  const t=find(id);if(!t)return;
  ws().activeAudioTileId=id;
  t.manualMuted=false;
  if(!t.volume)t.volume=0.5;
  if(solo)setAudioMode('solo');else syncAllAudio();
}
export function onTileInteract(id,{bringFront=true}={}){
  const w=ws(),t=find(id);
  if(!t)return;
  if(bringFront)controllers?.get(id)?.bringToFront?.();
  if(!w.audioLocked && ['solo','mix'].includes(w.audioMode) && w.activeAudioTileId!==id){
    w.activeAudioTileId=id;
    if(w.audioMode==='solo') t.manualMuted=false;
    syncAllAudio();
  }else if(bringFront)scheduleWorkspaceSave();
}
export function toggleAudioLock(){
  if(!ws().tiles.length)return false;
  ws().audioLocked=!ws().audioLocked;
  syncAllAudio();
  return ws().audioLocked;
}
export function toggleTileMute(id){
  const w=ws(),t=find(id);if(!t)return;
  if(w.audioMode==='muted'){selectAudio(id,{solo:true});return}
  if(w.audioMode==='solo'&&w.activeAudioTileId!==id){selectAudio(id);return}
  t.manualMuted=t.volume>0&&!t.manualMuted;
  if(!t.manualMuted && !t.volume)t.volume=0.5;
  syncAllAudio();
}
export function setTileVolume(id,v){
  const t=find(id);if(!t)return;
  t.volume=clamp(v);
  if(t.volume>0)t.manualMuted=false;
  syncAllAudio();
}
export function setLevel(prop,v){
  if(!['masterVolume','secondaryVolume'].includes(prop))return;
  ws()[prop]=clamp(v);syncAllAudio();
}
export function updateAudioModeButtons(){
  const w=ws();
  for(const b of document.getElementById('audio-mode-group')?.querySelectorAll('[data-audio-mode]')||[]){
    b.classList.toggle('active',b.dataset.audioMode===w.audioMode);
    b.setAttribute('aria-pressed',String(b.dataset.audioMode===w.audioMode));
  }
  if(window.dispatchEvent)window.dispatchEvent(new CustomEvent('lw:audio'));
}
