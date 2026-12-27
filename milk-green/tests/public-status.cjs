// Optional live metadata smoke. Only named public rooms, transient session, no page playback.
const {app,session}=require('electron');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lw-public-'));
app.setPath('userData',dir);app.setPath('sessionData',dir);
const live=require('../src/main/liveService');
app.whenReady().then(async()=>{
 const ss=session.fromPartition('status-qa');
 await ss.setProxy({mode:'system'});ss.setUserAgent(live.CHROME_UA);
 const input=['25034104','@NASA','6'];
 const summary=await Promise.all(input.map(async raw=>{
   const room=live.parseRoomInput(raw);const started=Date.now();
   const st=await live.fetchRoomStatus(ss,room);
   return {platform:room.platform,input:raw,elapsed:Date.now()-started,state:st.state,error:st.error||'',titleRetrieved:!!st.title,streamerRetrieved:!!st.streamer};
 }));
 console.log(JSON.stringify(summary));
 const out=path.resolve(__dirname,'../../reports/milk-green','v'+require('../package.json').version);
 fs.mkdirSync(out,{recursive:true});
 fs.writeFileSync(path.join(out,'public-status.json'),JSON.stringify({checkedAt:new Date(),summary},null,2));
 app.exit(0);
}).catch(()=>{console.log('metadata check failed');app.exit(1)});
