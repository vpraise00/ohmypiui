# OhmyPiUI 설계 계획서

> oh-my-pi(`omp`) 코딩 에이전트를 위한 데스크톱 GUI.
> 기준: oh-my-pi `5f92ce7` (패키지 `@oh-my-pi/pi-coding-agent` 19.4.7) · 작성일 2026-12-07

## 1. 목표

| # | 요구사항 | 이 계획에서의 해법 |
|---|---|---|
| 1 | Claude 앱 같은 사용 경험 | 좌측 세션 사이드바 · 중앙 대화 · 우측 패널(아티팩트/에이전트/할 일) 3단 구성 |
| 2 | omp 기능을 설정 탭에서 관리 | `omp config list/get/set --json`을 감싼 설정 화면 + 전용 화면(모델 역할, 에이전트, 계정) |
| 3 | 기존 omp CLI 세션 불러와서 이어 작업 | `~/.omp/agent/sessions/**.jsonl`을 직접 읽어 목록화, 열 때 RPC `switch_session`으로 이어받기 |
| 4 | Remote Control | 앱이 내장 서버를 LAN에 열고 페어링 코드로 다른 기기 브라우저에서 같은 UI 접속 + 실행 중인 omp TUI는 Collab으로 탐지 |
| 5 | Artifact 기능 | 대화 속 HTML/SVG/Mermaid/Markdown/코드와 에이전트가 쓴 파일을 우측 패널에서 미리보기·버전 관리 |
| 6 | 에이전트별 모델 할당 | `modelRoles`(역할→모델)와 `task.agentModelOverrides`(에이전트→모델·effort) 편집 화면 |
| 7 | 다중 계정·사용량 우선순위 | `omp usage --json`으로 계정별 사용량 표시, `auth.accountPolicies`(priority·reservePct) 편집 |
| 8 | 서브에이전트 모니터링 | RPC `set_subagent_subscription`으로 에이전트별 모델·effort·상태·토큰·비용 실시간 표시 |

## 2. 조사로 확인한 omp 사실 (설계의 전제)

- **구동 방식**: `omp --mode rpc-ui`. stdin/stdout 양방향 JSONL(JSON-RPC 2.0 아님). 첫 프레임 `{"type":"ready"}`가 핸드셰이크. 프로토콜 v2로 협상하면 1MiB 초과 프레임이 `rpc_chunk`로 분할되어 온다.
- **SDK는 사용 불가**: in-process SDK는 Bun 전용이라 Electron(Node) 메인 프로세스에서 못 쓴다. 따라서 자식 프로세스 RPC가 유일한 길이다.
- **세션 파일**: `~/.omp/agent/sessions/<cwd 인코딩>/<타임스탬프>_<uuid>.jsonl`. 1행은 256바이트 고정 타이틀 슬롯, 2행이 헤더(`type:"session"`, `cwd` 포함), 이후 `id`/`parentId` 트리 엔트리. 폴더명 인코딩은 손실이 있어 cwd는 반드시 헤더에서 읽는다.
- **세션 목록 RPC는 없다**: 목록은 파일을 직접 스캔해야 한다. 이어받기는 `switch_session {sessionPath}`.
- **세션 소유권**: 실행 중인 TUI가 잡고 있는 세션을 RPC로 열면 첫 쓰기에서 형제 세션으로 분기된다(사실상 fork). 열기 전에 `omp session lease --json`으로 확인해 경고한다.
- **설정**: 전역 `~/.omp/agent/config.yml`. `omp config list --json`은 키별 `{value, type, description}`만 준다(탭/그룹/기본값 없음). `modelRoles`, `task.agentModelOverrides`, `auth.accountPolicies`는 TUI 설정 패널에 없는 파일 전용 설정이라 GUI 전용 화면의 가치가 크다.
- **모델 역할**: `default, smol, slow, vision, plan, commit, tiny, memory, task, advisor, widget` + 종류 역할 `image, web, speech, dictation, judge`. 값 문법 `provider/id[:thinking]`, `@role` 별칭.
- **번들 에이전트**: `scout(@smol)`, `reviewer(@slow)`, `security-reviewer`, `task(@task)`, `sonic(@smol)`. 커스텀은 `~/.omp/agent/agents/*.md`, `<project>/.omp/agents/*.md`.
- **Effort**: `off | minimal | low | medium | high | xhigh | max | auto`.
- **계정**: `agent.db`의 `auth_credentials`에 provider당 여러 행. 선택은 사용량 기반 랭킹 + `auth.accountPolicies[{provider, account, priority, reservePct, reclaimAbovePct}]`. 로그인/로그아웃은 RPC `login`/`logout`(OAuth URL은 `extension_ui_request open_url`로 전달).
- **서브에이전트 진행 데이터**: `subagent_progress.payload.progress`에 `agent, status, resolvedModel, resolvedThinkingLevel, currentTool, toolCount, tokens, contextTokens/contextWindow, cost, durationMs`.
- **실행 중 TUI에 붙는 유일한 방법은 Collab**: 호스트가 `/collab`을 켰거나 `collab.autoStart`가 설정된 경우에 한해 `omp collab list --json` → `omp collab link <id>`로 접속 링크를 얻는다.
- **이 PC의 현재 상태**: `omp` 실행 파일이 PATH에 없고, 저장된 세션도 없다. 그래서 개발·검증용 **모의 omp**(`mock/mock-omp.mjs`)를 함께 만든다.

