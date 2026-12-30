# LaplaceLive 性能复测

本页以 [V1.0](https://github.com/fengrinrin/Laplacelive/releases/tag/V1.0) 与 [V1.1](https://github.com/fengrinrin/Laplacelive/releases/tag/V1.1) 为例，比较相同主题的两个版本。测试仅加载可信的本地构建，房间和聊天数据由脚本生成，不需要账号。

## 测量方法

原版为 V1.0 Windows x64 发布包，源码基线为 7763878bf932050a95f087fd7f77c57a647eda56481825a5bc870805ae09727a。对照组与实验组加载各自的 resources/app，使用同一个已固定版本的 Electron 45.8.2，独立临时目录，离线生成测试内容。在 Windows x64、PowerShell 7 和 Node.js 24 下运行。

- 房间库在 1440 × 860 窗口中先测 9 间，再换成 1,000 间。按名称排序时分开测首行状态变化与视区外状态变化。后者只改状态，名称、顺序和屏内内容保持不变。
- 各轮先取样本中位数，再取三轮中位数。按原版、优化版交替执行，第二轮交换先后顺序。单轮屏外更新分 9 组，每组连续刷新 4 次后取平均。计时包含同步布局，亚毫秒计时和由此得到的倍数受时钟精度影响。
- 聊天面板已满 180 行，向队列加入一条消息，再通过筛选控件触发同步刷新。独立验证自然定时刷新、过期消息、关闭再打开、主听切换、改名和付费消息。弹幕批处理另用 1920 × 1080 的 Chromium 窗口和 500 条模拟消息，屏蔽词数量分别为 0 和 100。
- 本地存储使用 2,000 个房间、60 个九宫格场景和 9 路画布。预热 3 次后取 15 次中位数。重复保存相同画布无需写盘，其他变更均写盘。主文件和备份分别与原版逐字节比较。

## 如何复测

在工作区根目录运行下列 PowerShell 命令。每个版本需要已有的本地 Electron 运行时。将两个版本分别解压到 `dist/V1.0/` 和 `dist/V1.1/` 下，保留 ZIP 内的完整目录结构。也可直接指定已构建的项目源码目录。使用全新的报告目录，方便保留前后证据。

```powershell
$out = Join-Path 'reports' ('comparison-' + (Get-Date -Format yyyyMMdd-HHmmss))
foreach ($ed in 'pure','milk-green') {
    $label = if ($ed -eq 'pure') {'Pure'} else {'MilkGreen'}
    $name = "LaplaceLive-$label"
    & ./tools/benchmark-windows.ps1 -Edition $ed -Rounds 3 -ReportDirectory $out -Baseline "./dist/V1.0/$name-V1.0" -Candidate "./dist/V1.1/$name-V1.1"
}
node ./tools/compare-benchmark.cjs $out
```

用浏览器打开新报告目录的 index.html 可以查看两版、每轮结果和计算方法。各 JSON 同时记录原始中位数、刷新样本数或分组大小。生产程序不会运行基准脚本。

## 如何解读

优先查看与实际使用规模相近的样本。名称排序下的屏外状态更新和相同画布的重复保存可以省去很多工作，不能据此推断整机速度。涉及写盘、可见内容变化的样本单独列出。基准不衡量网络延迟、解码帧率或长时间多路实播的 GPU 占用。
