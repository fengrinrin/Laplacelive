import {state, saveRooms, scheduleWorkspaceSave, showToast} from './state.js';
import {openRoomOnCanvas, youtubeBrowser, handleRoomStatus} from './tileManager.js';
import {renderRoomList, createCardList} from './sidebar.js';
import {toggleSidebar} from './studio.js';
import {closeModals} from './preferences.js';
import {icon} from './icons.js';

const $ = id => document.getElementById(id);
const api = window.liveWall;
const key = row => row.platform + '/' + row.roomKey;
const same = (a,b) => a.platform === b.platform && a.roomKey === b.roomKey;
const favorite = r => state.rooms.find(item => same(item,r));
const tile = r => state.workspace.tiles.find(item => same(item,r));
const clock = new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
const stamp = at => clock.format(at);
const label = (cls,text) => {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
};

// Only the fetched list lives here. Watching persists one canvas tile, and
// starring is the sole operation that adds a room to the user's library.
export function initFollowing(createRoom) {
  const bili = {rows:[],state:'checking',at:0,busy:false};
  const yt = {rows:[],at:0,busy:false,notice:''};
  let source = 'bilibili', generation = 0, signed = false, checkingExpiry = false, poll;
  const tabs = [...document.querySelectorAll('#follow-sources button')];
  const list = $('follow-list');
  const search = $('follow-search');
  const showCards = createCardList(list, key);
  const liveStatus = row => ({
    state:'live',isLive:true,platform:row.platform,roomKey:row.roomKey,streamer:row.name,
    title:row.title,avatar:row.avatar,online:row.viewers,checkedAt:row.at,lastSuccessAt:row.at
  });
  function asRoom(row) {
    return {platform:row.platform,roomKey:row.roomKey,url:row.url,displayId:row.roomKey.replace(/^video:/,''),
      cachedStreamer:row.name,cachedTitle:row.title,cachedAvatar:row.avatar || ''};
  }
  function rememberLive(room,row) {
    if (!room || !row) return;
    state.runtime.liveStatuses[room.id] = liveStatus(row);
    handleRoomStatus(room,state.runtime.liveStatuses[room.id]);
  }
  async function star(row) {
    if (favorite(row)) return;
    const parsed=asRoom(row);
    const room = {...createRoom(parsed),...parsed};
    state.rooms.unshift(room);
    render();
    try {
      await saveRooms();
    } catch {
      state.rooms = state.rooms.filter(item=>item!==room);
      render();
      return showToast('收藏未保存，请检查本地存储','error');
    }
    if (!state.rooms.includes(room)) return;
    rememberLive(room,row);
    const open = tile(row);
    if (open) { open.roomId=room.id; scheduleWorkspaceSave(); }
    renderRoomList();
    showToast('已添加到房间库','success');
  }
  function card(row, saved, opened) {
    const item = document.createElement('div');
    item.className = 'room-card is-live follow-card' + (opened?' is-open':'');
    const watch = document.createElement('button');
    watch.className = 'follow-watch';
    watch.title = [row.name,row.title,opened?'定位到画布':'在画布观看'].filter(Boolean).join('\n');
    const avatar = label('room-avatar',Array.from(row.name)[0] || '▶');
    if (row.avatar) {
      const img = document.createElement('img');
      img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';
      img.onerror=()=>{avatar.textContent=Array.from(row.name)[0] || '▶';};
      img.src=row.avatar;
      avatar.replaceChildren(img);
    }
    const meta = label('room-meta',''), badges = label('room-badges-line','');
    badges.append(label('badge-live','直播中'));
    if (row.viewers) badges.append(label('library-viewers',row.viewers>=10000?(row.viewers/10000).toFixed(1)+'万':row.viewers));
    if (opened) badges.append(label('badge-open','已打开'));
    meta.append(label('room-name',row.name),label('room-sub',row.title || row.name),badges);
    watch.append(avatar,meta);
    watch.onclick = () => {
      const room = favorite(row);
      rememberLive(room,row);
      openRoomOnCanvas(room || asRoom(row));
    };
    const save = document.createElement('button');
    save.className='follow-star';
    save.disabled=!!saved;
    save.title=saved?'已在房间库':'添加到房间库';
    save.setAttribute('aria-label',save.title+' · '+row.name);
    save.innerHTML=icon('star',16);
    save.onclick=()=>star(row);
    item.append(watch,save);
    return item;
  }
  let shown = [];
  function renderCards(rows, empty) {
    shown = rows;
    if (!rows.length) return showCards(rows, null, label('follow-empty', empty));
    const saved = new Set(state.rooms.map(key));
    const opened = new Set(state.workspace.tiles.map(key));
    showCards(rows, (row, cached) => {
      const favorite = saved.has(key(row)), watching = opened.has(key(row));
      if (cached?.row === row && cached.favorite === favorite && cached.watching === watching) return cached;
      return {row, favorite, watching, el:card(row, favorite, watching)};
    });
  }
  let lastLayout;
  function render() {
    lastLayout = JSON.stringify(state.workspace.tiles.map(key));
    const isBili=source==='bilibili', feed=isBili?bili:yt;
    const total=bili.rows.length+yt.rows.length;
    $('follow-count').textContent=total>99?'99+':String(total);
    $('follow-count').hidden=!total;
    $('follow-tab').title='关注直播 · B 站 '+bili.rows.length+' · YouTube '+yt.rows.length;
    for (const button of tabs) {
      const active=button.dataset.source===source;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    }
    $('follow-bili-tools').classList.toggle('hidden',!isBili);
    $('follow-yt-tools').classList.toggle('hidden',isBili);
    $('follow-refresh').hidden=!isBili;
    $('follow-refresh').disabled=bili.busy;
    $('follow-refresh').classList.toggle('spinning',bili.busy);
    $('follow-account').lastChild.textContent=signed?'平台账号':'登录 B 站';
    $('follow-sync').lastChild.textContent=yt.busy?'取消同步':yt.at?'重新同步订阅':'同步 YouTube 订阅';
    const query=search.value.trim().toLowerCase();
    const rows=query?feed.rows.filter(r=>(r.name+' '+r.title).toLowerCase().includes(query)):feed.rows;
    const summary=rows.length+' 位在播'+(feed.at?' · '+stamp(feed.at)+(isBili?' 更新':' 同步'):'');
    let message, empty;
    if (isBili) {
      message=bili.busy?'正在刷新关注…':bili.state==='signed-out'?'尚未登录 B 站':
        bili.state==='checking'?'正在确认账号…':bili.state==='error'?'刷新失败'+(bili.at?' · 显示 '+stamp(bili.at)+' 的结果':'，请重试'):
        summary+(bili.partial?' · 部分结果':'');
      empty=bili.busy || bili.state==='checking'?'正在获取直播列表':bili.state==='signed-out'?'登录后，在这里直接看关注的主播':
        bili.state==='error'?'暂时无法获取关注，可点击刷新':'关注的主播暂时没有开播';
    } else {
      message=yt.busy?'请在订阅页点击「同步到 LaplaceLive」，两分钟内有效':yt.notice || (yt.at?summary:'从浏览器同步正在直播的订阅');
      empty=yt.busy?'同步完成后可关闭浏览器':yt.at?'本次同步的直播均已结束':'在订阅页加载直播卡片后，一次同步到画布侧栏';
    }
    $('follow-status').textContent=message;
    $('follow-status').classList.toggle('warn',isBili?bili.state==='error':!!yt.notice);
    renderCards(rows, query && feed.rows.length?'没有匹配的直播':empty);
  }
  async function refreshBili() {
    if (bili.busy || !signed) return;
    const ticket=++generation;
    bili.busy=true;
    render();
    let result;
    try { result=await api.fetchFollowing(); } catch {}
    if (generation!==ticket) return;
    bili.busy=false;
    if (result?.state==='ok') {
      bili.at=Date.now();
      bili.rows=result.rooms.map(row=>({...row,at:bili.at,roomKey:row.url.split('/').pop()}));
      window.dispatchEvent(new CustomEvent('lw:bili-following',{detail:bili.rows.map(r=>r.roomKey)}));
      bili.partial=!!result.partial;
      bili.state='ok';
      const favorites = new Map(state.rooms.map(room => [key(room), room]));
      for (const row of bili.rows) rememberLive(favorites.get(key(row)),row);
      renderRoomList();
    } else if (result?.state==='signed-out') {
      clearBili('signed-out');
      // Refresh the shared account indicator once. The signed-in callback
      // must not spin if the two platform endpoints disagree.
      checkingExpiry=true;
      api.refreshAuth().catch(()=>{}).finally(()=>{checkingExpiry=false;});
    } else bili.state='error';
    render();
  }
  function clearBili(status) {
    generation++;
    signed=false;
    Object.assign(bili,{rows:[],state:status,at:0,busy:false,partial:false});
    window.dispatchEvent(new CustomEvent('lw:bili-following',{detail:[]}));
  }
  api.onAuthStatus(status=>{
    if (status.platform!=='bilibili'||status.busy) return;
    if (status.state!=='signed-in') {
      clearBili(status.state==='signed-out'?'signed-out':'error');
      render();
      return;
    }
    if (status.completed) clearBili('checking');
    signed=true;
    if (checkingExpiry && !status.completed) {bili.state='error';render();}
    else if (!bili.at || status.completed) refreshBili();
  });
  function verify() {
    if (signed) return refreshBili();
    api.refreshAuth().catch(()=>{clearBili('error');render();});
  }
  async function sync() {
    if (yt.busy) return api.cancelSubscriptionSync();
    yt.busy=true;
    yt.notice='';
    render();
    let result;
    try { result=await api.syncSubscriptions(youtubeBrowser()?.id || 'system'); } catch {}
    yt.busy=false;
    if (result?.state==='ok') {
      yt.at=Date.now();
      cursor=0;
      yt.rows=result.rooms.map(row=>({...row,at:yt.at,roomKey:'video:'+row.url.split('v=')[1]}));
      $('follow-help').open=false;
      showToast('已同步 '+yt.rows.length+' 条 YouTube 直播','success');
    } else if (result?.state!=='cancelled') {
      yt.notice=result?.state==='timeout'?'同步超时，请检查扩展后重试':'未能同步，请检查浏览器设置';
      if (yt.rows.length) yt.notice+=' · 仍显示上次同步';
    }
    render();
  }
  // Recheck imported video IDs without ever launching a browser in the
  // background. A transient network error cannot erase a subscription.
  let validating=false, cursor=0;
  async function recheck() {
    if (validating || !yt.rows.length || yt.busy) return;
    validating=true;
    const snapshot=yt.rows;
    const batch=Array.from({length:Math.min(8,snapshot.length)}, (_,i)=>snapshot[(cursor+i)%snapshot.length]);
    cursor=(cursor+batch.length)%snapshot.length;
    try {
      const results=await api.fetchManyStatuses(batch.map(r=>({...asRoom(r),id:r.roomKey})));
      if (snapshot!==yt.rows) return;
      if (!batch.some(r=>results[r.roomKey]?.state==='offline')) return;
      yt.rows=snapshot.filter(r=>results[r.roomKey]?.state!=='offline');
      cursor%=yt.rows.length||1;
      render();
    } catch {} finally { validating=false; }
  }
  function schedule() {
    clearInterval(poll);
    const seconds=state.settings.pollIntervalSec;
    if (seconds>0) poll=setInterval(()=>{
      if (signed || bili.state==='error') verify();
      recheck();
    },Math.max(30,seconds)*1000);
  }
  function select(next) {
    source=next;
    search.value='';
    list.scrollTop=0;
    render();
  }
  function reveal(next) {
    closeModals();
    toggleSidebar(true);
    $('follow-tab').click();
    select(next);
  }
  tabs.forEach(button=>button.onclick=()=>select(button.dataset.source));
  $('follow-tab').addEventListener('click',()=>{render();if (signed && Date.now()-bili.at>60000) refreshBili();});
  $('account-follow').onclick=()=>reveal('bilibili');
  $('account-subs').onclick=()=>reveal('youtube');
  $('follow-account').onclick=()=>$('btn-open-auth').click();
  $('follow-guide').onclick=async()=>{if(await api.showExtensionGuide())showToast('未找到随包的 YouTube 订阅插件安装说明','error')};
  $('follow-extension').onclick=async()=>{if(await api.showExtension())showToast('无法打开扩展目录','error');};
  $('follow-help').open=true;
  $('follow-refresh').onclick=verify;
  $('follow-sync').onclick=sync;
  search.oninput=render;
  // Layout events also fire for volume/position changes. Repaint badges only
  // when the set of rooms on the canvas actually changes.
  window.addEventListener('lw:layout',()=>{
    if (!$('follow-tab').classList.contains('active')) return;
    const layout = JSON.stringify(state.workspace.tiles.map(key));
    if (layout !== lastLayout) render();
  });
  // Library changes can happen independently (e.g. undo while this tab
  // is open). Refresh saved flags without touching the search and headers.
  window.addEventListener('lw:rooms',()=>{
    if (shown.length && $('follow-tab').classList.contains('active')) renderCards(shown);
  });
  window.addEventListener('lw:prefs',schedule);
  render();
  schedule();
  verify();
}
