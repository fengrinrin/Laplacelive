// Create one shareable, offline HTML comparison from paired, local measurements.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]||'reports/paired');
const num=x=>Number(x.toFixed(3)).toString();
const median=a=>{
  const v=a.slice().sort((a,b)=>a-b);
  return (v[(v.length-1)>>1]+v[v.length>>1])/2;
};
const ui={
  nineRooms:'9 间收藏 · 开播状态变化',
  firstDrawMs:'从 9 间切换到 1,000 间',
  roomChange:'开播优先 · 一个房间开播',
  visibleNameSort:'名称排序 · 屏内首行开播或下播',
  nameSort:'名称排序 · 屏外房间开播',
  railResize:'头像栏 · 调整界面宽度',
  railSelect:'头像栏 · 切换一个播放窗口',
  chatAppend:'消息面板 · 180 行后追加一行',
  listeningVolume:'跟随主听 · 音量变动后的界面更新',
  settingsRoundTrip:'保存设置 · 含跨进程往返及写盘'
};
const disk={
  'unchanged workspace':'画布未变化 · 重复保存',
  'changed workspace':'更改音量并写盘',
  'changed window bounds':'调整窗口并写盘',
  'one room title':'更改一个房间标题并写盘',
  'one scene name':'更改一个场景名称并写盘'
};
function readEdition(dir,title){
  const get=name=>JSON.parse(fs.readFileSync(path.join(root,dir,name+'.json'),'utf8').replace(/^\uFEFF/,''));
  const ids=fs.readdirSync(path.join(root,dir)).filter(f=>/^baseline-\d+\.json$/.test(f)).map(f=>f.match(/\d+/)[0]).sort();
  assert(ids.length);
  const labels=['baseline','candidate'];
  const runs=labels.map(label=>ids.map(id=>get(label+'-'+id)));
  const store=get('store'),pre=get('preload');
  const notes=[];
  const row=(name,values)=>{
    const [a,b]=values.map(median);
    assert(Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>=0);
    const ratio=a&&b?(a/b).toFixed(1)+'×':'—';
    if(values[0].length>1)notes.push('<tr><td>'+name+'</td>'+values.map(v=>'<td>'+v.map(num).join(' / ')+'</td>').join('')+'</tr>');
    return '<tr><td>'+name+'</td><td>'+num(a)+'</td><td>'+num(b)+'</td><td><strong>'+ratio+'</strong></td><td class="bar"><div><i style="width:'+Math.min(100,b/a*100).toFixed(3)+'%"></i></div></td></tr>';
  };
  const group=title=>'<tr><th colspan="5">'+title+'</th></tr>';
  let html='<section id="'+dir+'"><h2>'+title+'</h2><p>界面 '+ids.length+' 轮 · 存储 '+Number(store.samples)+' 次 · 弹幕 '+Number(pre[0].rounds)+' 批</p>';
  html+='<div class="cards">';
  for(const [key,name] of Object.entries({cardCount:'1,000 间收藏的常驻卡片',railCount:'展开头像栏的常驻按钮',resizeButtons:'一次调整新增的按钮',chatRowsAdded:'一条消息新增的行'})){
    html+='<article>'+name+'<b>'+runs.map(r=>num(median(r.map(x=>x[key])))).join(' → ')+'</b></article>';
  }
  html+='</div><div class="wrap"><table><thead><tr><td>工作负载</td><td>基线 · ms</td><td>待测版 · ms</td><td>加速比</td><td class="bar">剩余耗时</td></tr></thead><tbody>';
  html+=group('界面与交互　/　除首行外，房间库含 1,000 间收藏');
  for(const [key,name] of Object.entries(ui)){
    html+=row(name,runs.map(arr=>arr.map(r=>r[key].medianMs??r[key])));
  }
  html+=group('本地存储　/　2,000 间收藏 · 60 个九宫格场景 · 9 路画布');
  for(const [key,name] of Object.entries(disk)){
    html+=row(name,labels.map(label=>[store[label][key]]));
  }
  html+=group('弹幕处理　/　每批模拟 500 条 YouTube 聊天消息');
  for(const words of [0,100]){
    const rows=labels.map(label=>pre.find(d=>d.label===label&&d.words===words));
    assert.equal(rows[0].shown,rows[1].shown);
    html+=row(words+' 个屏蔽词 · 两版均显示 '+Number(rows[0].shown)+' 条',rows.map(r=>[r.medianMs]));
  }
  html+='</tbody></table></div>';
  if(notes.length)html+='<details><summary>展开每轮界面测量值（毫秒）</summary><div class="wrap"><table><thead><tr><td>项目</td><td>基线</td><td>待测版</td></tr></thead><tbody>'+notes.join('')+'</tbody></table></div></details>';
  return html+'</section>';
}
const editions=[['pure','纯净版'],['milk-green','明前奶绿版']].filter(([dir])=>fs.existsSync(path.join(root,dir,'preload.json')));
assert(editions.length,'Pass a folder containing the benchmark reports.');
const style=`
*{box-sizing:border-box}html{background:#f5f3ec;color:#233e33;font:16px/1.6 "Segoe UI","Microsoft YaHei",sans-serif}
body{margin:0 auto;max-width:1040px;padding:42px 4vw 80px}
header{border-top:4px solid #285742;padding-top:20px}small,nav,a,summary{color:#326147;font-weight:650}small{letter-spacing:.15em}
h1,h2{font-family:Georgia,"Microsoft YaHei",serif;font-weight:600;margin:.4em 0}h1{font-size:clamp(28px,5vw,45px);letter-spacing:-.04em}
h2{margin-top:32px;font-size:26px}section p{margin-top:-5px;color:#6b796b;font-size:14px}
nav{display:flex;gap:24px;flex-wrap:wrap}a{text-underline-offset:5px}
.cards{display:grid;gap:10px;grid-template-columns:repeat(4,1fr);margin:22px 0}
article{background:#e3ebdb;border-radius:12px;padding:14px;font-size:13px}b{display:block;font-size:22px;margin-top:6px}
.wrap{overflow-x:auto;border-radius:14px}table{background:#fffefa;border-collapse:collapse;width:100%;font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
th,td{padding:10px 14px;text-align:right;white-space:nowrap;border-bottom:1px solid #ebe9df}
th,td:first-child{text-align:left}th{background:#e9e8de;font-size:13px}thead{background:#254e3e;color:white}
strong{color:#21764a}td.bar{min-width:110px}.bar div{height:8px;background:#e5e2d9;border-radius:3px}
i{display:block;height:100%;background:#418461;border-radius:3px}details{margin-top:14px}summary{cursor:pointer}
details .wrap{margin-top:12px}footer{margin-top:32px;border-top:1px solid #d3d8ca;font-size:14px}
@media(max-width:730px){body{padding-top:18px}.cards{grid-template-columns:repeat(2,1fr)}td,th{padding:8px}.bar{display:none}}
`;
const header=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LaplaceLive · 性能实测</title><style>${style}</style><body><header><small>LAPLACELIVE　/　WINDOWS X64</small><h1>版本性能对照</h1>
<p>表内是单项耗时，越低越好。加速比按基线耗时除以待测版耗时计算。绿色条表示待测版耗时比例，各行以本行基线为基准。</p>
<nav>${editions.map(([id,name])=>'<a href="#'+id+'">'+name+'</a>').join('')}<a href="#method">测试方法</a></nav></header>`;
const footer=`<footer id="method"><h2>如何看这些数字</h2>
<p>每轮分别启动一个隔离的 Electron 隐藏窗口，拦截外网请求，交错执行基线与待测版。使用模拟房间和聊天消息，统计脚本、样式计算及同步布局耗时。各轮先取样本中位数，再取各轮中位数。切换房间库每轮只测首次绘制。界面刷新和浏览器绘制到显示器是两个环节，数据不包含屏幕呈现延迟。</p>
<p>名称排序的屏外样本保持名称不变，目标在当前视区之外，每个样本连续刷新 4 次后取平均耗时。亚毫秒测量受时钟精度影响。屏内样本则切换第一行的开播状态。头像栏测量改变根容器宽度后派发窗口事件。消息面板在数据入队后立即触发相同刷新函数，排除 180 毫秒批处理等待。主听测试只测界面响应。</p>
<p>存储测试使用独立临时文件，预热 3 次，验证主文件和备份逐字节一致。画布未变化时无需写入，其他四项均写盘。弹幕测试使用真实 Chromium 布局，1920 × 1080，预热 4 批。不同电脑和负载下结果会变化。表格没有测视频解码、网络延迟或整机性能。</p></footer></body></html>`;
fs.writeFileSync(path.join(root,'index.html'),header+editions.map(v=>readEdition(...v)).join('')+footer);