## 3. 아키텍처

```
┌──────────────── Electron 셸 (electron/main.mjs) ─────────────────┐
│  창 생성 · 폴더 선택 대화상자 · 외부 링크 열기                    │
│                                                                    │
│  ┌──────────── Bridge 서버 (server/, Node) ────────────────────┐  │
│  │  HTTP(정적 UI) + WebSocket(API)  — 127.0.0.1 전용 + 토큰     │  │
│  │                                                              │  │
│  │  SessionHub ── RpcProcess × N ──spawn── omp --mode rpc-ui    │  │
│  │  SessionStore ── ~/.omp/agent/sessions/**.jsonl (읽기 전용)  │  │
│  │  OmpCli ── omp config / usage / models / collab (--json)     │  │
│  │  AgentCatalog ── agents/*.md 스캔                            │  │
│  │  Remote ── 0.0.0.0 리스너 + 페어링 코드 (사용자가 켤 때만)   │  │
│  └──────────────────────────────────────────────────────────────┘  │
│                    ▲ WebSocket                                     │
│  ┌──── 렌더러 (src/, React) ────┐      ┌── 다른 기기의 브라우저 ──┐│
│  │  같은 UI                      │      │  같은 UI (Remote Control) ││
│  └───────────────────────────────┘      └───────────────────────────┘│
└────────────────────────────────────────────────────────────────────┘
```

핵심 결정:

1. **UI는 WebSocket만 쓴다.** Electron IPC에 기능을 넣지 않는다. 그래야 데스크톱 창과 원격 브라우저가 완전히 같은 코드로 동작하고, Remote Control이 별도 구현 없이 따라온다.
2. **세션 1개 = omp 프로세스 1개.** 여러 세션을 동시에 돌릴 수 있고, 한 세션이 죽어도 다른 세션에 영향이 없다.
3. **omp 상태 파일은 읽기만 한다.** 설정 변경은 `omp config set`, 계정 변경은 RPC `login/logout`으로만 한다. `agent.db`는 열지 않는다(자격 증명 보호).
4. **omp 탐지 순서**: 앱 설정의 수동 경로 → `%LOCALAPPDATA%\omp\omp.exe` → PATH의 `omp(.exe/.cmd)` → `~/.bun/bin/omp`. 없으면 설치 안내 화면과 데모 모드(모의 omp)를 제공한다.

기술 스택: Electron · React 18 · TypeScript · Vite(렌더러) · esbuild(서버 번들) · `ws` · `marked`+`DOMPurify`(마크다운) · `highlight.js` · `yaml` · `qrcode` · `lucide-react`.

## 4. 화면 구성과 기능 배치

