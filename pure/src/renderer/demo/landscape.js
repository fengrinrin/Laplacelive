// The entire sample reel is painted locally. Cache the detailed landscape and animate only the foreground.
export const titles=['雾屿初晴','霓虹海岸','琥珀沙丘','极光来信','松间薄暮','星港夜航','日落以西','极地深蓝','远山有光'];
const palettes=[
 ['#0a3447','#229886','#97edd1','#ffeeb2','#6daf9f','#388e84','#176775','#124755','#0b2b3a','#061a26'],
 ['#25185a','#7742b4','#ef70b0','#ffab79','#a464a9','#8053a1','#593a89','#372861','#211c49','#0f112e'],
 ['#7d4062','#e7775f','#ffb352','#ffe399','#dc8044','#cc633a','#a14334','#763247','#45203c','#291635'],
 ['#070e31','#163c77','#217a99','#76fcdc','#4081b0','#255685','#1c3c68','#102448','#0a1832','#050e24']
];
const TAU=Math.PI*2;
function noise(seed) {return ()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296}
export function paint(canvas,index=1,animated=false){
 const c=canvas.getContext('2d',{alpha:false}), w=canvas.width,h=canvas.height;
 const id=(index-1)%4,p=palettes[id],rnd=noise(157*index+57);
 const base=document.createElement('canvas');base.width=w;base.height=h;
 const g=base.getContext('2d',{alpha:false});
 g.scale(w/960,h/540);
 function gradient(y,y2,...colors){
   const v=g.createLinearGradient(0,y,0,y2);colors.forEach((col,i)=>v.addColorStop(i/(colors.length-1),col));return v;
 }
 function box(x,y,b,d,col){g.fillStyle=col;g.fillRect(x,y,b,d)}
 function orb(x,y,r,col){g.fillStyle=col;g.beginPath();g.arc(x,y,r,0,TAU);g.fill()}
 function glow(x,y,r,col){const v=g.createRadialGradient(x,y,0,x,y,r);v.addColorStop(0,col);v.addColorStop(1,col.slice(0,7)+'00');orb(x,y,r,v)}
 function poly(coords,col){g.beginPath();coords.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();g.fillStyle=col;g.fill()}
 box(0,0,960,540,gradient(0,330,...p.slice(0,4)));
 const sx=[596,673,313,351][id],sy=[187,182,172,132][id];
 glow(sx,sy,300,id===3?'#73ffe835':'#ffe4a679');
 for(let i=0;i<430;i++)orb(rnd()*960,Math.pow(rnd(),1.4)*200,rnd()**4*1.7+.3,'rgba(255,255,255,'+rnd()*.8+')');
 if(id===3){
   g.globalCompositeOperation='screen';
   for(let i=-10;i<972;i++){
     const y=124+Math.sin(i/110)*55+Math.sin(i/64)*24;
     const f=.52+.48*Math.cos(i/43);g.globalAlpha=(.19+.21*f)*(.65+.35*rnd());
     box(i,y-225,1.15,242,gradient(y-220,y+10,'#00febc00','#00febc55','#28ffb3','#12daec00'));
   }
   g.globalCompositeOperation='source-over';g.globalAlpha=1;
 }
 const radius=[60,90,76,31][id];
 glow(sx,sy,142,'#fff1a677');orb(sx,sy,radius,gradient(sy-radius,sy+radius,'#ffffdf',id===1?'#fd7c76':'#ffe39e'));
 if(id===1)for(let i=0;i<11;i++)box(sx-radius,sy+10+i*7,2*radius,1+i*.38,p[2]);
 for(let i=0;i<62;i++){
   const x=rnd()*1180-110,y=90+rnd()*195,len=26+rnd()*230;
   poly([[x-len/2,y],[x,y-rnd()*4],[x+len/2,y],[x+5,y+1]],'#ffebc226');
 }
 function pine(x,y,H,col){
   box(x-H*.014,y-H,H*.028,H,col);
   for(let j=0;j<9;j++){
     const yy=y-H+H*j*.09,span=(.04+j*.013)*H;
     poly([[x,yy-H*.12],[x-span*(.6+rnd()*.5),yy+H*.12],[x,yy+H*.065],[x+span*(.6+rnd()*.5),yy+H*.105]],col);
   }
 }
 function ridge(row,y,amp,col,trees=false){
   const pts=[],phase=rnd()*20;
   for(let x=0;x<=970;x+=2){
     let yy=y+amp*(.45*Math.sin(x/151+phase)+.24*Math.sin(x/77+row)+.22*Math.sin(x/42+phase));
     if(id!==2)yy+=amp*(.11*Math.sin(x/23+row)+.04*Math.sin(x/6)+.024*Math.sin(x/3)+rnd()*.035);
     if(row>2)yy+=amp*(.6-Math.abs(x-506)/328);
     pts.push([x,yy]); if(trees && rnd()<.45)pine(x,yy+5,6+rnd()**2*row*6,col);
   }
   poly([[0,540],...pts,[970,540]],col);
 }
 ridge(0,238,52,p[4]);ridge(1,265,69,p[5]);ridge(2,310,75,p[6],id===0);
 if(id===1){
   for(let j=0;j<3;j++)for(let x=-2;x<960;){
     const ww=rnd()*40+14,y=140+rnd()*120+j*46+Math.sin(x/71)*41+Math.max(0,145-Math.abs(x-sx)*.76);
     const col=p[6+j];box(x,y,ww,370-y,col);box(x+ww*.2,y-6,ww*.58,9,col);
     box(x+ww*.68,y-34,1,36,col);orb(x+ww*.68,y-34,1.1,'#ff7a7c');
     for(let dy=y+9;dy<350;dy+=8)for(let xx=x+4;xx<x+ww-2;xx+=6)if(rnd()>.62)box(xx,dy,3,2,rnd()>.42?'#ffaf87a8':'#79e8ff97');
     if(rnd()>.6)box(x,y+6,2,52,'#ef61b5');
     x+=ww+2;
   }
 }
 if(id!==2){
   box(0,351,960,189,gradient(351,535,p[3],p[5],p[8]));
   for(let i=0;i<2000;i++){
     const x=rnd()*960,y=rnd()*190;
     box(x,351+y,rnd()*y*.24+4,.5+rnd()*1.9,Math.abs(x-sx)<rnd()*(24+y*.38)?'#ffedb976':p[6]+'48');
   }
 }else{ridge(3,363,84,p[7]);ridge(4,389,89,p[6]);}
 ridge(5,446,116,p[8],id===0||id===3);ridge(6,525,118,p[9],id===0||id===3);
 if(id===0||id===3)for(let i=0;i<26;i++)pine(rnd()*196,539,65+rnd()*135,p[9]);
 if(id===0){
   // Lookout tower and beacon.
   const x=187,y=407;
   poly([[x-7,y],[x-13,y+78],[x+13,y+78],[x+7,y]],p[9]);box(x-13,y-12,26,10,'#fff6be');
   box(x-17,y-15,34,4,p[9]);box(x-16,y-3,32,5,p[9]);
   poly([[x-16,y-15],[x,y-27],[x+16,y-15]],p[9]);box(x-1,y-36,2,14,p[9]);glow(x,y-7,36,'#ffe19fbd');
 }
 if(id===2){
   for(const [x,y,r] of [[687,143,35],[782,206,16],[602,235,10]]){
     orb(x,y,r,p[8]);orb(x-r*.2,y-r*.1,r*.83,'#ffbf62');orb(x+r*.15,y-r*.09,r*.69,p[7]);
     poly([[x-r*.77,y+r*.63],[x-3,y+r*1.32],[x+3,y+r*1.32],[x+r*.77,y+r*.63]],p[8]);box(x-3,y+r*1.39,7,5,p[9]);
   }
 }
 const pixels=g.getImageData(0,0,w,h),data=pixels.data;
 for(let i=0;i<data.length;i+=4){const v=(rnd()-.5)*12;data[i]+=v;data[i+1]+=v;data[i+2]+=v}
 g.putImageData(pixels,0,0);
 const draw=t=>{
   c.drawImage(base,0,0);c.save();c.scale(w/960,h/540);
   if(id===3){
     for(let i=1;i<95;i++){const xx=(i*97+9*Math.sin(t+i))%960,yy=(i*73+t*(9+i%10))%540;c.fillStyle='#e2ffff99';c.fillRect(xx,yy,1+i%3,1+i%3)}
   }else{
     for(let i=0;i<8;i++){
       const x=((905+i*653-t*(11+i%3)*1.6)%1060+1060)%1060-50,y=126+Math.sin(i*1.8+t*.6)*17+i*8;
       const k=4+3*Math.sin(t*3+i);
       c.strokeStyle=p[8];c.lineWidth=1.9;c.beginPath();c.moveTo(x-8,y-k);c.quadraticCurveTo(x-3,y-k,x,y);c.quadraticCurveTo(x+3,y-k,x+8,y-k*.8);c.stroke();
     }
   }
   c.restore();
 };
 draw(0);if(animated)setInterval(()=>draw(performance.now()/1000),1000/18);
}
