# LaplaceLive Pure 开发和发版

使用 Windows x64、Node.js 24 和 npm。桌面运行时锁定为 Electron 45.8.2。打包时使用源码和内置素材，避免把个人配置和登录数据复制到发行目录。

## 本地构建

以下 PowerShell 命令在仓库的 `pure/` 目录运行。首次获取 Electron 运行时需要网络或本地缓存。

```powershell
npm ci
npx --no-install install-electron
npm test
npm run test:theme
npm run smoke
npm start
```

关闭开发窗口后运行打包和校验。脚本按文件清单复制资源，在仓库根目录的 `dist/V1.1/` 下生成应用目录和 ZIP 文件。已存在同名构建时指定新的 TargetName，两条命令用同一个名称。

```powershell
.\tools\package.ps1
.\tools\verify-release.ps1
```

校验脚本会在仓库根目录的 `reports/pure/v1.1.0/` 下创建独立解压目录，再对比 SHA-256 并运行便携版自检。下列检查在隔离的 Chromium 配置中运行，不依赖个人账户。主题测试覆盖系统缩放和 100% 缩放。

```powershell
$release = (Get-Content -Raw -Encoding UTF8 ..\reports\pure\v1.1.0\release-verification.json | ConvertFrom-Json).extractedTo
foreach ($test in 'pure','appearance','following','yt-extension','auth','browser','reconnect') {
    & .\node_modules\.bin\electron.cmd "tests/$test-smoke.cjs" "--package-dir=$release"
    if ($LASTEXITCODE -ne 0) { throw "检查未通过 $test" }
}
& .\node_modules\.bin\electron.cmd tests/pure-smoke.cjs "--package-dir=$release" --standard-scale
& .\node_modules\.bin\electron.cmd tests/smoke.cjs "--package-dir=$release"
node tests/restart-smoke.cjs ..\dist\V1.1\LaplaceLive-Pure-V1.1 $release
```

## 辅助程序和素材

- `src/main/PlaceBrowser.exe` 是浏览器分屏定位助手，C# 源码存放在 `tools/PlaceBrowser.cs`。打包时自动调用 Windows 的 .NET Framework C# 编译器构建。仓库不包含已编译的 EXE。要在开发环境使用浏览器分屏，可先执行下方第一条命令。
- `tools/landscapes.cjs` 使用本地画布生成四张风景背景，`tools/pure-icon.ps1` 生成启动图标和单色标记。重新生成会更新本地同名素材。
- 修改 `youtube-follow/` 后，首选运行插件和关注页两组检查，再打包核对程序内和发行目录的两份副本。

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /optimize+ /out:src\main\PlaceBrowser.exe tools\PlaceBrowser.cs
& .\node_modules\.bin\electron.cmd tools/landscapes.cjs
pwsh -STA -File .\tools\pure-icon.ps1
```

## 可选的联网验证

`tests/guest-login-smoke.cjs` 检查 B 站游客登录表单和取消流程。`tests/continuity-smoke.cjs` 使用临时配置和独立的浏览器窗口测试公开 YouTube 直播，比较关闭测试窗口前后的播放时间、帧数及播放器标识。要求本机已安装 Edge，且能访问对应平台。这些检查不验证个人订阅列表或会员内容。

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /optimize+ /out:..\reports\pure\v1.1.0\TestBrowserContinuity.exe tools\TestBrowserContinuity.cs
& .\node_modules\.bin\electron.cmd tests/guest-login-smoke.cjs "--package-dir=$release"
& .\node_modules\.bin\electron.cmd tests/continuity-smoke.cjs "--package-dir=$release"
```

## 发布检查

代码遵循 GNU GPL v3。仓库根目录的 `LICENSE` 随发行包以 `COPYING` 的名称提供。发行包内的 `LICENSE` 来自 Electron，`LICENSES.chromium.html` 是 Chromium 组件声明。发布者应核对源码和素材的授权范围、签名状态及最终版哈希，并单独完成真实账号的订阅同步验证。