```
┌────────────┬──────────────────────────────────────┬────────────────────┐
│ 사이드바   │ 대화 헤더: 제목 · 프로젝트 · 모델▾ · effort▾ · 컨텍스트 %   │
│            ├──────────────────────────────────────┼────────────────────┤
│ + 새 세션  │                                      │ [아티팩트][에이전트]│
│ 검색       │  대화 (메시지 · 사고 · 도구 카드 ·   │ [할 일]            │
│            │        아티팩트 카드 · 승인 요청)    │                    │
│ ● 실행 중  │                                      │  우측 패널         │
│ 프로젝트별 │                                      │  (접기 가능)       │
│ 세션 목록  ├──────────────────────────────────────┤                    │
│            │ 입력창: 첨부 · /명령 · 전송/중지     │                    │
│ ─────────  │  실행 중: 끼어들기(steer)/대기(follow-up)                  │
│ 활동       └──────────────────────────────────────┴────────────────────┘
│ 설정       │
│ 연결 상태  │
└────────────┘
```

### 4.1 사이드바 (어디서든 보이는 것)
- **새 세션**: 프로젝트 폴더 선택 → 시작. 최근 프로젝트 바로가기.
- **세션 목록**: "실행 중"(앱이 띄운 프로세스) 그룹이 맨 위, 그 아래 프로젝트(cwd)별 저장 세션. 항목에 제목 · 상대 시간 · 상태 점(실행 중/완료/오류/중단) 표시. 검색은 제목과 첫 메시지 대상.
- **하단 고정**: 활동(서브에이전트 전체 현황) · 설정 · omp 연결 상태(버전/미설치/데모).

### 4.2 대화 화면 (세션 단위 동작)
- **헤더**: 세션 제목(클릭해 이름 변경 → `set_session_name`), 프로젝트 경로, **모델 선택기**(`get_available_models` → `set_model`), **effort 선택기**(`set_thinking_level`), 컨텍스트 사용률 막대, 더보기 메뉴(압축 `compact`, 포크 `fork`, HTML 내보내기 `export_html`, 세션 종료).
- **대화**: 사용자/어시스턴트 메시지, 접을 수 있는 사고 블록, 도구 카드(이름·인자 요약·결과·오류), 압축/분기 구분선. 스트리밍은 델타 모드(`set_event_filter {messageUpdates:"delta"}`).
- **승인·질문**: `extension_ui_request`(select/confirm/input/editor/ask)를 대화 하단의 인라인 카드로 표시하고 `extension_ui_response`로 응답. 도구 승인(`Allow tool: …`)은 강조 스타일.
- **입력창**: 여러 줄 입력, 이미지 붙여넣기/첨부, `/` 입력 시 명령 자동완성(`get_available_commands`), 전송. 실행 중에는 전송 버튼이 **끼어들기(steer)** 와 **끝난 뒤 보내기(follow-up)** 로 나뉘고 **중지**(`abort`)가 나타난다. 대기열(`queue_update`) 표시.

### 4.3 우측 패널 (현재 세션의 부가 정보)
- **아티팩트 탭** — §5 참고.
- **에이전트 탭**: 이 세션의 서브에이전트 카드. 에이전트 이름, 상태, **모델**, **effort**, 현재 도구, 도구 수, 토큰, 비용, 경과 시간, 컨텍스트 막대. 카드에서 취소(`cancel_subagent`) · 메시지 보내기(`steer_subagent`) · 대화 내용 보기(`get_subagent_messages`).
- **할 일 탭**: `get_state.todoPhases`와 세션 통계(`get_session_stats`: 토큰·비용).

### 4.4 활동 화면 (전체 세션 대상)
- 상단 요약: 실행 중 서브에이전트 수 · 실행 중 세션 수 · 합계 토큰/비용.
- 표: 세션 · 에이전트 · 상태 · 모델 · effort · 현재 작업 · 토큰 · 비용 · 시간. 모델별/effort별 집계 칩. 완료된 항목은 흐리게 유지(최근 것).

### 4.5 설정 화면 (전역 동작은 전부 여기)

