'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {parseRoomInput}=require('../src/main/liveService');
const {createBrowserPlayback,gridFor,loginPlatform}=require('../src/main/browserPlayback');
const rooms=['@NASA','@哔哩_123','https://www.youtube.com/watch?v=example0123','https://www.youtube.com/channel/UC_234678123/live'].map(r=>parseRoomInput(r).url);
function mock(override={}){
  const starts=[];
  const manager=createBrowserPlayback({
    paths:{chrome:'chrome.exe',msedge:'msedge.exe'},
    run:async(exe,argv)=>starts.push([exe,argv]),
    systemOpen:async url=>starts.push(['system',[url]]),
    rects:n=>gridFor({x:0,y:0,width:1920,height:1080},n),
    arrange:async(_,jobs)=>jobs.map((j,i)=>i),...override
  });
  return {...manager,starts};
}
test('Google login goes only to the fixed top-level YouTube sign-in URL in the selected browser',async()=>{
  const {request,starts}=mock();
  for(const id of ['msedge','chrome','system']) {
    assert.equal((await request(id,'login')).login,true);
    const [exe,args]=starts.at(-1);
    assert.equal(exe,id==='system'?'system':id+'.exe');
    assert.deepEqual(args,['https://www.youtube.com/signin?next=%2F&hl=zh-CN']);
    await request(id,'watch',[rooms[2]]);
    assert.deepEqual(starts.at(-1),[exe,[rooms[2]]]);
  }
});
test('no arbitrary browser executable, protocol, redirect, launch option or broad batch',async()=>{
  const {request,starts}=mock();
  for(const invalid of ['--foo','https://www.youtube.com/redirect?q=x',rooms[0]+'?foo=1',rooms[2]+'&list=example', 'https://live.bilibili.com/1','file:///x','https://example.com/',null,{},'https://user@www.youtube.com/@NASA/live']){
    assert.equal((await request('chrome','watch',[invalid])).error,'invalid');
  }
  for(const args of [['custom','login'],['system','grid',rooms],['chrome','watch',rooms],['chrome','grid',Array(12).fill('test')],['msedge','login',rooms],['chrome','grid',[rooms[0],rooms[0]]]]){
    assert.ok((await request(...args)).error);
  }
  assert.equal(starts.length,0);
});
test('provider sign-in redirects map to the appropriate user prompt',()=>{
  assert.equal(loginPlatform('https://www.youtube.com/signin?next=/'),'youtube');
  assert.equal(loginPlatform('https://accounts.google.com/AccountChooser'),'youtube');
  assert.equal(loginPlatform('https://passport.bilibili.com/login'),'bilibili');
  for(const s of ['https://accounts.google.com.evil.test','http://accounts.google.com','about:blank','https://www.youtube.com/watch?v=example0123'])assert.equal(loginPlatform(s),null);
});
test('physical window grid covers a single work area without overlap including negative origins',()=>{
  for(const [width,height] of [[1920,1040],[1024,1450],[3440,1440]]){
    for(let n=1;n<=9;n++){
      const rects=gridFor({x:-width,y:42,width,height},n);
      assert.equal(rects.length,n);
      for(const a of rects){
        assert.ok(a.x>=-width && a.x+a.width<=0 && a.y>=42 && a.height+a.y<=height+42);
        assert.ok(a.width>0&&a.height>0);
        for(const b of rects.filter(b=>b!==a))assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y);
      }
    }
  }
});
const script=fs.readFileSync(path.resolve(__dirname,'../src/renderer/browser-start.js'),'utf8');
function boot(hash){
  let destination;
  const document={querySelector(){return {}}};
  vm.runInNewContext(script,{document,URL,location:{hash,replace:u=>destination=u},setTimeout:fn=>fn()});
  return {destination,title:document.title};
}
test('launch page accepts only canonical video and channel routes, one unique title per window',async()=>{
  const {request,starts}=mock();
  assert.deepEqual((await request('msedge','grid',rooms)).placed,[0,1,2,3]);
  const titles=new Set();
  for(const [i,[exe,[arg,file]]] of starts.entries()){
    assert.equal(exe,'msedge.exe');assert.equal(arg,'--new-window');
    const {title,destination}=boot(new URL(file).hash);
    assert.equal(destination,rooms[i]);assert.match(title,/^LiveWall-[0-9a-f]{32}$/);
    titles.add(title);
  }
  assert.equal(titles.size,rooms.length);
  for(const route of ['https://evil.com/watch?v=example0123','https://www.youtube.com/redirect','https://www.youtube.com/signin','javascript:alert(1)']){
    assert.equal(boot('#'+'f'.repeat(32)+':'+encodeURIComponent(route)).destination,undefined);
  }
});
test('failed launches and incomplete placement report the original indices',async()=>{
  let i=0;
  const {request}=mock({run:async()=>{if(i++===1)throw Error()},arrange:async()=>[1]});
  const result=await request('chrome','grid',rooms);
  assert.deepEqual(result,{opened:[0,2,3],placed:[2]});
});
