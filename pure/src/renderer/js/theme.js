import {openModal,closeModals} from './preferences.js';
import {showToast} from './state.js';
import {normalizeTheme,colorsFor,defaults,presets,MAX_WALLPAPER_LENGTH} from './themeModel.js';

const $=id=>document.getElementById(id);
const key='laplacelive-pure.theme.v1';

async function prepareWallpaper(file){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>12*1024*1024)
    throw Error('请选择 12 MB 以内的 PNG、JPG 或 WebP');
  // Decode only a local raster and store a bounded copy without paths or EXIF.
  const bmp=await createImageBitmap(file);
  try{
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,2560/bmp.width,1600/bmp.height);
    canvas.width=Math.max(1,Math.round(bmp.width*scale));
    canvas.height=Math.max(1,Math.round(bmp.height*scale));
    const ctx=canvas.getContext('2d',{alpha:false});
    ctx.fillStyle='#101928';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bmp,0,0,canvas.width,canvas.height);
    for(const q of [.9,.8,.68,.5]){
      const data=canvas.toDataURL('image/webp',q);
      if(data.startsWith('data:image/webp;base64,UklGR') && data.length<=MAX_WALLPAPER_LENGTH)return data;
    }
    throw Error('图片无法压缩至存储上限，请换一张图');
  }finally{bmp.close()}
}