| 메뉴 | 내용 | 쓰는 omp 인터페이스 |
|---|---|---|
| 일반 | omp 실행 파일 경로·버전, 테마(라이트/다크/시스템), 기본 승인 모드, 데모 모드 | 앱 자체 설정 |
| 모델 역할 | 역할별 모델 + effort 표. 모델 검색 선택기 | `modelRoles` |
| 에이전트 | 번들/커스텀 에이전트 목록, 에이전트별 모델·effort 재정의, 사용 안 함 토글 | `task.agentModelOverrides`, `task.disabledAgents` |
| 계정 | provider별 계정 카드, 창(5h/7d)별 사용량 막대·리셋 시각, **우선순위 순서 변경**, 예약 비율, 로그인/로그아웃 | `omp usage --json`, `auth.accountPolicies`, RPC `login`/`logout` |
| omp 설정 | 전체 설정 검색·편집. 타입에 맞는 컨트롤(토글/선택/숫자/텍스트/JSON), 접두사별 그룹 | `omp config list/set/reset --json` |
| 리모트 | 원격 접속 켜기/끄기, 주소·페어링 코드·QR, 연결된 기기, 실행 중 omp TUI 목록(Collab) | 내장 서버, `omp collab list/link --json` |

배치 원칙: **세션에만 영향 → 대화 헤더/입력창**, **현재 세션의 부가 정보 → 우측 패널**, **모든 세션에 영향·영구 저장 → 설정**, **여러 세션을 가로지르는 현황 → 활동**.

## 5. 아티팩트 기능

Claude의 Artifact처럼, 결과물을 대화에서 분리해 우측 패널에서 본다.

- **수집 대상**
  1. 어시스턴트 메시지의 코드 블록 중 `html`, `svg`, `mermaid`, `markdown`(15줄 이상), 그 외 언어(25줄 이상).
  2. `write`/`edit` 도구가 만든 파일 중 `.html .svg .md .mmd .json .csv`와 일반 코드 파일.
- **대화 속 표시**: 해당 위치에 아티팩트 카드(제목·종류·줄 수)가 놓이고, 클릭하면 패널에서 열린다.
- **패널**: `미리보기 | 코드` 전환, 버전 선택(같은 파일 경로·같은 제목은 한 아티팩트의 새 버전), 복사·다운로드·새 창에서 열기.
- **미리보기 렌더러**: HTML/SVG는 `sandbox="allow-scripts"` iframe(`srcdoc`, 부모 접근 불가), Markdown은 정화된 HTML, Mermaid는 iframe 안에서 렌더, 코드는 구문 강조.
- **식별**: 파일은 경로, 코드 블록은 직전 문단의 제목 또는 `언어 + 순번`.

## 6. Remote Control

두 가지 경로를 제공한다.

1. **이 앱의 세션을 다른 기기에서 제어 (구현 범위)**
   설정 › 리모트에서 켜면 Bridge 서버가 `0.0.0.0:<포트>`에도 리스닝한다. 화면에 표시된 주소(QR)로 접속해 6자리 페어링 코드를 입력하면 기기 토큰이 발급되고, 이후 데스크톱과 같은 UI로 대화·승인·중지가 가능하다. 기기 목록에서 개별 차단 가능.
   - 기본값은 꺼짐. 꺼져 있을 때 서버는 `127.0.0.1`에만 바인딩한다.
   - 평문 HTTP이므로 신뢰하는 네트워크(가정 LAN, Tailscale 등 VPN)에서만 쓰도록 화면에 명시한다.
   - 원격 클라이언트에는 설정 변경·계정 관리·폴더 임의 탐색을 허용하지 않는다(대화 제어만).
2. **터미널에서 돌고 있는 omp TUI 탐지 (구현 범위: 목록 + 링크 열기)**
   `omp collab list --json`으로 호스팅 중인 TUI를 나열하고, `omp collab link`로 얻은 링크를 브라우저(my.omp.sh)로 연다. 앱 안에서 Collab 게스트로 직접 붙는 것(AES-GCM 프레임 구현)은 로드맵.

## 7. 디자인 방향

