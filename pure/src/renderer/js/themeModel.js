// Only these values can reach the renderer styles. Never load CSS or external URLs from a theme.
export const presets = Object.freeze({ocean:'#74b8ff', iris:'#bd9bff', forest:'#5ad6ac', ember:'#ffab73'});
export const defaults = Object.freeze({
  mode:'dark', preset:'ocean', accent:presets.ocean, name:'LaplaceLive',
  subtitle:'喜欢的直播，在同一块画布相遇。', wallpaper:'', plain:false, shade:8, focus:'center'
});
export const MAX_WALLPAPER_LENGTH = 2100000;
const asText=(value,limit,fallback)=>typeof value==='string'
  ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,limit).trim() : fallback;
export function normalizeTheme(raw){
  const d=defaults, t=raw && typeof raw==='object'?raw:{};
  const preset=typeof t.preset==='string' && Object.hasOwn(presets,t.preset) ? t.preset : d.preset;
  return {
    preset, mode:['dark','light','system'].includes(t.mode)? t.mode : d.mode,
    name:asText(t.name,30,d.name)||d.name, subtitle:asText(t.subtitle,56,d.subtitle),
    accent:typeof t.accent==='string' && /^#[a-f\d]{6}$/i.test(t.accent)?t.accent.toLowerCase():presets[preset],
    focus:['left','center','right'].includes(t.focus)? t.focus : d.focus,
    plain:t.plain===true,
    shade:Number.isFinite(t.shade)?Math.max(0,Math.min(75,Math.round(t.shade))):d.shade,
    wallpaper:typeof t.wallpaper==='string' && t.wallpaper.length<=MAX_WALLPAPER_LENGTH &&
      /^data:image\/webp;base64,UklGR[a-zA-Z0-9+/]{15,}={0,2}$/.test(t.wallpaper) ? t.wallpaper : ''
  };
}

const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
function luminance(channels){
  const [r,g,b]=channels.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*r+.7152*g+.0722*b;
}
function foreground(hex, dark){
  const channels=rgb(hex);
  for(let i=0;i<=20;i++){
    const result=channels.map(c=>Math.round(c+(dark?255-c:-c)*i/20));
    if(dark?luminance(result)>.31:luminance(result)<.149)
      return '#'+result.map(v=>v.toString(16).padStart(2,'0')).join('');
  }
}
export function colorsFor(accent,mode){
  const fg=foreground(accent,mode==='dark');
  const media=foreground(accent,true);
  return {'--accent':fg,'--media-accent':media,'--beam':media,
    '--action':fg,'--on-action':mode==='dark'?'#071222':'#ffffff'};
}
