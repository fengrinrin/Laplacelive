import {state,saveSettings,showToast} from './state.js';
import {icon} from './icons.js';
import {openRoomOnCanvas} from './tileManager.js';
import {toggleSidebar} from './studio.js';
import {openModal,closeModals} from './preferences.js';

const $=id=>document.getElementById(id);
const clerkRoom=Object.freeze({
  platform:'bilibili',roomKey:'25034104',displayId:'25034104',
  url:'https://live.bilibili.com/25034104',cachedStreamer:'明前奶绿'
});
const isClerk=r=>r.platform===clerkRoom.platform&&r.roomKey===clerkRoom.roomKey;

export function initFlowerShop(){
  const theme=$('theme-toggle');
  const shifts=[...document.querySelectorAll('[data-shift]')];
  let current, dayLook=state.settings.floristDay==='sun'?'sun':'day';
  let saving=Promise.resolve(), inFeed=false;
  function apply(next){
    const night=next==='night';
    if(!night)dayLook=next==='sun'?'sun':'day';
    current=night?'night':dayLook;
    document.documentElement.dataset.bloom=night?'night':'day';
    document.documentElement.dataset.dayLook=dayLook;
    theme.innerHTML=icon(night?'sun':'moon',18);
    theme.title=night?'日间花店 · 明前奶绿':'夜间花店 · 明前奶黑';
    theme.setAttribute('aria-label','切换到'+theme.title);
    for(const button of shifts)button.setAttribute('aria-pressed',String(button.dataset.shift===current));
    $('welcome-line').textContent=night?'奶糖花，今夜也有好梦。':current==='sun'?'奶糖花，来晒晒太阳吧。':'奶糖花，欢迎光临。';
    $('postcard-title').textContent=night?'明前奶黑':'明前奶绿';
    $('costume').textContent=night?'夜的亡灵　·　2023.12.25':'围巾常服　·　2025.06.01';
    $('postcard-note').textContent=night
      ?'花店打烊以后，夜班店员负责收好今天的噩梦。'
      :current==='sun'?'今天的阳光正好。围巾借给你，怀里的位置要留给坚果。'
      :'外面的雨还没停。靠窗的位置留给你，咖啡也刚刚好。';
  }
  function change(next){
    if(next===current)return;
    apply(next);
    const settings={floristTheme:current==='night'?'night':'day',floristDay:dayLook};
    saving=saving.then(()=>saveSettings(settings)).catch(()=>{
      showToast('本次已切换，主题偏好未能保存','error');
    });
  }
  theme.onclick=()=>change(current==='night'?dayLook:'night');
  shifts.forEach(button=>button.onclick=()=>change(button.dataset.shift));
  apply(state.settings.floristTheme==='night'?'night':dayLook);
  $('brand').onclick=()=>{
    openModal('modal-florist');
    shifts.find(b=>b.dataset.shift===current)?.focus({preventScroll:true});
  };
  $('welcome-follows').onclick=()=>{
    toggleSidebar(true);
    $('follow-tab').click();
  };
  function visit(){
    closeModals();
    const saved=state.rooms.find(isClerk);
    openRoomOnCanvas(saved || clerkRoom);
  }
  $('florist-visit').onclick=$('postcard-visit').onclick=visit;

  // Read existing status signals only. A theme must never subscribe to a
  // streamer, create a favourite or start extra network polling on its own.
  function update(){
    const tracked=state.rooms.find(isClerk);
    const status=tracked && state.runtime.liveStatuses[tracked.id];
    const live=inFeed || status?.state==='live';
    const mounted=state.workspace.tiles.some(isClerk);
    $('florist-visit').classList.toggle('on-air',live);
    // Other rooms can refresh hundreds of times without changing the shortcut.
    const badge=$('florist-live'),action=$('postcard-visit').lastChild;
    const label=(live?'直播中 · ':'')+(mounted?'定位画面':'进入直播间');
    if(badge.textContent!==label)badge.textContent=label;
    const title=mounted?'定位到明前奶绿的画面':'进入明前奶绿直播间';
    if(action.textContent!==title)action.textContent=title;
  }
  window.addEventListener('lw:rooms',update);
  window.addEventListener('lw:layout',update);
  window.addEventListener('lw:bili-following',e=>{inFeed=e.detail?.includes(clerkRoom.roomKey)===true;update();});
  update();
}