- **톤**: 조용하고 밀도 있는 작업 도구. Claude 데스크톱의 여백·타이포를 참고하되 omp의 정보량(모델/effort/토큰)을 숨기지 않는다.
- **색**: 중성 회색 바탕 + 강조색 하나(주황 계열 `#E05735`, omp 배지 색). 상태색은 초록(실행/정상)·노랑(대기/경고)·빨강(오류)·회색(종료)만 사용. 라이트/다크 모두 CSS 변수로.
- **타이포**: 본문 시스템 산세리프 14px, 코드/수치는 고정폭. 숫자는 `tabular-nums`.
- **모델·effort 표기 규칙**: 어디서나 같은 칩 — `provider/model` 고정폭 칩 + effort 칩(낮음→높음으로 채도 증가). 사용량은 항상 막대 + 퍼센트 + 리셋까지 남은 시간.
- **밀도**: 카드 테두리 1px·둥근 모서리 8px, 그림자 최소. 표는 행 높이 32px.
- **접근성**: 키보드로 전 기능 접근(`Ctrl+N` 새 세션, `Ctrl+K` 세션 검색, `Ctrl+,` 설정, `Esc` 중지/패널 닫기), 포커스 링 유지, 상태는 색 + 텍스트 병기.

## 8. 폴더 구조

```
electron/        main.mjs, preload.cjs
server/          index.ts(HTTP+WS) · hub.ts(SessionHub) · rpc.ts(RpcProcess)
                 store.ts(세션 파일) · cli.ts(omp CLI) · agents.ts · remote.ts
                 locate.ts(omp 탐지) · appconfig.ts · protocol.ts(공유 타입)
mock/            mock-omp.mjs (RPC + CLI 모의 구현, 데모/테스트용)
src/             main.tsx · app.tsx · store.ts(클라이언트 상태) · ws.ts
  views/         Chat · Activity · Settings/* · Welcome
  components/    Sidebar · Transcript · ToolCard · Composer · UiRequest
                 ArtifactPanel · AgentsPanel · ModelPicker · Chips …
  lib/           artifacts.ts · markdown.ts · format.ts
scripts/         dev.mjs · build.mjs
docs/            PLAN.md
```

## 9. 구현 단계

| 단계 | 내용 | 완료 기준 |
|---|---|---|
| 0 | 계획서·README | 이 문서 |
| 1 | 스캐폴딩, Bridge 서버, RPC 클라이언트, 모의 omp | 모의 omp로 프롬프트 왕복 |
| 2 | 사이드바·대화·입력창·승인 UI, 저장 세션 읽기/이어받기 | 세션 열고 스트리밍 표시 |
| 3 | 아티팩트 패널 | HTML/SVG/MD 미리보기·버전 |
| 4 | 에이전트 패널·활동 화면 | 서브에이전트 모델/effort 실시간 표시 |
| 5 | 설정: 모델 역할·에이전트·계정·omp 설정 | 값 변경이 `omp config set`으로 기록 |
| 6 | Remote Control | 다른 브라우저에서 페어링 후 제어 |
| 7 | 검증·커밋·푸시 | 브라우저에서 전 화면 동작 확인 |

## 10. 범위 밖 / 로드맵

- 앱 내 Collab 게스트 클라이언트(실행 중 TUI에 직접 붙기)
- 세션 트리(`get_tree`) 시각화와 분기 이동
- 설치 파일 패키징(electron-builder)·자동 업데이트
- MCP 서버·스킬·플러그인 마켓 관리 화면
- 음성(live/dictation), 예약 실행(`/schedule`)
- 로그인된 계정으로 하는 실제 omp 통합 검증(응답 스트리밍, 서브에이전트, 승인) — 기동·조회·세션 생성까지는 omp 19.4.7로 확인했고 나머지는 모의 omp로만 검증했다

---

## v0.2 계획: 설정 보완 · 테마 · 알림 · 휴대폰 앱

### 요구 사항과 구체화

