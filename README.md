# LaplaceLive

在一块画布上同时看 B 站和 YouTube 直播。把喜欢的房间排好位置，选出想听的那一路，保存成场景，下次打开就能接着看。

[下载最新版](https://github.com/fengrinrin/Laplacelive/releases/latest) · [自定义主题](pure/README.md) · [明前奶绿主题](milk-green/README.md) · [订阅插件](pure/youtube-follow/README.md)

## 选择版本

| [纯净版 · 下载最新版](https://github.com/fengrinrin/Laplacelive/releases/latest/download/LaplaceLive-Pure.zip) | [明前奶绿版 · 下载最新版](https://github.com/fengrinrin/Laplacelive/releases/latest/download/LaplaceLive-MilkGreen.zip) |
| --- | --- |
| ![纯净版蓝湾首页](docs/pure.png) | ![明前奶绿版窗边听雨首页](docs/milk-green.png) |
| 可切换明暗和四种风景，支持本地壁纸、自选颜色、首页文字和纯色背景。 | 非官方同人主题。点击左上角手写字标可切换「窗边听雨」「晴日店长」「夜间花店」。 |
| 运行 `LaplaceLive-Pure.exe` | 运行 `LaplaceLive.exe` |

两个 ZIP 都是 **Windows x64 便携版**，可以并存。各自有独立的房间库、场景、主题和应用内登录会话。若要迁移收藏，从「设置 → 网络与备份」导出 JSON，再在另一个版本里预览和导入。导入会替换目标版本的相应数据，请先备份。

## V1.1 更新

- 房间库、关注和头像栏只渲染当前需要的内容，减少大量收藏带来的卡顿。聊天面板按新增消息更新，调音与保存画布也减少了重复处理。
- 明前奶绿版更新了工具栏、房间卡片、混音器和设置控件，并兼容系统高对比度和减少动画设置。两个版本都优化了窄窗口的布局。
- 两个下载按钮始终指向最新正式版。升级时先退出旧版，再将新包完整解压到新目录。纯净版和明前奶绿版分别沿用各自的本地配置。若浏览器扩展仍指向旧目录，请在移走旧目录前改用新包里的 <code>youtube-follow</code> 文件夹。

[更新记录](https://github.com/fengrinrin/Laplacelive/releases) · [最新版 SHA-256](https://github.com/fengrinrin/Laplacelive/releases/latest/download/SHA256SUMS.txt) · [性能测试方法](PERFORMANCE.md)

## 第一次使用

1. 在 [Releases](https://github.com/fengrinrin/Laplacelive/releases/latest) 中选择对应的 ZIP，完整解压后运行上表中的程序。不要单独移动 EXE。两个压缩包都附有可离线打开的《使用说明》和《YouTube 订阅插件安装说明》。
2. 按 **Ctrl + K**，粘贴 B 站房间号、YouTube 直播链接或 `@频道名`。也可以先点「体验四屏」，用内置动态样片试排版。
3. 从「布局」选分屏方式，拖动标题栏交换位置。主画面与主听可以分开设置。按 **Ctrl + S** 保存场景，**Ctrl + M** 全局静音，**F11** 全屏。「一键清屏」后可在提示条中撤销。

## 谁在直播

- **B 站**　在「账号」中登录，再打开「关注 → B 站关注」。点开播卡片即可观看，点星标收藏。
- **YouTube**　观看允许游客播放的公开直播无需订阅扩展。如果想导入正在直播的订阅，在 Chrome 或 Edge 的扩展管理页加载解压目录中的 `youtube-follow` 文件夹。两个版本共用同一款插件，只需安装一次。详见[插件安装与排查](pure/youtube-follow/README.md)。
- **同步范围**　在「关注 → YT 订阅」中发起同步，在浏览器订阅页加载所需内容后点击「同步到 LaplaceLive」。插件将已加载的在播卡片交给本机应用。它不会复制浏览器登录会话。会员、地区和年龄限制仍由平台决定。

## 从源码构建

Windows x64、Node.js 24、PowerShell 7 和系统 .NET Framework 4 编译器。运行便携版无需开发环境。使用完整仓库，在根目录执行所需版本的命令。

```powershell
./tools/test-windows.ps1 -Edition pure
./tools/test-windows.ps1 -Edition milk-green
```

脚本安装锁定依赖、从 C# 源码编译浏览器定位助手，运行单元测试，打包并解压校验，再用临时配置执行离线交互测试。下载依赖需要网络。已存在的同名成品不会被覆盖。输出见 `dist/` 和 `reports/`。可选的 `-Online` 参数会在临时配置中访问公开直播和游客登录页，使用独立 Edge 窗口检查播放连续性。

开发时从 `pure/` 或 `milk-green/` 运行 `npm ci`、`npx --no-install install-electron`、`npm start`。请勿提交本机配置、个人备份或测试日志。可用 `node tools/privacy-scan.cjs .` 做提交前检查。

## 发布与固定链接

两个版本在同一条 GitHub Release 内发布。运行 `./tools/prepare-release.ps1` 会核对两份验证记录、版本号、下载链接和压缩包的哈希值，并生成 `SHA256SUMS.txt`。该脚本只做本地检查。

每次将 `dist/` 下对应版本目录里的 `LaplaceLive-Pure.zip`、`LaplaceLive-MilkGreen.zip` 和 `SHA256SUMS.txt` 一起上传到草稿，核对完成后再将该版设为最新正式版。附件名区分大小写，保持不变。版本号保留在标签和解压目录中。

## 许可与说明

项目代码使用 [GPLv3](LICENSE)。角色形象、平台内容与第三方组件的权利说明见 [ASSETS.md](ASSETS.md)。本项目与直播平台及角色权利人无官方合作或背书关系。当前 Windows 程序未做代码签名，下载后可对照发行页的 SHA-256 清单校验。
