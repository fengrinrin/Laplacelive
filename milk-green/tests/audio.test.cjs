const test = require('node:test');
const assert = require('node:assert/strict');
const {loadRenderer} = require('./helpers.cjs');
const {allowed} = require('../src/main/guard.js');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
async function setup(){
  const calls=[],writes=[];
  const {entry:a,modules}=await loadRenderer('audioEngine.js',{document:{getElementById:()=>null},
    setTimeout(){return 17},window:{liveWall:{async replaceSection(section,value){writes.push({section,value})}}}});
  const s=modules['state.js'],w=s.state.workspace;
  w.tiles=['A','B','C'].map(id=>({id,volume:1,manualMuted:false}));
  w.activeAudioTileId='A';w.mainTileId='B';
  a.bindAudioControllers(new Map(w.tiles.map(t=>[t.id,{applyAudioState(on,v){calls.push([t.id,on,v])}}])));
  return {a,w,calls,s,writes};
}
test('master mute restores a mix without changing manual state or volumes', async()=>{
  const {a,w,s,writes}=await setup();
  a.setAudioMode('mix');a.setTileVolume('C',.5);a.toggleTileMute('B');a.toggleMasterMute();
  await s.flushWorkspace();
  assert.equal(writes.length,1);
  assert.equal(writes[0].value.previousAudioMode,'mix');
  assert.equal(writes[0].value.tiles[1].manualMuted,true);
  assert.ok(w.tiles.every(t=>!a.isTileAudible(t)));
  a.toggleMasterMute();
  assert.equal(w.audioMode,'mix');
  assert.equal(a.effectiveVolume(w.tiles[2]),.11);
  assert.equal(a.isTileAudible(w.tiles[1]),false);
});
test('solo selection, main view and audio lock remain independent',async()=>{
  const {a,w}=await setup();
  a.toggleAudioLock();a.onTileInteract('B');
  assert.equal(w.activeAudioTileId,'A');
  a.selectAudio('C');
  assert.equal(w.mainTileId,'B');
  assert.equal(w.activeAudioTileId,'C');
  a.toggleTileMute('C');a.toggleMasterMute();a.toggleMasterMute();
  assert.ok(!a.isTileAudible(w.tiles[2]));
});
test('changing a single volume updates only that player and recovers from zero',async()=>{
  const {a,w,calls}=await setup();
  a.setAudioMode('all');calls.length=0;
  a.setTileVolume('B',0);assert.deepEqual(calls,[['B',false,0]]);
  a.toggleTileMute('B');assert.equal(a.isTileAudible(w.tiles[1]),true);
  a.setLevel('masterVolume',.5);
  assert.equal(a.effectiveVolume(w.tiles[1]),.25);
});
test('offline sample source and approved webview destinations are scoped',()=>{
  const url=pathToFileURL(path.resolve(__dirname,'../src/renderer/demo/index.html')).href;
  assert.ok(allowed(url+'?scene=5'));
  for(const u of [url,url+'?scene=10','https://example.org','file:///','http://live.bilibili.com/1'])assert.equal(allowed(u),false);
  assert.ok(allowed('https://www.youtube.com/watch?v=sample12345'));
  assert.equal(allowed('https://accounts.google.com'),false);
  assert.equal(allowed('https://accounts.google.com',true),false);
  assert.ok(allowed('https://passport.bilibili.com/login',true));
});