| 요구 | 구체화한 결정 |
|---|---|
| 기능이 잘 동작하는지 확인 | 모의 omp로 전 화면을, 실제 omp 19.4.7로 조회·세션 흐름을 다시 점검한다. 원격 접근 제한은 스크립트로 회귀 확인한다. |
| 테마 설정 | 설정 › **화면** 탭. 모드(시스템·라이트·다크), 강조 색 6종, 글자 크기 3단계. 기기별로 저장해 PC와 휴대폰을 따로 둘 수 있게 한다. |
| omp 설정 누락 점검 | 실제 omp의 설정 689개를 기준으로 대조한다. 발견한 문제: 선택형(enum) 설정의 선택지가 JSON 목록에 없어 글 상자로 보였다 → 일반 목록에서 선택지와 omp의 분류를 읽어 합친다. 설정 밖 관리 대상인 MCP 서버·플러그인·스킬은 **확장** 탭을 새로 둔다. omp 업데이트 확인을 일반 탭에 넣는다. |
| 알림 | 설정 › **알림** 탭. 응답 완료, 확인 필요(승인·질문), 오류, 서브에이전트 완료. 보고 있는 대화는 울리지 않고, 앱 안 다른 화면이면 화면 안 알림, 창이 가려졌으면 시스템 알림과 작업 표시줄 깜빡임. 읽지 않은 세션은 목록에 점. |
| 휴대폰 앱 (S26, Z Fold 8 등) | 같은 웹 UI를 화면 폭에 맞게 바꾸고, 이를 담는 Android 앱을 만든다. 760px 이하는 한 열 + 세션 서랍, 1100px 이하(펼친 폴더블)는 두 열 + 우측 시트. 앱은 가장자리까지 그리기, 접기·펼치기 시 재시작 없음, 뒤로 가기 제스처, 알림을 처리한다. |
| QR로 앱 다운로드 | 설정 › 리모트 › **휴대폰 앱 다운로드** 버튼 → QR 대화상자. PC의 Bridge 서버가 APK를 직접 내보낸다. |
| QR 보안 | 아래 ‘QR 보안 설계’ 참고. |

### 배치

```
설정
├─ 일반        omp 연결 · 업데이트 확인 · 새 세션 기본값
├─ 화면        모드 · 강조 색 · 글자 크기            (기기별, 원격 기기도 사용)
├─ 알림        알릴 일 · 소리 · 권한 · 테스트         (기기별, 원격 기기도 사용)
├─ 모델 역할 / 에이전트 / 계정                       (기존)
├─ 확장        MCP 서버 · 플러그인 · 스킬·명령        (신규)
├─ omp 설정    omp 분류별 전체 설정 · 검색 · 바꾼 것만 보기
├─ 리모트      원격 접속 · 페어링 · 기기 목록 · 휴대폰 앱 다운로드(QR)
└─ 이 기기     원격 기기 전용: 연결 정보 · 연결 해제
```

### QR 보안 설계

1. QR에는 `http://<PC의 LAN 주소>:<포트>/m/<토큰>` 하나만 담는다. 토큰은 144비트 난수이고 **다운로드 페이지와 APK에만** 쓸 수 있다. 페어링 코드, 기기 토큰, 로컬 토큰은 담지 않는다. 따라서 QR을 누가 찍어 가도 세션에 접근할 수 없다.
2. 토큰은 10분 뒤 만료되고, 대화상자를 닫거나 원격 접속을 끄면 즉시 폐기된다. APK는 토큰당 5회까지만 내려받을 수 있다.
3. 틀린 토큰을 10번 받으면 현재 토큰을 폐기한다(추측 방지). 비교는 상수 시간으로 한다.
4. 응답에는 `no-store`, `no-referrer`, `nosniff`, `X-Frame-Options: DENY`를 붙이고, 다운로드 페이지는 외부 자원을 전혀 쓰지 않는 CSP로 내보낸다.
5. 연결이 HTTP이므로 중간에서 파일이 바뀔 가능성에 대비해, PC 화면과 휴대폰 페이지 양쪽에 APK의 SHA-256 지문을 표시해 대조하게 한다.
6. 페어링은 별도 단계로 남긴다: 앱에서 6자리 코드를 입력해야 하고, 코드는 1회용이며 5번 틀리면 교체된다.
7. 앱 쪽: `ompui://connect` 링크는 사설 네트워크 주소만 받고 항상 확인 창을 띄운다. 네이티브 브리지는 최상위 페이지에만 전달하는 임의 키를 요구한다.

### 남은 한계

- 실제 Android 기기에서의 실행 확인, TLS 적용, PC가 직접 보내는 푸시 알림.
