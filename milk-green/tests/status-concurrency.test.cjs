const test=require('node:test');
const assert=require('node:assert/strict');
const {parseRoomInput,fetchRoomStatus,fetchManyRoomStatuses}=require('../src/main/liveService');
const room=parseRoomInput('youtu.be/abcdefghijk');
const page=live=>new Response('<script>var ytInitialPlayerResponse = '+JSON.stringify({
  playabilityStatus:{status:'OK'},videoDetails:{videoId:'abcdefghijk',isLive:live}
})+';</script>');

test('subscription and library checks share the active read only',async()=>{
  let calls=0;
  const session={fetch:async()=>page(++calls===1)};
  const [individual,batch]=await Promise.all([
    fetchRoomStatus(session,room),
    fetchManyRoomStatuses(session,[{...room,id:'sub'}])
  ]);
  assert.equal(calls,1);
  assert.equal(individual.state,'live');
  assert.equal(batch.sub.state,'live');
  assert.notEqual(batch.sub,individual);
  assert.equal((await fetchRoomStatus(session,room)).state,'offline');
  assert.equal(calls,2);
});
test('partitions, endpoints and rejected requests stay independent',async()=>{
  let count=0;
  const session={fetch:async()=>{if(++count===1)throw Error('offline');return page(true)}};
  const results=await Promise.all([
    fetchRoomStatus(session,room),fetchRoomStatus(session,room),
    fetchRoomStatus({fetch:async()=>page(true)},room)
  ]);
  assert.deepEqual(results.map(r=>r.state),['unknown','unknown','live']);
  assert.equal(count,1);
  assert.equal((await fetchRoomStatus(session,room)).state,'live');
  assert.equal(count,2);
  const urls=new Set();
  const ss={fetch:async url=>{
    urls.add(url);return Response.json({code:0,data:{live_status:0}});
  }};
  const checked=await Promise.all(['123','234','234'].map(id=>fetchRoomStatus(ss,parseRoomInput(id))));
  assert.deepEqual(checked.map(r=>r.roomKey),['123','234','234']);
  assert.equal(urls.size,2);
});