export function initTheme(){
  const root=document.documentElement, dialog=$('modal-theme'), scope=$('theme-preview');
  const system=matchMedia('(prefers-color-scheme: dark)');
  const modeButtons=dialog.querySelectorAll('button[data-mode]');
  const presetButtons=dialog.querySelectorAll('button[data-preset]');
  let saved=defaults,draft=null,pending=0,previous,lastImage;
  try{saved=normalizeTheme(JSON.parse(localStorage.getItem(key)))}
  catch{showToast('主题读取失败，暂时采用默认外观','error')}
  const swatches=[];
  for(const [hex,title] of Object.entries({'#74b8ff':'湖蓝','#64dcdf':'晴空','#5ad6ac':'薄荷','#bd9bff':'鸢尾','#f396c5':'玫瑰','#ffab73':'琥珀'})){
    const item=document.createElement('button');
    item.title=title;item.setAttribute('aria-label',title);item.dataset.color=hex;
    item.style.backgroundColor=hex;
    item.onclick=()=>{draft.accent=hex;render()};
    $('swatches').insertBefore(item,$('swatches').querySelector('.picker'));
    swatches.push(item);
  }
  function render(){
    const t=draft||saved;
    const mode=t.mode==='system'?(system.matches?'dark':'light'):t.mode;
    root.dataset.mode=mode;root.dataset.preset=t.preset;
    for(const [property,color] of Object.entries(colorsFor(t.accent,mode)))root.style.setProperty(property,color);
    // Avoid serializing a multi-megabyte data URL on every text edit or slider movement.
    const image=t.plain?null:t.wallpaper||t.preset;
    if(lastImage!==image){
      const src=t.wallpaper||new URL('../theme/'+t.preset+'.webp',import.meta.url).href;
      root.style.setProperty('--wallpaper',image?'url("'+src+'")':'none');
      lastImage=image;
    }
    root.style.setProperty('--shade',t.shade/100);
    root.style.setProperty('--focus',t.focus);
    root.toggleAttribute('data-plain',t.plain);
    const name=t.name.trim()||defaults.name;
    document.querySelector('.welcome h1').textContent=scope.querySelector('strong').textContent=name;
    $('welcome-line').textContent=scope.querySelector('span').textContent=t.subtitle;
    $('welcome-line').hidden=!t.subtitle;
    if(!draft)return;
    for(const item of modeButtons)item.setAttribute('aria-pressed',item.dataset.mode===t.mode);
    for(const item of presetButtons)item.setAttribute('aria-pressed',item.dataset.preset===t.preset&&!t.wallpaper&&!t.plain);
    for(const item of swatches)item.setAttribute('aria-pressed',item.dataset.color===t.accent);
    $('theme-plain').checked=t.plain;
    $('theme-shade').value=t.shade;
    $('theme-focus').value=t.focus;
    $('theme-accent').value=t.accent;
    $('accent-value').textContent=t.accent.toUpperCase();
    $('shade-value').textContent=t.shade+'%';
    $('theme-bg-remove').hidden=!t.wallpaper;
    $('theme-focus').disabled=$('theme-shade').disabled=t.plain;
    if(!$('theme-save').disabled)$('theme-bg-state').textContent=t.wallpaper?'已读取本地图片':'PNG、JPG 或 WebP，最大 12 MB';
  }
  function cancelPending(){
    pending++;$('theme-save').disabled=false;
  }
  function loadDraft(source){
    cancelPending();
    draft={...source};
    $('theme-name').value=source.name;$('theme-subtitle').value=source.subtitle;
    render();
  }
  function open(event){
    previous=event.currentTarget;
    loadDraft(saved);openModal('modal-theme');
    dialog.querySelector('.theme-scroll').scrollTop=0;
    dialog.querySelector('button[data-close-modal]').focus({preventScroll:true});
  }
  for(const id of ['brand','theme-toggle','theme-open'])$(id).onclick=open;
  for(const button of modeButtons)button.onclick=()=>{draft.mode=button.dataset.mode;render()};
  for(const button of presetButtons)button.onclick=()=>{
    cancelPending();
    const preset=button.dataset.preset;
    Object.assign(draft,{preset,accent:presets[preset],wallpaper:'',plain:false,focus:'center',shade:defaults.shade});
    render();
  };
  for(const field of ['name','subtitle','accent','shade','focus','plain']){
    const input=$('theme-'+field);
    input.oninput=()=>{
      draft[field]=field==='plain'?input.checked:field==='shade'?input.valueAsNumber:input.value;
      render();
    };
  }
  $('theme-reset').onclick=()=>loadDraft(defaults);
  $('theme-bg-remove').onclick=()=>{cancelPending();draft.wallpaper='';draft.plain=false;render()};
  $('theme-bg-choose').onclick=()=>$('theme-bg-file').click();
  $('theme-bg-file').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file||!draft)return;
    const id=++pending;
    $('theme-save').disabled=true;$('theme-bg-state').textContent='图片读取中…';
    let message;
    try{
      const wallpaper=await prepareWallpaper(file);
      if(pending===id){draft.wallpaper=wallpaper;draft.plain=false}
    }catch(err){message=err instanceof DOMException?'图片损坏或格式不支持':err.message}
    finally{
      if(id===pending){
        $('theme-save').disabled=false;render();
        if(message)$('theme-bg-state').textContent=message;
      }
    }
  };
  $('theme-save').onclick=()=>{
    const next=normalizeTheme(draft);
    try{localStorage.setItem(key,JSON.stringify(next))}
    catch{$('theme-bg-state').textContent='本地存储不足，请尝试更小的图片';return}
    saved=next;closeModals();
  };
  // All dismissals (backdrop, Escape and close button) roll back the same transaction.
  new MutationObserver(()=>{
    if(!draft||!dialog.classList.contains('hidden'))return;
    cancelPending();draft=null;render();
    if(!document.querySelector('.modal-backdrop:not(.hidden)'))previous?.focus({preventScroll:true});
  }).observe(dialog,{attributes:true,attributeFilter:['class']});
  dialog.addEventListener('keydown',e=>{
    if(e.key!=='Tab')return;
    const items=[...dialog.querySelectorAll('button,input,select')].filter(el=>!el.disabled&&el.getClientRects().length);
    if(e.shiftKey&&e.target===items[0]){e.preventDefault();items.at(-1).focus()}
    if(!e.shiftKey&&e.target===items.at(-1)){e.preventDefault();items[0].focus()}
  });
  system.addEventListener('change',render);
  render();
}
