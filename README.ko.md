# OhmyPiUI

[English](README.md) · **한국어** · [日本語](README.ja.md) · [简体中文](README.zh.md)

[oh-my-pi](https://github.com/can1357/oh-my-pi)(`omp`) 코딩 에이전트를 위한 데스크톱 앱입니다. omp를 `--mode rpc-ui`로 구동해 Claude 앱과 비슷한 대화 화면을 제공하고, omp 고유 기능을 화면에서 다룹니다: 역할·에이전트별 모델, 여러 계정과 사용량 우선순위, 서브에이전트, 아티팩트, 터미널, 에이전트가 조작하는 브라우저 화면.

- **다운로드**: [Windows 설치 프로그램](https://github.com/vpraise00/ohmypiui/releases/latest/download/OhmyPiUI-Setup.exe) · [Android 앱(APK)](https://github.com/vpraise00/ohmypiui/releases/latest/download/ompui.apk) · [모든 릴리스](https://github.com/vpraise00/ohmypiui/releases)
- **웹사이트**: <https://vpraise00.github.io/ohmypiui/>

설치 프로그램은 코드 서명이 되어 있지 않아 실행 전에 Windows SmartScreen 경고가 뜰 수 있습니다. macOS·Linux용 패키지는 아직 없으며, 아래 방법으로 소스에서 실행합니다.

## 기능

**대화**
- 스트리밍 응답, 사고 블록, 도구 카드, 승인과 질문에 그 자리에서 응답.
- 에이전트가 일하는 중에 끼어들기(Enter), 끝난 뒤 보내기(Ctrl+Enter), 중지.
- `/` 명령 자동완성, 파일·이미지 끌어다 놓기·붙여넣기·클립 버튼 첨부.
- 대화를 최대 네 개까지 동시에 열기: 한 줄(2·3·4칸) 또는 2×2 격자. 사이드바의 세션을 칸 위로 끌어다 놓으면 그 칸에, 칸의 왼쪽·오른쪽 가장자리에 놓으면 옆에 새 칸으로 열립니다. 칸의 제목을 끌면 위치를 옮깁니다.
- 대화를 열면 가장 최근 메시지부터 보이고, 둥근 버튼으로 맨 아래로 이동.

**세션과 실행 환경**
- `~/.omp/agent/sessions`의 기존 omp CLI 세션을 프로젝트별로 보여 주고 이어서 작업.
- WSL 배포판, 다른 omp 프로필, 직접 추가한 폴더의 세션도 함께 표시.
- 새 세션은 이 PC 또는 WSL 배포판 안에서 실행: 환경을 고른 뒤 폴더 선택.
- omp CLI를 WSL에서 쓴다면 설정 › 일반 › omp 환경에서 그 배포판을 고르세요. 앱이 Windows 쪽 별도 저장소 대신 CLI의 로그인·모델·설정·플러그인을 그대로 씁니다.
- 설치된 Windows 앱은 새 릴리스를 확인해 스스로 업데이트: 사이드바 버튼으로 설치 파일을 받아 릴리스 체크섬과 대조한 뒤 새 버전으로 다시 시작.
- 플러그인: omp 마켓플레이스(Claude Code와 같은 형식)의 플러그인을 카테고리별로 둘러보고 검색해, 앱 안에서 설치·끄기·업그레이드·제거.
- 질문과 고쳐 보내기: 에이전트의 질문은 대화 안에서 바로 채우는 양식으로 나옵니다(선택지, 직접 입력, 숫자, 메모). 보낸 메시지는 고쳐서 그 지점부터 다시 보내거나, 에이전트가 답하는 중에 되돌리거나, 대기열에서 꺼낼 수 있습니다. LaTeX로 쓴 수식은 수식으로 그려지고, 코드 블록마다 복사 버튼이 있습니다.

**아티팩트**
- 세션마다 `artifact` 도구를 등록합니다(RPC `set_host_tools`, 설치하는 파일 없음). 에이전트는 이 도구로 대시보드·보고서·문서·다이어그램을 만들고, 같은 id로 다시 호출해 고칩니다.
- 내장 디자인 키트(`<script src="ompui:kit"></script>`): 카드, 수치 타일, 표, 탭, 선·영역·막대·도넛 차트. 밝은·어두운 테마 지원.
- 프로젝트 폴더의 이미지·영상·소리를 페이지에 넣을 수 있습니다. 앱이 경로를 그 파일만 여는 서명 링크로 바꿉니다.
- 대화 옆 미리보기, 버전 기록, 내려받기, 세션이 사라져도 남는 보관함(`~/.ompui/artifacts`).

**터미널**
- 옆 패널의 터미널 탭에서 실제 셸 사용: PowerShell, cmd, Git Bash, WSL 배포판.
- 여러 개를 동시에 열 수 있고, 대화의 폴더에서 시작하며, 패널을 닫거나 창을 새로 고쳐도 계속 실행됩니다.
- 터미널은 PC의 창에서만 열 수 있습니다. 페어링한 기기에서는 열 수 없습니다.

**에이전트의 브라우저**
- 이 PC에서 시작한 세션에는 앱이 실행하는 브라우저(이 PC의 Chrome 또는 Edge, 창 없음)가 제공됩니다. 에이전트가 처음 페이지를 열 때 시작됩니다.
- 브라우저 탭에 각 페이지가 실시간으로 보이고, 에이전트의 마우스 위치에는 포인터가, 클릭할 때마다 고리가 표시됩니다.
- ‘직접 조작’을 켜면 로그인이나 동의 창처럼 직접 해야 하는 일을 화면에서 클릭하고 입력할 수 있습니다.
- 브라우저 탭에서 끌 수 있습니다. 끄면 세션은 omp가 고르는 브라우저를 씁니다.

**모델, 계정, 사용량**
- 역할별(`default / smol / slow / plan / commit / task …`)·에이전트별 모델과 effort. 입력창 아래 줄에서 바로 변경.
- provider별 여러 계정, 우선순위와 예약 비율, 로그인·로그아웃.
- provider·계정별 사용량과 초기화 시각. 모든 계정이 한도에 걸리면 초기화까지 기다렸다가 이어서 진행하고, 저장된 한도 초기화권은 매번 승인해야만 쓰입니다.
- 서브에이전트 모니터: 무엇이 어떤 모델로 돌고 있는지, 토큰과 비용. 취소와 메시지 전달.

**설정**
- 커스텀 에이전트, MCP 서버, 플러그인·스킬 목록, omp의 전체 설정(omp 19.7.1 기준 708개) 검색·편집.
- 라이트·다크·시스템 테마, 강조 색 6종, 글자 크기.
- 화면 언어: 한국어, English, 日本語, 简体中文.
- 응답 완료, 확인 필요, 오류, 서브에이전트 완료 알림.

**원격과 휴대폰**
- Remote Control: 같은 네트워크의 다른 기기를 6자리 코드로 페어링해 세션을 조작.
- 집 밖에서: PC와 휴대폰에 Tailscale을 켜면 설정 › 리모트에 ‘어디서나 (Tailscale)’ 주소가 표시되고, PC를 인터넷에 공개하지 않고도 어느 네트워크에서나 접속.
- Android 앱과 휴대폰·폴더블에 맞춰 바뀌는 레이아웃. 설정 › 리모트에서 QR 코드로 PC에서 바로 앱을 설치.

## 요구 사항

- 설치 프로그램: Windows 10 이상. 소스에서 실행: Node.js 20 이상.
- omp. Windows 설치 프로그램에는 빌드할 때 쓴 omp 실행 파일이 들어 있습니다. 그 밖에는 omp를 설치하거나, 내장 omp(아래)를 쓰거나, 데모 모드로 체험합니다.

  ```powershell
  irm https://omp.sh/install.ps1 | iex
  ```

  macOS·Linux: `curl -fsSL https://omp.sh/install | sh`. 앱은 `%LOCALAPPDATA%\omp\omp.exe`, PATH, `~/.bun/bin` 순으로 찾고, 설정 › 일반에서 경로를 지정할 수 있습니다.
- 에이전트의 브라우저 화면: 이 PC에 Chrome 또는 Edge.

## 소스에서 실행

```powershell
npm install
```

```powershell
npm run dev
```

`npm run dev`는 서버와 UI를 빌드한 뒤 Electron 창을 엽니다. Electron 없이 쓰려면 `npm run serve`가 출력하는 `http://127.0.0.1:<포트>/?token=…` 주소를 브라우저에서 엽니다.

| 스크립트 | 설명 |
|---|---|
| `npm run dev` | 빌드 후 Electron 실행 |
| `npm run serve` | 빌드 후 Bridge 서버만 실행 |
| `npm run build` | 서버(`dist-server/`)와 UI(`dist/`) 빌드 |
| `npm run typecheck` | TypeScript 검사 |
| `npm run demo` | 모의 omp로 서버 실행 |
| `npm run build:desktop` | `release/OhmyPiUI-win32-x64/` 패키징 |
| `npm run build:setup` | 설치 프로그램 `release/OhmyPiUI-Setup-<버전>.exe` 빌드 |
| `npm run build:android` | `dist-android/ompui.apk` 빌드(JDK 17+, Android SDK) |

환경 변수: `OMPUI_OMP_PATH`(omp 경로 강제), `OMPUI_DEMO=1`(데모 모드), `OMPUI_PORT`(포트 고정).

### omp를 설치하지 않고 쓰기

oh-my-pi가 `vendor/oh-my-pi`에 git 서브모듈로 들어 있습니다(릴리스 태그에 고정).

```powershell
git submodule update --init --depth 1
```

```powershell
npm run omp:setup
```

`omp:setup`은 Bun을 찾고(없으면 `vendor/.runtime`에 전용 사본 설치), omp 의존성과 사전 빌드된 네이티브 애드온을 받은 뒤 실행을 확인합니다. PATH는 바꾸지 않습니다. 설정 › 일반 › **omp 실행 방식**에서 설치된 omp와 내장 omp 중에 고릅니다. 둘 다 `~/.omp`를 쓰므로 계정·설정·세션이 공유됩니다.

## 구조

```
electron/   Electron 셸 (창, 폴더 선택)
server/     Bridge 서버: omp RPC 프로세스, 세션 파일, omp CLI, 원격 접속,
            터미널(terminal.ts), 에이전트의 브라우저(browser.ts), 아티팩트 도구
android/    Android 앱 (WebView 셸 + 알림·연결 유지 브리지)
mock/       모의 omp (데모 모드와 검증용)
src/        React UI. src/kit/은 아티팩트 디자인 키트
docs/       프로젝트 웹사이트(GitHub Pages)와 설계 문서
```

UI는 Bridge 서버와 WebSocket 하나로만 통신합니다. 그래서 데스크톱 창과 페어링한 휴대폰이 같은 화면을 씁니다.

## 보안 메모

- 서버는 `127.0.0.1`에만 열리고 모든 요청에 토큰이 필요합니다.
- Remote Control은 직접 켤 때만 LAN에 열립니다. 암호화되지 않은 HTTP이므로 신뢰하는 네트워크나 Tailscale 같은 VPN에서만 쓰세요.
- 페어링한 기기는 대화를 조작할 수 있지만, 터미널 열기, 계정 로그인·로그아웃, 에이전트 브라우저의 직접 조작은 할 수 없습니다.
- 앱은 `~/.omp/agent/agent.db`(자격 증명 저장소)를 열지 않습니다. 계정 작업은 omp의 RPC·CLI로만 이뤄집니다.
- 아티팩트 미리보기는 앱에 접근할 수 없는 샌드박스 iframe에서 실행됩니다. 미디어 링크는 파일마다 서명되고 프로젝트 폴더와 앱의 업로드 폴더 안으로 제한됩니다.
- 에이전트의 브라우저는 `~/.ompui/agent-browser`의 전용 프로필을 쓰며, 사용자의 Chrome·Edge 프로필과 분리됩니다.
- 앱 다운로드 QR에는 다운로드 전용 주소만 들어 있고, 10분 또는 5회 다운로드 뒤 무효가 됩니다. PC 화면과 다운로드 페이지에 같은 SHA-256 지문이 표시됩니다.

## 알려진 한계

- Windows x64와 omp 19.7.1에서 확인했습니다. 다른 플랫폼은 같은 스크립트로 빌드되지만 확인하지 못했습니다.
- 에이전트의 브라우저 화면은 옵션을 켠 뒤 이 PC에서 시작한 세션에 적용됩니다. WSL 세션이나 다른 브라우저를 고른 세션(`app: "own"`, 릴레이)은 보이지 않습니다.
- Android 앱은 빌드와 서명 검증까지 확인했습니다. 휴대폰·폴더블 레이아웃은 데스크톱 브라우저에서 해당 크기로 확인했고, 실제 기기에서는 확인하지 못했습니다.
- 원격 연결은 HTTP입니다. TLS는 다음 단계 과제입니다.
- 세 칸 이상에서는 칸 너비가 같습니다(경계 드래그는 두 칸일 때만). 플러그인·스킬 설치, 비밀 값, SSH 호스트는 omp CLI로 관리합니다.
- 수십 MB가 넘는 세션 파일은 디스크에서 열 때 활성 분기의 마지막 300개 항목만 보여 줍니다.
- 설정 설명은 omp 19.7.1 기준으로 번역했습니다. 그 뒤에 생긴 설정은 영어로 나옵니다.

## 라이선스

MIT. 앱 아이콘과 로고는 oh-my-pi(MIT)의 `assets/icon.svg`를 바탕으로 했고, `vendor/oh-my-pi`는 해당 저장소의 라이선스를 따릅니다.
