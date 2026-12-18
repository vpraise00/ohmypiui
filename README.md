# OhmyPiUI

**English** · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh.md)

A desktop app for the [oh-my-pi](https://github.com/can1357/oh-my-pi) (`omp`) coding agent. It runs omp in `--mode rpc-ui` and gives it a conversation window in the style of the Claude app, with omp's own features on screen: models per role and per agent, several accounts with usage priorities, subagents, artifacts, a terminal and a live view of the agent's browser.

- **Download**: [Windows installer](https://github.com/vpraise00/ohmypiui/releases/latest/download/OhmyPiUI-Setup.exe) · [Android app (APK)](https://github.com/vpraise00/ohmypiui/releases/latest/download/ompui.apk) · [all releases](https://github.com/vpraise00/ohmypiui/releases)
- **Website**: <https://vpraise00.github.io/ohmypiui/>

The installer is not code-signed, so Windows SmartScreen may warn before it runs. macOS and Linux have no packaged build yet; run from source (below).

## Features

**Conversation**
- Streaming answers, thinking blocks, tool cards, approvals and questions answered in place.
- While the agent works: steer it (Enter), queue a message for when it finishes (Ctrl+Enter), or stop it.
- `/` command completion, files and images by drag and drop, paste or the clip button.
- Up to four conversations at once: in a row (2, 3 or 4 across) or as a 2×2 grid. Drag a session from the sidebar onto a pane to put it there, or onto a pane's left or right edge to open it beside it; drag a pane's title to move it.
- The conversation opens at its newest message, and a round button jumps back to the bottom.

**Sessions and environments**
- Existing omp CLI sessions from `~/.omp/agent/sessions`, grouped by project, ready to continue.
- Sessions of WSL distros, other omp profiles and folders you add are listed too.
- A new session can run on this PC or inside a WSL distro: pick the environment, then the folder.
- If your omp CLI lives inside WSL, choose that distro in Settings › General › omp environment: the app then uses the CLI's own logins, models, settings and plugins instead of a separate copy on Windows.
- The installed Windows app looks for new releases and updates itself: a button in the sidebar downloads the installer, checks it against the release checksum and restarts into the new version.
- Plugins: browse the plugins of omp's marketplaces (the Claude Code format) by category, search them, and install, turn off, upgrade or remove them from the app.
- Questions and second thoughts: the agent's questions arrive as a form you fill in right in the chat (choices, "Other" answers, numbers, notes). A message you sent can be rewritten and sent again from that point, taken back while the agent is still answering, or pulled out of the queue. Maths written as LaTeX is drawn as formulas, and every code block has a copy button.

**Artifacts**
- An `artifact` tool is registered with every session (RPC `set_host_tools`; nothing is installed). The agent makes dashboards, reports, documents and diagrams with it and calls it again with the same id to revise them.
- A built-in design kit (`<script src="ompui:kit"></script>`): cards, stat tiles, tables, tabs and line, area, bar and donut charts, in light and dark.
- Pages may show images, video and audio from the project folder; the app swaps the paths for signed links to just those files.
- Preview beside the conversation, version history, download, and a library that keeps every artifact after the session is gone (`~/.ompui/artifacts`).

**Terminal**
- A Terminal tab in the side panel with real shells: PowerShell, cmd, Git Bash, or a WSL distro.
- Several terminals at once; they start in the conversation's folder and keep running when the panel is closed or the window reloads.
- Only the window on the PC itself can open a terminal. Paired devices cannot.

**The agent's browser**
- Sessions on this PC are given a browser run by the app (this PC's Chrome or Edge, without a window). It starts the first time an agent opens a page.
- The Browser tab shows each page live, with a pointer where the agent's mouse is and a ring on every click.
- "Take control" lets you click and type on the page yourself, for a sign-in or a consent box.
- Can be turned off in the Browser tab; sessions then use omp's own browser choice.

**Models, accounts, usage**
- Model and effort per role (`default / smol / slow / plan / commit / task …`) and per agent, switchable from the bar under the composer.
- Several accounts per provider with priorities and reserve shares, sign-in and sign-out.
- Usage per provider and account with reset times. When every account is at its limit the app waits for the reset and carries on; saved limit resets are spent only after you approve each one.
- Subagent monitor: what is running, on which model, with which tokens and cost; cancel or message one.

**Settings**
- Custom agents, MCP servers, plugins and skills lists, and all of omp's settings (708 as of omp 19.7.1), searchable.
- Light, dark or system theme, six accent colours, text size.
- Interface in English, Korean, Japanese and Simplified Chinese.
- Notifications for finished answers, needed confirmations, errors and finished subagents.

**Remote and phone**
- Remote Control: pair another device on the same network with a six-digit code and drive your sessions from it.
- Away from home: with Tailscale on the PC and the phone, Settings › Remote shows an “Anywhere (Tailscale)” address that works from any network, without exposing the PC to the internet.
- An Android app and a layout that adapts to phones and foldables. Settings › Remote shows a QR code to install the app from the PC.

## Requirements

- Windows 10 or later for the installer. From source: Node.js 20 or later.
- omp. The Windows installer includes the omp executable it was built with. Otherwise install omp, use the bundled copy (below), or try the demo mode.

  ```powershell
  irm https://omp.sh/install.ps1 | iex
  ```

  On macOS and Linux: `curl -fsSL https://omp.sh/install | sh`. The app looks in `%LOCALAPPDATA%\omp\omp.exe`, on PATH and in `~/.bun/bin`; a path can be set in Settings › General.
- For the agent's browser view: Chrome or Edge on this PC.

## Run from source

```powershell
npm install
```

```powershell
npm run dev
```

`npm run dev` builds the server and the UI and opens the Electron window. Without Electron, `npm run serve` prints a `http://127.0.0.1:<port>/?token=…` address to open in a browser.

| Script | What it does |
|---|---|
| `npm run dev` | Build, then run in Electron |
| `npm run serve` | Build, then run only the bridge server |
| `npm run build` | Build the server (`dist-server/`) and the UI (`dist/`) |
| `npm run typecheck` | TypeScript check |
| `npm run demo` | Run the server with the mock omp |
| `npm run build:desktop` | Package `release/OhmyPiUI-win32-x64/` |
| `npm run build:setup` | Build the installer `release/OhmyPiUI-Setup-<version>.exe` |
| `npm run build:android` | Build `dist-android/ompui.apk` (JDK 17+, Android SDK) |

Environment variables: `OMPUI_OMP_PATH` (force an omp path), `OMPUI_DEMO=1` (demo mode), `OMPUI_PORT` (fixed port).

### omp without installing it

oh-my-pi is a git submodule in `vendor/oh-my-pi`, pinned to a release tag.

```powershell
git submodule update --init --depth 1
```

```powershell
npm run omp:setup
```

`omp:setup` finds Bun (or installs a private copy under `vendor/.runtime`), fetches omp's dependencies and prebuilt native add-ons and checks that it runs. PATH is not changed. Settings › General › **How omp runs** chooses between the installed and the bundled omp. Both use `~/.omp`, so accounts, settings and sessions are shared.

## Layout

```
electron/   Electron shell (window, folder picker)
server/     Bridge server: omp RPC processes, session files, omp CLI, remote access,
            terminals (terminal.ts), the agent's browser (browser.ts), the artifact tool
android/    Android app (WebView shell with notification and keep-alive bridges)
mock/       Mock omp for the demo mode and for tests
src/        React UI; src/kit/ is the artifact design kit
docs/       The project website (GitHub Pages) and design notes
```

The UI talks to the bridge server over one WebSocket only, which is why the desktop window and a paired phone show the same screen.

## Security notes

- The server listens on `127.0.0.1` only and every request needs a token.
- Remote Control opens on the LAN only when you turn it on. It is plain HTTP: use it on a network you trust or over a VPN such as Tailscale.
- Paired devices can drive conversations. They cannot open terminals, sign accounts in or out, or use the direct control of the agent's browser.
- The app never opens `~/.omp/agent/agent.db` (the credential store). Account actions go through omp's RPC and CLI.
- Artifact previews run in a sandboxed iframe that cannot reach the app. Media links are signed per file and limited to the project folder and the app's upload folder.
- The agent's browser uses its own profile in `~/.ompui/agent-browser`, separate from your Chrome or Edge profile.
- The app-download QR code carries a download-only address that expires after 10 minutes or 5 downloads. The PC and the download page show the same SHA-256 fingerprint.

## Known limits

- Verified on Windows x64 with omp 19.7.1. Other platforms build from the same scripts but have not been checked.
- The agent's browser view covers sessions started on this PC after the option is on. WSL sessions and sessions that pick another browser (`app: "own"`, the relay) are not shown.
- The Android app has been built and signature-checked; phone and foldable layouts were checked in a desktop browser at those sizes, not on a physical device.
- Remote connections are HTTP. TLS is a later step.
- With three or four panes the widths are equal (only the two-pane divider can be dragged). Plugin and skill installation, secrets and SSH hosts are managed with the omp CLI.
- Session files of tens of megabytes show the last 300 entries of the active branch when opened from disk.
- Setting descriptions are translated as of omp 19.7.1; settings added later appear in English.

## License

MIT. The app icon and logo are based on `assets/icon.svg` of oh-my-pi (MIT); `vendor/oh-my-pi` is under that repository's license.
