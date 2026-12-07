# OhmyPiUI

[oh-my-pi](https://github.com/can1357/oh-my-pi)(`omp`) 코딩 에이전트를 위한 데스크톱 GUI입니다. omp를 `--mode rpc-ui`로 구동해 Claude 앱과 비슷한 대화 화면을 제공하고, omp 고유 기능(역할·에이전트별 모델 할당, 다중 계정과 사용량 우선순위, 서브에이전트)을 화면에서 관리합니다.

> 상태: v0.1 (초기 구현). 설계 배경과 화면 배치 근거는 [docs/PLAN.md](docs/PLAN.md)에 있습니다.

## 기능

- **대화**: 스트리밍 응답, 사고 블록, 도구 실행 카드, 도구 승인·질문 응답, 실행 중 끼어들기(steer)·대기(follow-up)·중지, `/` 명령 자동완성, 이미지 첨부
- **세션**: `~/.omp/agent/sessions`에 있는 기존 omp CLI 세션을 프로젝트별로 보여 주고, 열어서 이어서 작업
- **아티팩트**: 대화에 나온 HTML·SVG·Mermaid·Markdown·코드와 에이전트가 쓴 파일을 우측 패널에서 미리보기, 버전 전환, 복사·다운로드
- **서브에이전트 모니터**: 몇 개가 돌고 있는지, 각각 어떤 모델·effort·도구·토큰·비용인지 실시간 표시. 취소와 메시지 전달
- **설정**
  - 모델 역할: `default / smol / slow / plan / commit / task …` 역할별 모델과 effort
  - 에이전트: 번들·커스텀 에이전트별 모델·effort 재정의, 사용 안 함
  - 계정: provider별 여러 계정, 사용량 막대, 우선순위·예약 비율, 로그인/로그아웃
  - omp 설정: 전체 설정 검색·편집
- **Remote Control**: 같은 네트워크의 다른 기기 브라우저에서 페어링 코드로 접속해 세션 제어. 터미널에서 Collab 호스팅 중인 omp TUI 탐지

## 요구 사항

- Node.js 20 이상
- omp CLI — 없으면 **데모 모드**(내장 모의 omp)로 화면만 체험할 수 있습니다.

  ```powershell
  irm https://omp.sh/install.ps1 | iex
  ```

  macOS·Linux는 `curl -fsSL https://omp.sh/install | sh`. 앱은 `%LOCALAPPDATA%\omp\omp.exe`, PATH, `~/.bun/bin` 순으로 찾고, 설정 › 일반에서 경로를 직접 지정할 수도 있습니다.

## 실행

```powershell
npm install
```

```powershell
npm run dev
```

`npm run dev`는 서버와 UI를 빌드한 뒤 Electron 창을 엽니다. Electron 없이 브라우저로만 쓰려면:

```powershell
npm run serve
```

콘솔에 출력된 `http://127.0.0.1:<포트>/?token=…` 주소를 브라우저에서 엽니다.

| 스크립트 | 설명 |
|---|---|
| `npm run dev` | 빌드 후 Electron 실행 |
| `npm run serve` | 빌드 후 Bridge 서버만 실행(브라우저 접속용) |
| `npm run build` | 서버(`dist-server/`)와 UI(`dist/`) 빌드 |
| `npm run typecheck` | TypeScript 검사 |
| `npm run demo` | 모의 omp를 강제로 사용해 서버 실행 |

환경 변수: `OMPUI_OMP_PATH`(omp 경로 강제), `OMPUI_DEMO=1`(데모 모드), `OMPUI_PORT`(포트 고정).

## 구조

```
electron/   Electron 셸 (창, 폴더 선택)
server/     Bridge 서버: omp RPC 프로세스 관리, 세션 파일 읽기, omp CLI 호출, 원격 접속
mock/       모의 omp (데모·검증용)
src/        React UI
docs/       설계 문서
```

UI는 Bridge 서버와 WebSocket으로만 통신합니다. 그래서 데스크톱 창과 원격 브라우저가 같은 화면을 씁니다.

## 보안 메모

- 서버는 기본적으로 `127.0.0.1`에만 열리고 모든 요청에 토큰이 필요합니다.
- Remote Control은 직접 켤 때만 LAN에 열립니다. 암호화되지 않은 HTTP이므로 신뢰하는 네트워크나 VPN(Tailscale 등)에서만 사용하세요.
- 앱은 `~/.omp/agent/agent.db`(자격 증명 저장소)를 열지 않습니다. 계정 작업은 omp의 RPC·CLI를 통해서만 이뤄집니다.
- 아티팩트 미리보기는 부모 페이지에 접근할 수 없는 샌드박스 iframe에서 실행됩니다.

## 알려진 한계

- 실제 omp 19.4.7(Windows)로 확인한 범위: 프로세스 기동과 프로토콜 협상, 모델·제공자 목록, 설정·사용량·에이전트 조회, 세션 생성과 프롬프트 전송, 오류 표시, 저장된 세션 목록·열기. 로그인된 계정이 필요한 모델 응답 스트리밍, 서브에이전트, 승인 흐름은 모의 omp로만 검증했습니다.
- 실행 중인 터미널 TUI에 앱 안에서 직접 붙는 기능(Collab 게스트)은 아직 없습니다. 목록 확인과 링크 열기까지만 지원합니다.
- 설치 파일 패키징은 포함하지 않았습니다.

## 라이선스

MIT
