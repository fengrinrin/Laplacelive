#!/usr/bin/env node
// Node 22+. Inspect a checkout and/or EXPANDED archives, never execute their code.
// node tools/privacy-scan.cjs [--runtime path-to-electron-dist] [directory ...]
// This heuristic review cannot prove the absence of personal data.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const roots=process.argv.slice(2);
let runtime;
if(roots[0]==='--runtime'){
  roots.shift();
  runtime=roots.shift();
  if(!runtime||!fs.existsSync(path.join(runtime,'electron.exe'))||!fs.existsSync(path.join(runtime,'LICENSES.chromium.html'))){
    console.error('Expected the original Windows Electron dist directory');
    process.exit(2);
  }
}
const ignore = new Set(['.git', 'node_modules', 'reports', 'dist']);
const local = [os.userInfo().username, os.hostname(), os.homedir(), process.env.USERPROFILE,
  process.env.LOCALAPPDATA, process.env.APPDATA, process.env.TEMP, process.cwd(), __dirname]
  .filter(s => s && s.length > 3 && !/^(root|admin|user|users|runner|localhost|developer|guest|build|test|system|administrator|default|public|\/tmp)$/i.test(s));
const markers = [...new Set(local.flatMap(v => [v,v.replaceAll('\\','/'),v.replaceAll('\\','\\\\')]))];
const machine = markers.map(m => new RegExp('(?<![\\p{L}\\p{N}_-])'+m.replace(/[.*+?^$()|{}[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}_-])','iu'));
const rules = [
  ['absolute-path', /(?:^|[^\w])(?:[a-z]:[\\/](?!\/)|\/(?:Users|home|mnt|Volumes|private\/var|var\/folders)\/)[^\s"'<>\])]+/i],
  ['network-share', /(?:^|[\s"'(])\\\\[a-z0-9.-]+\\(?:users|home|projects?|downloads?|desktop|[a-z]\$)\\/i],
  ['private-network', /(?:^|[^\w.])(?:192\.168\.\d+|10\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+)\.\d{1,3}\b/],
  ['private-host', /(?:https?|socks[45]?):\/\/[\w.-]+\.(?:lan|local|home|corp|intranet|internal)(?=[/:\s"'?#]|$)/i],
  ['fixed-local-port', /\b(?:localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{1,4}\b/i],
  ['url-credentials', /(?:https?|socks[45]?|ssh|ftp):\/\/[^/\s"'@]{1,128}:[^/\s"'@]{1,192}@/i],
  ['account-email', /(?:^|[^\w.+-])[\w.+-]+@(?:gmail|outlook|icloud|hotmail|yahoo|qq|163|126|protonmail|foxmail)\.[a-z]{2,8}\b/i],
  ['private-key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
  ['access-token', /\b(?:gh[pousr]_[a-zA-Z0-9]{32,}|github_pat_[A-Za-z0-9_]{60,}|xox[a-z]-[a-zA-Z0-9-]{18,}|AKIA[A-Z0-9]{16}|sk-[\w-]{28,}|AIza[0-9A-Za-z_-]{35})\b/],
  ['credential-value', /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|sessdata|bili_jct|authorization|sessionid|sapisid|cookie|auth[_-]?token)\b['"]?\s*[:=]\s*['"](?:Bearer\s+)?[^\s'"]{12,}['"]/i],
  ['session-value', /(?:\bBearer\s+[a-z0-9._~-]{20,}|\b(?:sessdata|bili_jct|sapisid|__Secure-3PSID)=[\w%./+-]{15,})/i],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{16,}/],
  ['windows-user-id', /\bS-1-5-21-(?:\d{5,}-){3}\d{2,}\b/]
];
const userFiles = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|\.ssh|\.vscode|\.idea|\.DS_Store|Thumbs\.db|desktop\.ini|Cookies(?:-journal)?|Login Data|Local State|User Data|Local Storage|Session Storage|Cache|IndexedDB|Network|Partitions|Web Data|History|Preferences|Crashpad|livewall-data\.json.*|livewall-backup-.*|id_(?:rsa|ed25519).*|[^/]*\.(?:lnk|log|pdb|bak|tmp|sqlite3?|dmp|pem|p12|pfx|key|har|crx|asar|zip|7z|rar))$/i;
const userContent = /\.(?:js|mjs|cjs|ts|tsx|json|xml|svg|ini|cs|cpp|html?|txt|md|rst|yml|yaml|ps1|sh|bat|cmd|vbs|css|lock|toml|map|sql|conf|env|properties)$/i;
const names = /^(?:LICENSE(?:S\.chromium\.html)?|COPYING|NOTICE|version|\.gitignore|\.gitattributes|\.editorconfig|Dockerfile)$/i;
const image = /\.(?:png|webp|jpe?g)$/i;
const binaries = /\.(?:exe|dll|bin|pak|dat|node)$/i;
function match(value) {
  const codes = [];
  if(machine.some(r=>r.test(value)))codes.push('machine-identifier');
  for(const [code,r] of rules)if(r.test(value))codes.push(code);
  return codes;
}
function audit(root) {
  const result={files:0,bytes:0,images:0,embeddedImages:0,provenance:0,binaries:0,upstreamHomeReferences:0,upstreamNotices:0,upstreamBinaries:0,findings:[]};
  function check(file,name) {
    const issues=new Set(match(name));
    const safe=issues.size || /[\x00-\x1f@]/.test(name)?'[redacted path]':name;
    const record=code=>issues.add(code);
    try {
      const s=fs.lstatSync(file);
      if(userFiles.test(path.basename(name)))record('profile-or-build-artifact');
      if(s.isSymbolicLink())record('symbolic-link');
      else if(s.isDirectory()){
        if(!issues.size)for(const entry of fs.readdirSync(file).sort()){
          if(!ignore.has(entry.toLowerCase()))check(path.join(file,entry),name?name+'/'+entry:entry);
        }
      }else if(s.isFile()){
        result.files++;result.bytes+=s.size;
        if(!issues.size){
          if(image.test(file))inspectImage(fs.readFileSync(file),record);
          else if(binaries.test(file)){
            const original=runtime && path.join(runtime,name);
            if(original && fs.existsSync(original) && s.size<=64*1024*1024 && fs.readFileSync(file).equals(fs.readFileSync(original))){
              result.binaries++;
              result.upstreamBinaries++;
            }else binaryScan(file,record);
          }
          else if(runtime && path.basename(file)==='LICENSES.chromium.html' && fs.readFileSync(file).equals(fs.readFileSync(path.join(runtime,'LICENSES.chromium.html'))))result.upstreamNotices++;
          else if((userContent.test(file)||names.test(path.basename(name)))&&s.size<=32*1024*1024){
            const buf=fs.readFileSync(file);
            const text=buf.toString(buf[0]===255&&buf[1]===254?'utf16le':'utf8');
            for(const code of match(text))record(code);
            for(const hit of text.matchAll(/data:image\/(?:png|jpeg|webp);base64,([a-z0-9+/]{40,}={0,2})/ig)){
              result.embeddedImages++;
              inspectImage(Buffer.from(hit[1],'base64'),record);
            }
          }else record('unreviewed-type-or-size');
        }
      }else record('unexpected-entry');
    }catch{record('read-error')}
    if(issues.size)result.findings.push({file:safe,issues:[...issues]});
  }
  function inspectImage(b,record) {
    result.images++;
    const inspect=bytes=>{for(const code of match(bytes.toString('latin1')+'\n'+bytes.toString('utf8')))record(code)};
    if(b.toString('latin1',1,4)==='PNG'){
      let end=false,offset=8;
      while(offset+12<=b.length){
        const len=b.readUInt32BE(offset),type=b.toString('ascii',offset+4,offset+8);
        offset+=12+len;
        if(offset>b.length)break;
        if(type==='IEND'){end=true;break}
        if(type==='caBX')result.provenance++;
        if(['tEXt','zTXt','iTXt','eXIf','tIME'].includes(type))record('review-image-metadata');
        if(!['IDAT','PLTE','iCCP'].includes(type))inspect(b.subarray(offset-len-4,offset-4));
      }
      if(!end||offset!==b.length)record('image-trailing-or-malformed');
    }else if(b.toString('ascii',8,12)==='WEBP'){
      if(b.readUInt32LE(4)+8!==b.length)record('image-trailing-or-malformed');
      for(let i=12;i+8<=b.length;){
        const type=b.toString('ascii',i,i+4),n=b.readUInt32LE(i+4);
        if(type==='EXIF'||type==='XMP '){record('review-image-metadata');inspect(b.subarray(i+8,i+8+n))}
        i+=8+n+(n%2);
      }
    }else if(b[0]===255&&b[1]===216){
      if(/Exif\x00\x00|xap\/1\.0/.test(b.toString('latin1')))record('review-image-metadata');
      inspect(b);
    }else record('unknown-image');
  }
  function binaryScan(file,record) {
    result.binaries++;
    const fd=fs.openSync(file,'r');
    let upstream;
    try {
      // An unmodified Electron distribution embeds build-system paths.
      // Exempt only the exact same string at the exact same byte offset.
      if(runtime && /^LaplaceLive(?:-[a-z]+)?\.exe$/i.test(path.basename(file)))upstream=fs.openSync(path.join(runtime,'electron.exe'),'r');
      const page=Buffer.alloc(4*1024*1024+2048);
      let n,carry=0,offset=0;
      while((n=fs.readSync(fd,page,carry,page.length-carry,null))>0){
        const bytes=page.subarray(0,carry+n);
        for(const [enc,width,shift] of [['latin1',1,0],['utf16le',2,0],['utf16le',2,1]]){
          const data=bytes.toString(enc,shift);
          for(const hit of data.matchAll(/(?:\b[a-z]:[\\/]users[\\/]|\/(?:home|Users)\/)[\w.-]+[\\/]/ig)){
            const start=hit.index*width+shift;
            if(start+hit[0].length*width<=carry)continue;
            const compare=Buffer.alloc(hit[0].length*width);
            if(upstream!==undefined && fs.readSync(upstream,compare,0,compare.length,offset+start)===compare.length &&
              bytes.subarray(start,start+compare.length).equals(compare))result.upstreamHomeReferences++;
            else record('binary-home-path');
          }
          if(markers.some((m,i)=>data.includes(m)&&machine[i].test(data)))record('machine-identifier');
          if(data.includes('PRIVATE KEY-----') || /\b(?:gh[pousr]_[a-zA-Z0-9]{32,}|github_pat_[A-Za-z0-9_]{60,})\b/.test(data))record('binary-secret-marker');
          if(offset===0 && bytes.length<1024*1024 && /\.(?:exe|dll|node)$/i.test(file)){
            for(const code of match(data))record(code);
          }
        }
        if(n<=2048)break;
        carry=2048;offset+=bytes.length-carry;bytes.copy(page,0,bytes.length-carry);
      }
    } finally {
      if(upstream!==undefined)fs.closeSync(upstream);
      fs.closeSync(fd);
    }
  }
  check(path.resolve(root),'');
  if(!result.files)result.findings.push({file:'',issues:['empty-root']});
  return result;
}
const results=(roots.length?roots:['.']).map(audit);
console.log(JSON.stringify(results,null,2));
if(results.some(r=>r.findings.length))process.exitCode=1;

