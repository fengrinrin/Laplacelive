'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createSubscriptionSync,liveRows}=require('../src/main/youtubeFollowing');
const {createBrowserPlayback}=require('../src/main/browserPlayback');
const example={name:' Test ',title:'Live',videoId:'Abc123Def45',url:'https://example.invalid/'};
const origin='chrome-extension://'+'a'.repeat(32);

test('subscription handoff is opt-in, single use, loopback only and rejects bad origins, oversized data and other tokens',async()=>{
 let capture;
 const ready=new Promise(resolve=>{capture=resolve});
 const sync=createSubscriptionSync((browser,url)=>capture(url),8000);
 const result=sync.start('chrome');
 try {
  const link=await ready;
  assert.deepEqual(await sync.start('chrome'),{state:'busy'});
  const [,port,nonce]=link.match(/#livewall-v1-(\d+)-([0-9a-f]{48})$/);
  assert.ok(+port>=49152 && +port<=65535);
  const post=(body,from=origin)=>fetch('http://127.0.0.1:'+port+'/livewall/v1/subscriptions',{
   method:'POST',headers:{origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  const data={rooms:[example,example],nonce};
  assert.equal((await post(data,'https://www.youtube.com')).status,403);
  assert.equal((await post({...data,nonce:'test'})).status,403);
  assert.equal((await post({...data,rooms:[{}]})).status,400);
  assert.equal((await post({...data,rooms:[]})).status,400);
  assert.equal((await post({...data,extra:'x'.repeat(600000)})).status,413);
  const accepted=await post(data);
  assert.equal(accepted.status,200);
  assert.equal(await accepted.text(),'');
  assert.deepEqual(await result,{state:'ok',rooms:[{platform:'youtube',name:'Test',title:'Live',url:'https://www.youtube.com/watch?v=Abc123Def45'}]});
  await assert.rejects(post(data));
 } finally { sync.cancel(); }
});
test('no handoff accepts arbitrary URLs, empty video IDs, unbounded lists, or an invalid browser option',async()=>{
 assert.equal(liveRows([{...example,videoId:'1?v=2'}]),null);
 assert.equal(liveRows(Array(201).fill(example)),null);
 const browser=createBrowserPlayback({paths:{chrome:'simulated'},run:async()=>{throw Error('unexpected')}});
 await assert.rejects(browser.openSubscriptions('chrome','https://www.youtube.com/'),/Invalid/);
 const sync=createSubscriptionSync(browser.openSubscriptions);
 assert.deepEqual(await sync.start('unknown'),{state:'error'});
});
test('subscription handoff releases a pending request after cancellation and timeout',async()=>{
 const sync=createSubscriptionSync(()=>{},50);
 const job=sync.start('system');
 sync.cancel();
 assert.deepEqual(await job,{state:'cancelled'});
 assert.deepEqual(await sync.start('system'),{state:'timeout'});
});

test('subscription receiver retries a busy port without opening a duplicate page',async t=>{
 const http=require('node:http');
 const original=http.Server.prototype.listen;
 let calls=0, opened=0;
 t.mock.method(http.Server.prototype,'listen',function(port,host){
   assert.equal(host,'127.0.0.1');
   assert.ok(port>=49152 && port<=65535);
   if(++calls===1){
     queueMicrotask(()=>this.emit('error',Object.assign(new Error('busy'),{code:'EADDRINUSE'})));
     return this;
   }
   return original.call(this,port,host);
 });
 const sync=createSubscriptionSync(async()=>{opened++;sync.cancel()},2500);
 assert.equal((await sync.start('chrome')).state,'cancelled');
 assert.ok(calls>=2);
 assert.equal(opened,1);
});
