'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { parseRoomInput } = require('./liveService');
const LOGIN = 'https://www.youtube.com/signin?next=%2F&hl=zh-CN';
const START = pathToFileURL(path.join(__dirname, '../renderer/browser-start.html')).href;
const HELPER = path.join(__dirname, 'PlaceBrowser.exe');
const labels = {msedge:'Edge',chrome:'Chrome',system:'系统默认浏览器'};

function discoverBrowsers() {
  const paths={};
  const roots=[process.env.ProgramFiles, process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean);
  for (const [id,rel] of [['msedge','Microsoft/Edge/Application/msedge.exe'],['chrome','Google/Chrome/Application/chrome.exe']]) {
    const found=roots.map(root=>path.join(root,rel)).find(file=>fs.existsSync(file));
    if(found) paths[id]=found;
  }
  return paths;
}

function trustedRoom(value) {
  if(typeof value!=='string' || !/^https:\/\/[^\s\\]+$/.test(value))return null;
  const room=parseRoomInput(value);
  return room?.platform==='youtube' && room.url===value ? room.url : null;
}

function loginPlatform(input) {
  try {
    const u = new URL(input);
    if(u.protocol!=='https:'||u.port||u.username||u.password)return null;
    if(u.hostname==='passport.bilibili.com')return 'bilibili';
    if(['accounts.google.com','accounts.youtube.com'].includes(u.hostname))return 'youtube';
    if(['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname)&&
       /^\/(signin|login)(\/|$)/i.test(decodeURIComponent(u.pathname)))return 'youtube';
  } catch {}
  return null;
}

// Work in DIPs and use Electron for the conversion on the selected monitor.
// A browser has its own minimum size. Report a layout failure if it won't fit.
function gridFor({x,y,width,height},n) {
  if(!Number.isInteger(n)||n<1||n>9) throw Error('invalid count');
  let best;
  for(let columns=1;columns<=n;columns++){
    const rows=Math.ceil(n/columns);
    const w=width/columns,h=height/rows;
    const score=Math.abs(Math.log(w/h/1.52)) + (columns*rows-n)*.24 +
      Math.max(0,510-w)/120 + Math.max(0,300-h)/120;
    if(!best || score<best.score)best={score,columns,rows};
  }
  const {columns,rows}=best;
  return Array.from({length:n},(_,i)=>{
    const row=Math.floor(i/columns), col=i%columns;
    const count=Math.min(columns,n-row*columns);
    const edge=(value,size,total)=>Math.floor(value*size/total);
    const left=edge(col,width,count),top=edge(row,height,rows);
    return {x:x+left+2,y:y+top+2,width:edge(col+1,width,count)-left-4,height:edge(row+1,height,rows)-top-4};
  });
}

function launch(exe,args) {
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{shell:false,detached:true,stdio:'ignore'});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolve();});
  });
}
function position(browser,slots){
  return new Promise(resolve=>{
    const args=slots.map(s=>[s.marker,s.rect.x,s.rect.y,s.rect.width,s.rect.height].join(':'));
    execFile(HELPER,[browser,...args],{windowsHide:true,timeout:7200,maxBuffer:4096},(error,stdout)=>{
      try {
        if(error)return resolve([]);
        const {placed}=JSON.parse(stdout);
        resolve([...new Set(placed.filter(i=>Number.isInteger(i)&&slots[i]))]);
      } catch {resolve([]);}
    });
  });
}

function createBrowserPlayback({paths=discoverBrowsers(),systemOpen,rects,run=launch,arrange=position}) {
  const options=Object.keys(paths).concat('system').map(id=>({id,label:labels[id],grid:id!=='system'&&(arrange!==position||fs.existsSync(HELPER))}));
  let placing=false;
  async function request(browser,action,links=[]) {
    const opt=options.find(o=>o.id===browser);
    if(!opt || !Array.isArray(links) || links.length>9) return {error:'invalid'};
    if(!['login','watch','grid'].includes(action))return {error:'invalid'};
    const urls=links.map(trustedRoom);
    if(urls.some(v=>!v) || new Set(urls).size!==urls.length)return {error:'invalid'};
    if(action==='login'?urls.length!==0:action==='watch'?urls.length!==1:urls.length<1)return {error:'invalid'};
    if(placing)return {error:'busy'};
    if(action!=='grid'){
      const url=action==='login'?LOGIN:urls[0];
      try{
        if(browser==='system')await systemOpen(url);
        else await run(paths[browser],[url]);
        return {opened:action==='watch'?[0]:[],login:action==='login'};
      }catch{return {error:'browser'};}
    }
    if(!opt.grid)return {error:'unsupported'};
    placing=true;
    try{
      const points=rects(urls.length);
      const jobs=urls.map((url,i)=>({i,rect:points[i],marker:randomUUID().replaceAll('-',''),url}));
      const started=[];
      for(const job of jobs){
        // Only this local, short-lived page has a matching title. Once it
        // navigates, the helper cannot move the browser again.
        try{
          await run(paths[browser],['--new-window',START+'#'+job.marker+':'+encodeURIComponent(job.url)]);
          started.push(job);
        }catch{}
      }
      if(!started.length)return {error:'browser'};
      const placed=await arrange(browser,started).catch(()=>[]);
      return {opened:started.map(s=>s.i),placed:placed.map(i=>started[i].i)};
    }finally{placing=false;}
  }
  async function openSubscriptions(browser,url) {
    if (!options.some(o=>o.id===browser) ||
        !/^https:\/\/www\.youtube\.com\/feed\/subscriptions#livewall-v1-\d{4,5}-[a-f0-9]{48}$/.test(url)) {
      throw Error('Invalid subscription request');
    }
    if (browser==='system') await systemOpen(url);
    else await run(paths[browser],[url]);
  }
  return {options,request,openSubscriptions};
}
module.exports={createBrowserPlayback,discoverBrowsers,gridFor,loginPlatform,trustedRoom};
