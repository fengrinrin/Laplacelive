import {state,showToast,confirmAction,flushWorkspace,saveSettings} from './state.js';
import {broadcastDanmakuPrefs,applyAccountToTiles,youtubeBrowser,browserRooms,watchInBrowser} from './tileManager.js';
import {restartStatusPolling} from './sidebar.js';
const $=id=>document.getElementById(id);
export const keys={
 'toggle-fullscreen':['全屏沉浸','F11'],'toggle-master-mute':['全局静音','Ctrl+M'],'toggle-sidebar':['房间库','Ctrl+B'],
 'cycle-audio-mode':['独听 / 全开','Ctrl+Shift+A'],'lock':['锁定主听','Ctrl+L'],grid:['智能布局','Ctrl+G'],undo:['撤销布局','Ctrl+Z'],
 reload:['刷新主画面','Ctrl+R'],retry:['重试异常窗口','Ctrl+Shift+R'],search:['快速打开','Ctrl+K'],save:['保存场景','Ctrl+S'],dm:['主画面弹幕','Ctrl+D']
};
export function combo(e){
  return [e.ctrlKey&&'Ctrl',e.altKey&&'Alt',e.shiftKey&&'Shift',e.key.toUpperCase()].filter(Boolean).join('+');
}
export function openModal(id){
  for(const el of document.querySelectorAll('.modal-backdrop,.fly'))el.classList.add('hidden');
  $(id).classList.remove('hidden');
}
export function closeModals(){
  const visible=document.querySelectorAll('.modal-backdrop:not(.hidden),.fly:not(.hidden)');
  for(const el of visible)el.classList.add('hidden');
  return !!visible.length;
}
const fields={
 'set-proxy-mode':'proxyMode','set-custom-proxy':'customProxy','set-poll-interval':'pollIntervalSec','set-bili-mode':'defaultBiliMode','set-yt-mode':'defaultYtMode',
 'set-dm-size':'ytDanmakuFontSize','set-dm-opacity':'ytDanmakuOpacity','dm-speed':'ytDanmakuSpeed','dm-area':'ytDanmakuArea','dm-density':'ytDanmakuDensity',
 'dm-block':'blockedWords','set-retry':'autoRetry','set-performance':'performanceMode','set-limit':'loadConcurrency','set-rail':'rail','set-status':'statusBar'
};
function syncForm(){
  $('set-custom-proxy-wrap').classList.toggle('hidden',$('set-proxy-mode').value!=='custom');
  $('custom-limit').classList.toggle('hidden',$('set-performance').value!=='custom');
  $('lbl-dm-size').textContent=$('set-dm-size').value;
  $('lbl-dm-opacity').textContent=$('set-dm-opacity').value;
}
function showKeys(overrides){
  const root=$('shortcut-keys');root.replaceChildren();
  for(const [id,[label,def]] of Object.entries(keys)){
    const row=document.createElement('label'),input=document.createElement('input');
    input.dataset.action=id;input.readOnly=true;input.value=overrides[id]||def;
    input.onkeydown=e=>{
      if(['Tab','Escape'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      if(!/^[a-z]$|^F([1-9]|1[0-2])$/i.test(e.key)||(!e.ctrlKey&&!e.altKey&&e.key.length===1))return;
      if(['Alt+F4','Ctrl+W','Ctrl+C','Ctrl+V','Ctrl+A','Ctrl+X','Ctrl+F4'].includes(combo(e)))return;
      input.value=combo(e);
    };
    row.append(label,input);root.append(row);
  }
}
function preferences(){
  const s=state.settings;
  for(const [id,key] of Object.entries(fields)){
    const el=$(id);
    if(el.type==='checkbox')el.checked=!!s[key];
    else {
      const val=String(id==='set-dm-opacity'?Math.round(s[key]*100):s[key]);
      if(el.tagName==='SELECT' && ![...el.options].some(o=>o.value===val))el.add(new Option(val,val));
      el.value=val;
    }
  }
  showKeys(s.shortcuts||{});syncForm();
  openModal('modal-settings');document.querySelector('.pref-tabs button').click();
}
async function save(){
  const patch={shortcuts:{}};
  for(const input of $('shortcut-keys').querySelectorAll('input')){
    if(Object.values(patch.shortcuts).includes(input.value))return showToast('有重复的快捷键，请重新设置','error');
    patch.shortcuts[input.dataset.action]=input.value;
  }
  for(const [id,key] of Object.entries(fields)){
    const el=$(id);
    patch[key]=el.type==='checkbox'?el.checked:typeof state.settings[key]==='number'?Number(el.value):el.value.trim();
  }
  patch.ytDanmakuOpacity/=100;
  if(patch.loadConcurrency<1||patch.loadConcurrency>8||!Number.isInteger(patch.loadConcurrency))return showToast('同时加载窗口数应为 1 至 8 的整数','error');
  if(patch.proxyMode==='custom'&&!patch.customProxy)return showToast('请填写代理地址','error');
  await saveSettings(patch);
  broadcastDanmakuPrefs();restartStatusPolling();
  closeModals();window.dispatchEvent(new CustomEvent('lw:prefs'));
  showToast('偏好设置已保存','success');
}
let bili;
function displayAccount(status){
  if(status.platform!=='bilibili')return;
  bili=status;
  const {state:result,open,busy,completed}=status;
  const el=$('auth-status-bili'),button=$('btn-login-bili');
  const signed=result==='signed-in' && !busy;
  el.textContent=busy?'正在向平台确认…':signed?'已登录 · 平台已确认':open?'请在登录窗口完成验证':
    result==='signed-out'?'未登录':'暂时无法确认，请检查网络后重试';
  el.classList.toggle('logged-in',signed);
  el.classList.toggle('uncertain',!open&&!busy&&result==='unknown');
  button.textContent=open?'返回登录窗':busy?'检测中…':signed?'刷新直播间':'去登录';
  button.disabled=!open && busy;
  button.title=signed?'只重新加载此平台可刷新的直播间':'';
  button.classList.toggle('verified',signed);
  $('btn-check-auth').disabled=busy;
  $('btn-open-auth').classList.toggle('account-active',signed);
  $('btn-open-auth').title=signed?'哔哩哔哩已登录 · YouTube 由浏览器管理':'管理 B 站和 YouTube 登录';
  if(completed){
    const count=applyAccountToTiles('bilibili');
    showToast('哔哩哔哩已登录'+(count?'，正在刷新 '+count+' 个直播间':''),'success',5000,
      {label:'看关注',run:()=>$('account-follow').click()});
  }
}
const browserHint='浏览器登录只在浏览器内生效。另开或关闭网页都不会中断画布播放，两边的音量独立控制。';
function feedback(message=browserHint,error=false){
  $('yt-feedback').textContent=message;
  $('yt-feedback').classList.toggle('error',error);
}
let pendingBrowser=false;
function syncBrowser(){
  const choice=youtubeBrowser(), n=browserRooms().length;
  const canGrid=choice?.grid, count=Math.min(n,9);
  $('yt-browser').value=choice?.id||'';
  for(const id of ['btn-login-yt','yt-browser'])$(id).disabled=pendingBrowser||!choice;
  $('yt-split').disabled=pendingBrowser||!canGrid||!n;
  $('yt-split').textContent=n?'另开 '+count+' 路':'另开分屏';
  $('yt-split-note').textContent=!canGrid?'选择 Edge 或 Chrome 即可使用。':
    n?(n>9?'另开前 9 路，保留画布播放。':'在浏览器中另开相同直播，保留画布播放。'):'先在画布上打开 YouTube 房间。';
}
async function browserTask(task){
  if(pendingBrowser)return;
  pendingBrowser=true;
  syncBrowser();
  try{await task()}catch{feedback('操作未完成，请检查浏览器或本机设置。',true)}
  finally{pendingBrowser=false;syncBrowser()}
}
function bindBrowser(){
  $('yt-browser').replaceChildren(...state.paths.browsers.map(b=>new Option(b.label,b.id)));
  $('yt-browser').onchange=e=>{
    const choice=e.target.value;
    browserTask(async()=>{await saveSettings({youtubeBrowser:choice});feedback()});
  };
  $('btn-login-yt').onclick=()=>browserTask(async()=>{
    const browser=youtubeBrowser();
    const result=await window.liveWall.openYouTube(browser.id,'login');
    feedback(result?.login?'已请求在 '+browser.label+' 中登录。画布继续播放，浏览器登录只在浏览器内生效。':'浏览器未能打开，画布播放不受影响。',!result?.login);
  });
  $('yt-split').onclick=()=>browserTask(async()=>{
    const rooms=browserRooms().slice(0,9);
    if(!rooms.length)return;
    feedback('正在另开并排列浏览器窗口，画布继续播放。');
    const result=await watchInBrowser(rooms,true);
    if(result.error)return feedback('未能打开分屏，请检查所选浏览器。',true);
    const n=result.placed.length;
    feedback(n===rooms.length?'已排好 '+n+' 个窗口。画布继续播放，如有重音可将浏览器标签页静音。':'请求另开 '+result.opened.length+' 个窗口，已排好 '+n+' 个。画布继续播放。',n!==rooms.length);
  });
}
async function refreshAuth(){
  try{await window.liveWall.refreshAuth()}
  catch{showToast('登录检测失败，请重新检测','error')}
}
function auth(){
  syncBrowser();feedback();
  openModal('modal-auth');
  refreshAuth();
}
export function bindPreferences(){
  for(const btn of document.querySelectorAll('[data-close-modal]'))btn.onclick=()=>$(btn.dataset.closeModal).classList.add('hidden');
  for(const backdrop of document.querySelectorAll('.modal-backdrop'))backdrop.onclick=e=>{if(e.target===backdrop)backdrop.classList.add('hidden')};
  for(const [index,btn] of [...document.querySelectorAll('.pref-tabs button')].entries())btn.onclick=()=>{
    for(const b of btn.parentNode.children)b.classList.toggle('active',btn===b);
    for(const el of document.querySelectorAll('.settings-section'))el.classList.toggle('hidden',Number(el.dataset.tabIndex||0)!==index);
  };
  $('btn-open-settings').onclick=preferences;
  $('btn-open-auth').onclick=$('settings-auth').onclick=auth;
  $('btn-check-auth').onclick=refreshAuth;
  bindBrowser();
  $('btn-login-bili').onclick=()=>{
    if(bili?.state==='signed-in'&&!bili.open){
      const n=applyAccountToTiles('bilibili');
      showToast(n?'正在刷新 '+n+' 个直播间':'当前没有可自动刷新的直播间');
      return;
    }
    window.liveWall.openLogin('bilibili').catch(()=>showToast('登录窗口未能打开，请重试','error'));
  };
  window.liveWall.onAuthStatus(displayAccount);
  window.liveWall.onAuthRequested(platform=>showToast(platform==='youtube'?'Google 登录请在浏览器中完成':'请从「平台账号」登录哔哩哔哩','info',4800,{label:'打开账号',run:auth}));
  $('modal-settings').oninput=syncForm;
  $('reset-keys').onclick=()=>showKeys({});
  $('btn-save-settings').onclick=()=>save().catch(()=>showToast('设置未保存，请检查代理格式、端口及存储权限','error'));
  $('btn-export-backup').onclick=async()=>{
    await flushWorkspace();
    const result=await window.liveWall.exportBackup();
    if(!result.canceled)showToast('已导出房间、场景、画布与设置','success');
  };
  $('btn-import-backup').onclick=async()=>{
    try {
      await flushWorkspace();
      const {canceled,summary}=await window.liveWall.importBackup();
      if(canceled)return;
      const ok=await confirmAction('导入并替换当前配置','导入后将有 '+summary.rooms+' 个房间、'+summary.scenes+' 个场景、'+summary.tiles+' 个画布窗口。设置（包括网络代理）也会被替换，旧版备份未包含画布时保留当前画布。应用会保留导入前快照并重新加载。','确认替换');
      if(!ok){await window.liveWall.commitImport(false);return}
      await flushWorkspace();
      const res=await window.liveWall.commitImport(true);
      if(!res.canceled)location.reload();
    }catch{showToast('导入失败，请检查文件内容和版本，或恢复有效备份','error')}
  };
}
