const {ipcRenderer}=require('electron');
const byId=id=>document.getElementById(id);
window.addEventListener('DOMContentLoaded',()=>{
  for (const action of ['check','retry']) byId(action).onclick=()=>ipcRenderer.send('login:action',action);
  ipcRenderer.on('login:view',(_event,{host,issue,busy,state,checked})=>{
    byId('host').textContent=host||(issue?'连接失败':'连接中…');
    byId('check').disabled=busy;
    byId('check').textContent=busy?'检测中…':'检测登录';
    const tip='请在下方完成登录。平台确认后，此窗口会自动关闭，正在播放的 B 站直播间将同步登录状态。';
    const message=checked && !busy ? (state==='unknown'?'暂时无法核实登录，请检查网络后再检测。':'尚未完成登录。') : '';
    byId('hint').textContent=issue||message||tip;
    byId('hint').classList.toggle('warn',!!issue||!!message);
  });
});
