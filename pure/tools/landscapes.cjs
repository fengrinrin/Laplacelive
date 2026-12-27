// Deterministically render the four original wallpapers. Run with electron tools/landscapes.cjs.
const {app, BrowserWindow}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
app.setPath('userData',fs.mkdtempSync(path.join(require('os').tmpdir(),'pure-wallpaper-')));
function draw(index){
  const canvas=document.createElement('canvas');
  canvas.width=2560;canvas.height=1600;
  const c=canvas.getContext('2d',{willReadFrequently:true});
  c.scale(1.6,1.6);
  let seed=93652+index*91;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const {sin,cos,exp,abs,pow,floor}=Math;
  function gradient(g,colors){
    colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));return g;
  }
  function vertical(y,y2,...colors){return gradient(c.createLinearGradient(0,y,0,y2),colors)}
  function box(x,y,w,h,fill,a=1){c.globalAlpha=a;c.fillStyle=fill;c.fillRect(x,y,w,h)}
  function oval(x,y,w,h,fill,a=1){
    c.beginPath();c.ellipse(x,y,w,h,0,0,2*Math.PI);c.fillStyle=fill;c.globalAlpha=a;c.fill();
  }
  function glow(x,y,r,r2,color,a){
    c.save();c.translate(x,y);c.scale(1,r2/r);
    const g=gradient(c.createRadialGradient(0,0,0,0,0,r),[color+'ff',color+'6a',color+'15',color+'00']);
    box(-r,-r,2*r,2*r,g,a);c.restore();
  }
  function shape(points,fill,a=1){
    c.beginPath();c.moveTo(...points[0]);for(let i=1;i<points.length;i++)c.lineTo(...points[i]);
    c.closePath();c.fillStyle=fill;c.globalAlpha=a;c.fill();
  }
  function noise(){
    const values=Array.from({length:8192},()=>rand()*2-1);
    return t=>{const i=floor(t);t-=i;return values[i&8191]+(values[(i+1)&8191]-values[i&8191])*t*t*(3-2*t)};
  }
  const [zenith,sky,mid,dawn,sun,far,hill,near,edge,dark]=[
    ['#081737','#153d79','#5198d9','#ffc7b5','#fff9e6','#7d9ccd','#396caf','#214987','#112c58','#061733'],
    ['#120e30','#41247c','#a772d4','#f6abc9','#fff9ec','#ab84c2','#664bb0','#3e2c7a','#251f55','#100e2a'],
    ['#062936','#125462','#57a69e','#ffdea6','#fffae6','#81afa2','#39877f','#1a635e','#103e45','#031e29'],
    ['#38213b','#90425a','#f08762','#ffce86','#fff3c5','#cc7260','#9a4555','#612c48','#391d35','#1d1425']
  ][index];
  const xSun=[1150,1105,1090,1120][index], ySun=[337,305,380,394][index], horizon=635;
  box(0,0,1600,1000,vertical(0,624,zenith,sky,mid,dawn));
  glow(xSun,ySun+140,730,400,dawn,.65);
  glow(1330,250,400,230,mid,.22);
  // A very fine field of stars, with a few longer diffraction spikes.
  for(let i=0;i<index*70+1250;i++){
    const x=rand()*1600,y=rand()*490,r=.15+pow(rand(),6)*1.3;
    const a=(.2+rand()*.8)*pow(1-y/490,.85);
    oval(x,y,r,r,'#ffffff',a);
    if(r>1.25){glow(x,y,9,9,'#ccf5ff',a*.55);box(x-4,y-.25,8,.5,'#ebffff',a);box(x-.25,y-4,.5,8,'#ebffff',a)}
  }
  if(index===1){
    for(let i=0;i<1650;i++){
      const y=242+100*sin(i/260)+20*sin(i/84);
      box(i,y-220,1,220,vertical(y-220,y,'#528afa00','#42c1ee3e','#88ffee88'),(.45+.3*sin(i/64)+.19*rand()));
    }
  }
  glow(xSun,ySun,280,280,sun,.36);glow(xSun,ySun,112,112,sun,.5);
  const radius=[46,38,52,85][index];
  oval(xSun,ySun,radius,radius,vertical(ySun-radius,ySun+radius,sun,'#fff3df'));
  for(let i=0;i<92;i++){
    const x=rand()*1700, y=306+rand()*215;
    glow(x,y,20+rand()*270,1+rand()*8,sun,rand()*.2);
  }
  if(index!==3)for(let i=0;i<3;i++){
    const x=450+rand()*1000,y=24+rand()*180;
    shape([[x,y],[x+140,y-55],[x+.1,y+1.1]],gradient(c.createLinearGradient(x,y,x+140,y-55),['#ffffff','#ffffff00']),.65);
    glow(x,y,6,6,sun,.65);
  }
  function pine(x,y,h,fill){
    const width=h*(.084+rand()*.088);
    const sides=[[],[]];
    for(let i=0;i<14;i++){
      const t=i/14,sy=y-h+h*t*.92;
      for(let s=0;s<2;s++){
        const w=(s?1:-1)*width*(.1+t)*(.58+rand()*.5);
        sides[s].push([x+w*.48,sy],[x+w,sy+h*(.05+rand()*.04)],[x+w*.25,sy+h*.058]);
      }
    }
    shape([...sides[0],[x-h*.013,y],[x+h*.013,y],...sides[1].reverse()],fill);
  }
  function ridge(y,amplitude,slope,tone,base,trees=0,rough=1){
    const n=noise(),ys=[],points=[];
    for(let x=-4;x<=1604;x++){
      let offset=n(x/290)*.6+n(x/126)*.23;
      for(let z=1;z<90;z*=2)offset+=rough*.0028*pow(z,.91)*n(x/z+132*z);
      const Y=y+offset*amplitude-slope*pow(abs(x-xSun)/(x<xSun?825:515),1.44);
      ys[x]=Y;points.push([x,Y]);
    }
    shape([...points,[1604,1100],[-4,1100]],vertical(y-160,base,tone,tone,dawn));
    if(trees)for(let x=0;x<1600;x+=1+rand()*trees*.11)pine(x,ys[floor(x)]+3,(.18+.84*rand())*trees,tone);
  }
  const rough=index===3?.025:1;
  ridge(486,123,83,far,650,0,rough);
  ridge(547,100,84,hill,682,0,rough);
  if(index===1)for(let x=0;x<=1600;){
    const w=6+rand()*28,h=18+rand()*(42+96*exp(-((x-1320)**2)/16000));
    box(x,608-h,w,h,near,.85);
    if(h>110)box(x+w*.4,580-h,1,30,near);
    for(let p=x+3;p<x+w-1;p+=4)for(let q=614-h;q<602;q+=6)if(rand()>.71)box(p,q,1.5,1.8,sun,.7);
    x+=w+rand()*3;
  }
  ridge(590,90,81,near,698,index===2?19:0,rough);
  glow(xSun,608,680,55,dawn,.58);
  if(index!==3){
    c.save();c.beginPath();c.rect(0,horizon,1600,1000-horizon);c.clip();c.translate(0,2*horizon);c.scale(1,-1);c.globalAlpha=.88;c.drawImage(canvas,0,0,1600,1000);c.restore();
    box(0,horizon,1600,370,vertical(horizon,1000,mid+'4d',near+'cc',dark));
    glow(xSun,660,180,90,dawn,.3);glow(xSun,horizon,480,4,dawn,.85);
    for(let i=0;i<3700;i++){
      let x=rand()*1600,y=horizon+rand()*365;
      box(x,y,rand()*78,rand()*1+.25,i%2?dawn:edge,rand()*.19);
    }
    for(let i=0;i<530;i++){
      const t=pow(rand(),1.9),x=xSun+(rand()+rand()-1)*(45+140*t),y=horizon+t*324;
      box(x,y,3+rand()*32,rand()*1.4+.45,sun,(1-t)*rand()*.83);
    }
    for(const [x,y,r] of [[815,690,135],[1460,681,230],[289,723,514]]){
      oval(x,y+2,r,3,edge,.65);
      for(let q=-r;q<r;q+=2)pine(x+q,y+3,(2+rand()*22)*(1-abs(q)/r),edge);
    }
    // A sail and its reflection provide scale.
    const sx=xSun-83, sy=735;
    for(const m of [1,-1]){
      c.save();c.translate(sx,sy);c.scale(1,m);
      const alpha=m===1?1:.2;
      shape([[-27,-6],[28,-6],[17,0],[-19,0]],dark,alpha);
      shape([[3,-63],[4,-11],[24,-11]],sun,alpha*.9);
      shape([[0,-63],[0,-11],[-22,-11]],edge,alpha);
      box(-1,-68,2,64,dark,alpha);
      glow(3,-8,11,10,'#ffce6b',alpha);oval(3,-8,1.7,1.7,sun,alpha);
      c.restore();
    }
    for(let i=0;i<36;i++)box(sx+rand()*52-37,sy+rand()*45,rand()*25,.7,mid,.44);
  }else{
    ridge(659,106,14,near,1000,0,.025);
    ridge(745,160,52,edge,1220,0,.025);
    ridge(846,220,-12,dark,1410,0,.025);
  }
  if(index!==3){
    ridge(1034,110,406,edge,2050,32);
    ridge(1160,55,448,dark,2200,83);
    const trees=index===2?34:14;
    for(let i=0;i<trees;i++){
      const x=1600-rand()*(index===2?290:170);
      pine(x,1060,160+rand()*230+1.6*(x-1520),dark);
    }
  }
  // Small flock above the far shore.
  for(let i=0;i<7;i++){
    const x=xSun-100-rand()*189,y=ySun+rand()*74-3+.2*(xSun-170-x),w=rand()*8+3;
    shape([[x-w,y-w*.53],[x-w*.41,y-w*.45],[x,y],[x+w*.4,y-w*.55],[x+w,y-w*.63],[x+w*.47,y-w*.41],[x,y+w*.22],[x-w*.46,y-w*.28]],edge,.8);
  }
  const pixels=c.getImageData(0,0,canvas.width,canvas.height),data=pixels.data;
  for(let i=0;i<data.length;i+=4){
    const value=(rand()+rand()-1)*5;
    data[i]+=value;data[i+1]+=value;data[i+2]+=value;
  }
  c.putImageData(pixels,0,0);
  return canvas.toDataURL('image/webp',.93).split(',')[1];
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  await win.loadURL('data:text/html,<title>Pure</title>');
  for(const [i,name] of ['ocean','iris','forest','ember'].entries()){
    const data=await win.webContents.executeJavaScript('('+draw.toString()+')('+i+')');
    fs.writeFileSync(path.resolve(__dirname,'../src/renderer/theme/'+name+'.webp'),Buffer.from(data,'base64'));
  }
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});

