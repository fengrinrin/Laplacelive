const test=require('node:test');
const assert=require('node:assert/strict');
const {loadRenderer}=require('./helpers.cjs');
const {AppStore,DEFAULT_DATA}=require('../src/main/store');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const theme=loadRenderer('themeModel.js').then(({entry})=>entry);

test('a blank or corrupt theme always resolves to a usable first-run canvas',async()=>{
  const {normalizeTheme:n,defaults:d}=await theme;
  for(const raw of [null,5,{},false,'bad',{preset:'toString',mode:'invalid',name:'\n',accent:'x',focus:'bad',shade:Infinity,plain:1,wallpaper:'https://invalid.test'}])
    assert.deepEqual({...n(raw)},{...d});
});
test('untrusted theme fields have a strict schema and bounded image size',async()=>{
  const {normalizeTheme:n,MAX_WALLPAPER_LENGTH:cap}=await theme;
  for(const url of ['url(javascript:alert(1))','data:image/svg+xml;base64,AA==','file:///private','data:image/webp;base64,UklGR'+('A'.repeat(cap))]){
    const t=n({wallpaper:url,accent:'var(--background)',name:'\u202e'+'你'.repeat(200),subtitle:' '.repeat(20),shade:99,preset:'iris',settings:{},rooms:[]});
    assert.equal(t.wallpaper,'');assert.equal(t.accent,'#bd9bff');assert.equal(t.name,'你'.repeat(30));
    assert.equal(t.subtitle,'');assert.equal(t.shade,75);assert.equal('settings' in t,false);assert.equal('rooms' in t,false);
  }
});
test('custom wallpaper, shade and names round trip with no change to the base preset',async()=>{
  const {normalizeTheme:n}=await theme;
  const t={mode:'system',preset:'forest',name:'我的直播',subtitle:'',shade:51,plain:true,focus:'right',accent:'#123456',wallpaper:'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89'};
  assert.deepEqual({...n(JSON.parse(JSON.stringify(t)))},t);
});
function lum(hex){
  const channels=hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;
}
function ratio(a,b){return (Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05)}
test('including pure black or white accents, keep action text and toolbar accents readable',async()=>{
  const {colorsFor}=await theme;
  for(const mode of ['dark','light']) for(const custom of ['#000000','#ffffff','#ff0000','#00ffff','#0000ff','#808080','#ffeeee','#74b8ff','#5ad6ac']){
    const c=colorsFor(custom,mode);
    assert.ok(ratio(c['--action'],c['--on-action'])>=4.5);
    assert.ok(ratio(c['--accent'],mode==='dark'?'#111923':'#ffffff')>=4.5);
    assert.ok(ratio(c['--media-accent'],'#16202d')>=4.5);
  }
});
test('a legacy backup can carry rooms and settings into Pure without overriding its independent theme',()=>{
  const sample=structuredClone(DEFAULT_DATA);
  sample.settings.floristTheme='night';sample.settings.floristDay='sun';
  sample.settings.pollIntervalSec=120;
  sample.rooms.push({id:'room_1',url:'https://live.bilibili.com/12345',platform:'bilibili',roomKey:'12345',groupId:'default',name:'示例'});
  const store=new AppStore(fs.mkdtempSync(path.join(os.tmpdir(),'pure-conversion-')));
  const imported=store.importJSON(JSON.stringify(sample));
  assert.equal(imported.rooms.length,1);assert.equal(imported.settings.pollIntervalSec,120);
  assert.doesNotMatch(store.exportJSON(),/floristTheme|floristDay|wallpaper/);
});

