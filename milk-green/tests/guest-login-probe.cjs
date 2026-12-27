// Anonymous compatibility check. Only form readiness leaves the isolated Bilibili page.
module.exports=async function checkLanding({remote,child,bili,until,assert}){
  const host='passport.bilibili.com';
  const ready="!!document.querySelector('.login-pwd,.bili-mini-login,.login-scan,.login-box,.login-part')";
  await until('official page',async()=>{
    if(!remote.getURL().startsWith('https://'+host+'/'))return false;
    bili.redirect=true;
    return bili.form=await remote.executeJavaScript(ready).catch(()=>false);
  });
  bili.bar=await child.webContents.executeJavaScript('document.getElementById("host").textContent==="'+host+'" && document.querySelector("#hint").scrollHeight<36');
  assert.ok(bili.bar);
};
