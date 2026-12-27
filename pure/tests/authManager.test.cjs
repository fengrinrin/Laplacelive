'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createAuthManager,cookiePlatform}=require('../src/main/authManager');
const {allowed,lockNavigation}=require('../src/main/guard');
const wait=ms=>new Promise(r=>setTimeout(r,ms));

function fixture(t){
  const updates=[],windows=[],cookies=new EventEmitter(),requests=[];
  cookies.flushStore=async()=>{};
  const answers={bilibili:()=> 'signed-out'};
  const manager=createAuthManager({
    session:{cookies},
    notify:x=>updates.push(x),
    probe:async(_s,p)=>{requests.push(p);return answers[p]()},
    createWindow:(p,events)=>{
      const w={p,events,closed:0,focusCount:0,focus(){this.focusCount++},update(){},finish(){this.closed++;events.closed()}};
      windows.push(w);
      return w;
    }
  });
  t.after(()=>manager.dispose());
  return {answers,windows,updates,cookies,manager,requests,last:()=>updates.at(-1)};
}

test('in-app login only allows HTTPS on approved Bilibili hosts',()=>{
  assert.ok(allowed('https://passport.bilibili.com/login','bilibili'));
  assert.ok(allowed('https://www.bilibili.com/','bilibili'));
  assert.equal(allowed('https://passport.bilibili.com/','youtube'),false);
  for(const bad of ['https://passport.bilibili.com.invalid/','https://evil@www.bilibili.com/','http://www.bilibili.com/','https://www.bilibili.com:8080/']){
    assert.equal(allowed(bad,'bilibili'),false);
  }
  assert.equal(cookiePlatform({domain:'.google.com',name:'SID'}),undefined);
  assert.equal(cookiePlatform({domain:'.youtube.com',name:'__Secure-3PSID'}),undefined);
  assert.equal(cookiePlatform({domain:'notbilibili.com',name:'SESSDATA'}),undefined);
  assert.equal(cookiePlatform({domain:'.bilibili.com',name:'SESSDATA'}),'bilibili');
});

test('YouTube login is blocked in players and login windows, while playback remains allowed',()=>{
  const wc=new EventEmitter(),blocked=[];
  wc.setWindowOpenHandler=f=>{wc.popup=f};
  lockNavigation(wc,false,url=>blocked.push(url));
  const urls=['https://www.youtube.com/signin?next=%2F','https://m.youtube.com/login/','https://accounts.google.com/','https://accounts.youtube.com/','https://www.youtube.com/%73ignin'];
  for(const url of urls){
    for(const mode of [false,true,'youtube','bilibili'])assert.equal(allowed(url,mode),false);
    let prevented=false;
    wc.emit('will-redirect',{preventDefault(){prevented=true}},url,false,true);
    assert.ok(prevented);
  }
  assert.deepEqual(blocked,urls);
  assert.equal(wc.popup({url:urls[0]}).action,'deny');
  assert.ok(allowed('https://www.youtube.com/@NASA/live'));
});

test('YouTube account requests never invoke a probe or create a login window',async t=>{
  const {manager,windows,requests,updates,cookies}=fixture(t);
  assert.equal(manager.open('youtube'),false);
  assert.equal(manager.open('other'),false);
  await manager.refresh();
  cookies.emit('changed',{}, {domain:'.youtube.com',name:'SID'},'explicit',false);
  assert.deepEqual(requests,['bilibili']);
  assert.ok(updates.every(u=>u.platform==='bilibili'));
  assert.equal(windows.length,0);
});

test('probe failures never imply success or logout',async t=>{
  const {answers,windows,last,manager}=fixture(t);
  answers.bilibili=()=>{throw Error('timeout')};
  await manager.refresh();
  assert.equal(last().state,'unknown');
  assert.equal(last().completed,false);
  manager.open('bilibili');
  windows[0].events.check();
  await wait(10);
  assert.equal(windows[0].closed,0);
  assert.equal(last().state,'unknown');
});

test('late guest response cannot overwrite success or trigger a second window',async t=>{
  const {answers,windows,updates,manager,last}=fixture(t);
  await manager.refresh();
  manager.open('bilibili');
  manager.open('bilibili');
  assert.equal(windows[0].focusCount,1);
  let resolve;
  answers.bilibili=()=>new Promise(done=>{resolve=done});
  const pending=manager.refresh();
  answers.bilibili=()=> 'signed-in';
  await manager.refresh();
  resolve('signed-out');
  await pending;
  assert.equal(last().state,'signed-in');
  assert.equal(windows[0].closed,1);
  assert.equal(updates.filter(u=>u.completed).length,1);
  assert.equal(manager.open('bilibili'),false);
  assert.equal(windows.length,1);
});

test('Bilibili landing can confirm the session even without a cookie notification',async t=>{
  const {answers,windows,manager,last}=fixture(t);
  await manager.refresh();
  manager.open('bilibili');
  answers.bilibili=()=> 'signed-in';
  windows[0].events.arrived();
  await wait(300);
  assert.equal(windows[0].closed,1);
  assert.equal(last().completed,true);
});

test('changed cookie without platform confirmation leaves the window open',async t=>{
  const {cookies,windows,manager,last}=fixture(t);
  await manager.refresh();
  manager.open('bilibili');
  cookies.emit('changed',{}, {domain:'.bilibili.com',name:'SESSDATA'},'explicit',false);
  await wait(430);
  assert.equal(windows[0].closed,0);
  assert.equal(last().state,'signed-out');
  assert.equal(last().open,true);
  manager.dispose();
  assert.equal(cookies.listenerCount('changed'),0);
  assert.equal(windows[0].closed,1);
});

test('session expiry updates a verified Bilibili account even with the window closed',async t=>{
  const {answers,manager,cookies,last}=fixture(t);
  answers.bilibili=()=> 'signed-in';
  await manager.refresh();
  assert.equal(last().state,'signed-in');
  answers.bilibili=()=> 'signed-out';
  cookies.emit('changed',{}, {domain:'.bilibili.com',name:'SESSDATA'},'expired',true);
  await wait(430);
  assert.equal(last().state,'signed-out');
  assert.equal(last().completed,false);
});
