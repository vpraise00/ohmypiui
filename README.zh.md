# OhmyPiUI

[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · **简体中文**

面向编程代理 [oh-my-pi](https://github.com/can1357/oh-my-pi)(`omp`)的桌面应用。它以 `--mode rpc-ui` 运行 omp,提供类似 Claude 应用的对话界面,并把 omp 自身的功能放到界面上:按角色和按代理分配模型、多账号与用量优先级、子代理、Artifact、终端,以及代理所操作浏览器的实时画面。

- **下载**: [Windows 安装程序](https://github.com/vpraise00/ohmypiui/releases/latest/download/OhmyPiUI-Setup.exe) · [Android 应用 (APK)](https://github.com/vpraise00/ohmypiui/releases/latest/download/ompui.apk) · [全部发布版本](https://github.com/vpraise00/ohmypiui/releases)
- **网站**: <https://vpraise00.github.io/ohmypiui/>

安装程序没有代码签名,运行前 Windows SmartScreen 可能会给出警告。macOS 和 Linux 暂时没有打包版本,请按下文从源码运行。

## 功能

**对话**
- 流式回答、思考块、工具卡片,审批和提问可以就地回应。
- 代理工作时可以插话(Enter)、排队到结束后发送(Ctrl+Enter)或停止。
- `/` 命令补全,文件和图片可拖放、粘贴或用回形针按钮添加。
- 最多同时显示四个对话:排成一行(2、3 或 4 栏)或 2×2 网格。把侧边栏中的会话拖到某一栏上即可在该栏打开,拖到某一栏的左、右边缘则在旁边新开一栏;拖动栏的标题可以移动位置。
- 打开对话时显示最新消息,圆形按钮可回到最底部。

**会话与运行环境**
- 按项目列出 `~/.omp/agent/sessions` 中已有的 omp CLI 会话,可以继续工作。
- 也会列出 WSL 发行版、其他 omp 配置档以及你添加的文件夹中的会话。
- 新会话可以在这台电脑上运行,也可以在某个 WSL 发行版内运行:先选环境,再选文件夹。
- 如果你的 omp CLI 装在 WSL 里,请在 设置 › 常规 › omp 环境 中选择该发行版:应用将直接使用 CLI 的登录、模型、设置和插件,而不是 Windows 上另一份独立的存储。
- 已安装的 Windows 应用会检查新版本并自行更新:侧边栏的按钮会下载安装程序,与发布的校验和核对后重启进入新版本。
- 插件:按类别浏览并搜索 omp 市场(与 Claude Code 相同的格式)中的插件,在应用内安装、关闭、升级或移除。
- 提问与重新发送:代理的提问会以表单形式直接显示在对话中(选项、自行输入、数字、备注)。已发送的消息可以修改后从该处重新发送,在代理回答途中撤回,或从等待队列中取出。 以 LaTeX 书写的公式会渲染为公式,每个代码块都有复制按钮。

**Artifact**
- 每个会话都会注册一个 `artifact` 工具(RPC `set_host_tools`,不安装任何文件)。代理用它制作仪表盘、报告、文档和图表,并用同一个 id 再次调用来修改。
- 内置设计套件(`<script src="ompui:kit"></script>`):卡片、数值块、表格、标签页,以及折线、面积、柱状和环形图,支持浅色和深色。
- 页面可以显示项目文件夹中的图片、视频和音频;应用会把路径换成只指向这些文件的签名链接。
- 在对话旁预览,有版本历史和下载,还有一个会话消失后依然保留的库(`~/.ompui/artifacts`)。

**终端**
- 侧边面板的"终端"标签页提供真实的 Shell:PowerShell、cmd、Git Bash 或 WSL 发行版。
- 可以同时开多个;它们从对话所在的文件夹启动,关闭面板或刷新窗口后仍在运行。
- 只有这台电脑上的窗口可以打开终端,已配对的设备不能。

**代理的浏览器**
- 在这台电脑上启动的会话会得到一个由应用运行的浏览器(本机的 Chrome 或 Edge,无窗口)。代理第一次打开网页时才会启动。
- "浏览器"标签页实时显示每个页面,代理鼠标所在位置有指针,每次点击都有一个圆环。
- 开启"直接操作"后,你可以在画面上亲自点击和输入,用于登录或同意弹窗等情况。
- 可以在"浏览器"标签页关闭;关闭后会话使用 omp 自己选择的浏览器。

**模型、账号、用量**
- 按角色(`default / smol / slow / plan / commit / task …`)和按代理设置模型与 effort,可在输入框下方的栏中直接切换。
- 每个提供商支持多个账号,可设置优先级和预留比例,并登录、退出。
- 按提供商和账号显示用量与重置时间。所有账号都达到限额时,应用会等到重置后继续;已保存的限额重置只有在你逐次批准后才会使用。
- 子代理监视:哪些在运行、用的什么模型、token 和费用;可以取消或发送消息。

**设置**
- 自定义代理、MCP 服务器、插件与技能列表,以及 omp 的全部设置(omp 19.7.1 共 708 项),可搜索和编辑。
- 浅色、深色或跟随系统的主题,6 种强调色,文字大小。
- 界面语言:简体中文、English、한국어、日本語。
- 回答完成、需要确认、出错和子代理完成时的通知。

**远程与手机**
- Remote Control:用 6 位配对码连接同一网络中的其他设备,从那里操作会话。
- 外出时:在电脑和手机上开启 Tailscale 后,设置 › 远程中会显示“任何地方 (Tailscale)”地址,无需把电脑暴露在互联网上即可从任何网络连接。
- Android 应用,以及适配手机和折叠屏的布局。设置 › 远程 中的二维码可以直接从电脑安装应用。

## 环境要求

- 安装程序:Windows 10 或更高版本。从源码运行:Node.js 20 或更高版本。
- omp。Windows 安装程序内含构建时使用的 omp 可执行文件。否则请安装 omp、使用内置副本(见下文)或体验演示模式。

  ```powershell
  irm https://omp.sh/install.ps1 | iex
  ```

  macOS 和 Linux:`curl -fsSL https://omp.sh/install | sh`。应用会依次查找 `%LOCALAPPDATA%\omp\omp.exe`、PATH 和 `~/.bun/bin`,也可以在 设置 › 常规 中指定路径。
- 代理浏览器画面:这台电脑上的 Chrome 或 Edge。

## 从源码运行

```powershell
npm install
```

```powershell
npm run dev
```

`npm run dev` 会构建服务器和 UI 并打开 Electron 窗口。不使用 Electron 时,`npm run serve` 会输出一个 `http://127.0.0.1:<端口>/?token=…` 地址,在浏览器中打开即可。

| 脚本 | 说明 |
|---|---|
| `npm run dev` | 构建后在 Electron 中运行 |
| `npm run serve` | 构建后只运行桥接服务器 |
| `npm run build` | 构建服务器(`dist-server/`)和 UI(`dist/`) |
| `npm run typecheck` | TypeScript 检查 |
| `npm run demo` | 用模拟 omp 运行服务器 |
| `npm run build:desktop` | 打包 `release/OhmyPiUI-win32-x64/` |
| `npm run build:setup` | 构建安装程序 `release/OhmyPiUI-Setup-<版本>.exe` |
| `npm run build:android` | 构建 `dist-android/ompui.apk`(JDK 17+、Android SDK) |

环境变量:`OMPUI_OMP_PATH`(强制指定 omp 路径)、`OMPUI_DEMO=1`(演示模式)、`OMPUI_PORT`(固定端口)。

### 不安装 omp 直接使用

oh-my-pi 以 git 子模块的形式位于 `vendor/oh-my-pi`(固定在某个发布标签)。

```powershell
git submodule update --init --depth 1
```

```powershell
npm run omp:setup
```

`omp:setup` 会查找 Bun(没有则在 `vendor/.runtime` 下安装一份专用副本),获取 omp 的依赖和预编译的原生插件,并确认可以运行。不会修改 PATH。在 设置 › 常规 › **omp 运行方式** 中可以选择已安装的 omp 或内置的 omp。两者都使用 `~/.omp`,因此账号、设置和会话是共享的。

## 目录结构

```
electron/   Electron 外壳(窗口、文件夹选择)
server/     桥接服务器:omp RPC 进程、会话文件、omp CLI、远程访问、
            终端(terminal.ts)、代理的浏览器(browser.ts)、artifact 工具
android/    Android 应用(WebView 外壳,带通知和保持连接的桥接)
mock/       模拟 omp(用于演示模式和验证)
src/        React UI;src/kit/ 是 artifact 设计套件
docs/       项目网站(GitHub Pages)和设计笔记
```

UI 只通过一条 WebSocket 与桥接服务器通信,所以桌面窗口和已配对的手机显示的是同一个界面。

## 安全说明

- 服务器只监听 `127.0.0.1`,每个请求都需要令牌。
- Remote Control 只有在你开启时才会在局域网上开放。它是未加密的 HTTP:请只在可信网络或 Tailscale 等 VPN 上使用。
- 已配对的设备可以操作对话,但不能打开终端、登录或退出账号,也不能直接操作代理的浏览器。
- 应用从不打开 `~/.omp/agent/agent.db`(凭据存储)。账号操作只通过 omp 的 RPC 和 CLI 进行。
- Artifact 预览运行在无法访问应用的沙箱 iframe 中。媒体链接按文件签名,并限制在项目文件夹和应用的上传文件夹内。
- 代理的浏览器使用 `~/.ompui/agent-browser` 中的独立配置,与你自己的 Chrome、Edge 配置分开。
- 应用下载二维码只包含仅用于下载的地址,10 分钟或下载 5 次后失效。电脑屏幕和下载页面会显示相同的 SHA-256 指纹。

## 已知限制

- 已在 Windows x64 和 omp 19.7.1 上验证。其他平台可用同样的脚本构建,但尚未验证。
- 代理浏览器画面适用于开启该选项后在这台电脑上启动的会话。WSL 会话和选择了其他浏览器的会话(`app: "own"`、中继)不会显示。
- Android 应用已完成构建和签名验证;手机和折叠屏布局是在桌面浏览器中按相应尺寸检查的,尚未在真机上验证。
- 远程连接使用 HTTP,TLS 留待后续。
- 三栏及以上时各栏等宽(只有两栏时可以拖动分隔线)。插件与技能的安装、密钥和 SSH 主机通过 omp CLI 管理。
- 几十 MB 以上的会话文件从磁盘打开时,只显示当前分支的最后 300 条。
- 设置说明按 omp 19.7.1 翻译,之后新增的设置会显示英文。

## 许可证

MIT。应用图标和徽标基于 oh-my-pi(MIT)的 `assets/icon.svg`;`vendor/oh-my-pi` 遵循该仓库的许可证。
