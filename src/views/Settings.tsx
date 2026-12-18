import { ArrowDown, ArrowUp, Bell, Bot, ChevronDown, ChevronRight, ExternalLink, KeyRound, Layers, LogOut, Palette, Pencil, Plus, Puzzle, Radio, RefreshCw, RotateCcw, Search, SlidersHorizontal, Smartphone, Trash2, Wrench } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MODEL_ROLES, type AgentDef, type RemoteStatus } from "../../shared/types";
import { UiRequestCard } from "../components/Chat";
import { EffortChip, EffortSelect, Meter, ModelChip, ModelPicker, StatusDot } from "../components/common";
import { ago, joinSelector, parseSelector, shortPath, until } from "../lib/format";
import { loadOmpText, ompText, t, windowLabel } from "../lib/i18n";
import { call, loadModels, run, setState, toast, useApp } from "../store";
import { Appearance, Device, Extensions, Notifications, PhoneApp, Section } from "./SettingsExtra";

type Cfg = Record<string, { value: any; type: string; description: string; redacted?: boolean; values?: string[]; section?: string; modified?: boolean }>;

function useConfig() {
	const [cfg, setCfg] = useState<Cfg>();
	const [error, setError] = useState<string>();
	const reload = useCallback(async () => {
		try {
			setCfg(await call<Cfg>("config.list"));
			setError(undefined);
		} catch (err: any) {
			setError(String(err.message));
		}
	}, []);
	useEffect(() => {
		void reload();
	}, [reload]);
	const set = useCallback(
		async (key: string, value: unknown) => {
			try {
				await call("config.set", { key, value });
				setCfg(c => (c ? { ...c, [key]: { ...c[key], value, modified: true } } : c));
				toast(t("저장했습니다."));
				return true;
			} catch (err: any) {
				toast(`${key}: ${err.message}`, "error");
				return false;
			}
		},
		[],
	);
	const reset = useCallback(
		async (key: string) => {
			if (await run("config.reset", { key })) await reload();
		},
		[reload],
	);
	return { cfg, error, reload, set, reset };
}

function useModels() {
	const models = useApp(s => s.models);
	useEffect(() => {
		void loadModels();
	}, []);
	return models;
}

function Loading({ error }: { error?: string }) {
	return error ? <div className="banner banner-error">{error}</div> : <div className="empty-note">{t("불러오는 중…")}</div>;
}

// ── 일반 ───────────────────────────────────────────────────────────────────
function General() {
	const hello = useApp(s => s.hello)!;
	const [path, setPath] = useState(hello.config.ompPath ?? "");
	const [update, setUpdate] = useState<{ text: string; upToDate: boolean } | "checking">();
	const checkUpdate = async () => {
		setUpdate("checking");
		setUpdate(await run<{ text: string; upToDate: boolean }>("omp.updateCheck"));
	};
	const save = (patch: Record<string, unknown>) => void run("app.config.set", { patch }).then(r => r && toast(t("저장했습니다.")));
	const omp = hello.omp;
	// Environments whose omp can stand in for this PC's: the distros that have one.
	const mainEnvs = hello.sources.filter(e => e.canRun && (e.kind === "local" || e.kind === "wsl"));
	const app = hello.update;
	const [appCheck, setAppCheck] = useState<"checking" | "none" | "failed">();
	const checkApp = async () => {
		setAppCheck("checking");
		try {
			const r = await call<{ update: { status: string } }>("update.check");
			setAppCheck(r.update.status === "none" ? "none" : undefined);
		} catch {
			setAppCheck("failed");
		}
	};
	const mode = hello.config.ompSource ?? "auto";
	const bundled = omp.bundled;
	const saved = useApp(s => s.saved);
	const [dir, setDir] = useState("");
	const [scanning, setScanning] = useState(false);
	const extra = hello.config.extraAgentDirs ?? [];
	const countOf = (id: string) => saved.filter(s => (s.env ?? "local") === id).length;
	const rescan = async () => {
		setScanning(true);
		await run("sources.refresh");
		setScanning(false);
	};
	return (
		<>
			<Section title="OhmyPiUI" hint={t("이 앱의 버전과 업데이트입니다.")}>
				<div className="kv">
					<span>{t("버전")}</span>
					<span className="status-cell">
						<b>{hello.version}</b>
						{app && app.status !== "none" && app.version ? (
							<span className="pill">{t("새 버전 {v}", { v: app.version })}</span>
						) : appCheck === "none" ? (
							<span className="muted">{t("최신 버전입니다.")}</span>
						) : appCheck === "failed" ? (
							<span className="muted">{t("확인하지 못했습니다. 인터넷 연결을 확인하세요.")}</span>
						) : null}
						<button type="button" className="btn btn-sm" disabled={appCheck === "checking"} onClick={() => void checkApp()}>
							<RefreshCw size={13} className={appCheck === "checking" ? "spin" : ""} /> {t("앱 업데이트 확인")}
						</button>
					</span>
				</div>
				{app && app.status !== "none" && <small className="muted">{app.canInstall ? t("사이드바 아래의 업데이트 버튼으로 내려받아 설치할 수 있습니다.") : t("사이드바 아래의 버튼이 릴리스 페이지를 엽니다.")}</small>}
			</Section>
			<Section title={t("omp 연결")} hint={t("OhmyPiUI는 omp를 자식 프로세스(RPC 모드)로 실행합니다.")}>
				<div className="kv">
					<span>{t("상태")}</span>
					<span className="status-cell">
						<StatusDot status={omp.found ? "ready" : "error"} />
						{omp.found ? (omp.demo ? t("데모 모드 (모의 omp)") : t("연결됨")) : t("실행 파일을 찾지 못함")}
					</span>
					<span>{t("실행 파일")}</span>
					<span className="mono">{omp.path ?? "–"}</span>
					<span>{t("종류")}</span>
					<span>{omp.origin === "bundled" ? (bundled?.packed ? t("내장 (앱에 포함)") : t("내장 (서브모듈)")) : omp.origin === "installed" ? t("이 PC에 설치된 omp") : omp.origin === "demo" ? t("데모") : "–"}</span>
					<span>{t("버전")}</span>
					<span>
						<span className="mono">{omp.version ?? "–"}</span>
						{omp.found && (
							<button type="button" className="btn btn-sm" disabled={update === "checking"} onClick={() => void checkUpdate()}>
								<RefreshCw size={12} className={update === "checking" ? "spin" : ""} /> {t("업데이트 확인")}
							</button>
						)}
					</span>
					<span>{t("상태 폴더")}</span>
					<span className="mono">{shortPath(omp.agentDir, hello.home)}</span>
				</div>
				{update && update !== "checking" && (
					<div className={`banner col ${update.upToDate ? "" : "banner-warn"}`}>
						<span style={{ whiteSpace: "pre-wrap" }}>{update.text}</span>
						{!update.upToDate && (
							<span>
								{t("설치하려면 터미널에서 다음을 실행하세요:")} <code>omp update</code>
							</span>
						)}
					</div>
				)}
				<div className="setting">
					<div>
						<b>{t("omp 실행 방식")}</b>
						<small className="muted" style={{ display: "block" }}>
							{t("자동: 설치된 omp가 있으면 그것을, 없으면 OhmyPiUI에 서브모듈로 들어 있는 내장 omp를 씁니다.")}
						</small>
					</div>
					<div className="seg">
						{(
							[
								["auto", t("자동")],
								["installed", t("설치된 omp")],
								["bundled", t("내장 omp")],
							] as const
						).map(([id, label]) => (
							<button type="button" key={id} className={mode === id ? "on" : ""} onClick={() => save({ ompSource: id })}>
								{label}
							</button>
						))}
					</div>
				</div>
				{bundled && (
					<div className={`banner col ${bundled.ready ? "" : "banner-warn"}`}>
						<span>
							<b>{t("내장 omp")}{bundled.version ? ` ${bundled.version}` : ""}</b> — {bundled.ready ? t("준비됨. omp를 따로 설치하지 않아도 사용할 수 있습니다.") : bundled.present ? t("소스는 있지만 아직 준비되지 않았습니다.") : bundled.canSetup ? t("서브모듈을 아직 받지 않았습니다.") : t("이 설치본에는 omp가 들어 있지 않습니다.")}
						</span>
						{!bundled.ready && !bundled.canSetup && !bundled.present && (
							<span>
								{t("omp를 설치하려면 PowerShell에서 다음을 실행한 뒤 앱을 다시 시작하세요:")} <code>irm https://omp.sh/install.ps1 | iex</code>
							</span>
						)}
						{!bundled.ready && (bundled.canSetup || bundled.present) && (
							<span>
								{t("런타임(Bun)과 의존성을 받아 준비하려면 OhmyPiUI 폴더에서 다음을 한 번 실행하세요:")} <code>npm run omp:setup</code>
							</span>
						)}
					</div>
				)}
				<div className="field">
					<label htmlFor="omp-path">{t("omp 경로 직접 지정")}</label>
					<div className="row">
						<input id="omp-path" className="input mono grow" value={path} onChange={e => setPath(e.target.value)} placeholder={t("비워 두면 자동 탐지 (%LOCALAPPDATA%\\omp\\omp.exe, PATH, ~/.bun/bin)")} />
						<button type="button" className="btn" onClick={() => save({ ompPath: path.trim() || undefined })}>
							{t("적용")}
						</button>
					</div>
				</div>
				<label className="switch-row">
					<span>
						<b>{t("데모 모드")}</b>
						<small>{t("내장 모의 omp를 사용합니다. 실제 모델은 호출되지 않고, 상태는 ~/.ompui/demo에만 저장됩니다.")}</small>
					</span>
					<input type="checkbox" className="switch" checked={omp.demo} disabled={omp.demo && !hello.config.demo} title={omp.demo && !hello.config.demo ? t("--demo 옵션으로 실행 중입니다.") : undefined} onChange={e => save({ demo: e.target.checked })} />
				</label>
			</Section>
			<Section
				title={t("세션 소스")}
				hint={t("이 PC 외에 WSL 배포판, 다른 omp 프로필, 직접 추가한 폴더의 omp 세션도 목록에 불러옵니다. 세션은 그 세션이 있던 환경의 omp로 이어집니다.")}
				actions={
					<button type="button" className="btn btn-sm" disabled={scanning} onClick={() => void rescan()}>
						<RefreshCw size={12} className={scanning ? "spin" : ""} /> {t("다시 찾기")}
					</button>
				}
			>
				{hello.sources.map(src => (
					<div key={src.id} className="ext-row">
						<div className="col">
							<b>
								{src.label} <span className="badge badge-muted">{countOf(src.id)}</span>
							</b>
							<small className="mono">{src.agentDir}</small>
							{src.note && <small>{src.note}</small>}
						</div>
						{src.kind === "dir" && (
							<button type="button" className="btn btn-sm" onClick={() => save({ extraAgentDirs: extra.filter(d => `dir:${d}` !== src.id) })}>
								{t("제거")}
							</button>
						)}
					</div>
				))}
				<label className="switch-row">
					<span>
						<b>{t("WSL 배포판 검색")}</b>
						<small>{t("앱을 켤 때 WSL 배포판에서 omp 세션을 찾습니다. 꺼져 있던 배포판은 이때 시작됩니다 (Docker Desktop용 배포판은 건너뜀).")}</small>
					</span>
					<input type="checkbox" className="switch" checked={hello.config.scanWsl !== false} onChange={e => save({ scanWsl: e.target.checked })} />
				</label>
				<div className="field">
					<label htmlFor="extra-dir">{t("omp 폴더 추가")}</label>
					<div className="row">
						<input id="extra-dir" className="input mono grow" value={dir} onChange={e => setDir(e.target.value)} placeholder={t("다른 .omp 폴더 또는 그 안의 agent 폴더 경로 (네트워크 드라이브, 다른 사용자 등)")} />
						<button
							type="button"
							className="btn"
							disabled={!dir.trim() || extra.includes(dir.trim())}
							onClick={() => {
								save({ extraAgentDirs: [...extra, dir.trim()] });
								setDir("");
							}}
						>
							{t("추가")}
						</button>
					</div>
				</div>
			</Section>
			{mainEnvs.length > 1 && (
				<Section title={t("omp 환경")} hint={t("omp CLI를 WSL에서 쓰고 있다면 그 배포판을 고르세요. 계정(로그인), 모델, omp 설정, 플러그인, 사용량이 CLI와 같아지고, 새 세션도 기본으로 그곳에서 실행됩니다.")}>
					<div className="field">
						<label htmlFor="primary-env">{t("로그인과 설정을 가져올 omp")}</label>
						<select
							id="primary-env"
							className="input"
							value={mainEnvs.some(e => e.id === hello.config.primaryEnv) ? hello.config.primaryEnv : "local"}
							onChange={e => void run("app.config.set", { patch: { primaryEnv: e.target.value } }).then(r => r && window.location.reload())}
						>
							{mainEnvs.map(e => (
								<option key={e.id} value={e.id}>
									{e.kind === "local" ? t("이 PC") : e.label}
								</option>
							))}
						</select>
						{hello.config.primaryEnv && hello.config.primaryEnv !== "local" && !mainEnvs.some(e => e.id === hello.config.primaryEnv) && (
							<small className="muted">{t("고른 환경을 지금 찾을 수 없습니다. WSL이 켜져 있는지 확인하세요.")}</small>
						)}
					</div>
				</Section>
			)}
			<Section title={t("새 세션 기본값")}>
				<div className="field">
					<label htmlFor="approval">{t("도구 승인 방식")}</label>
					<select id="approval" className="input" value={hello.config.approvalMode ?? ""} onChange={e => save({ approvalMode: e.target.value })}>
						<option value="">{t("omp 설정 따름 (tools.approvalMode)")}</option>
						<option value="always-ask">{t("항상 묻기")}</option>
						<option value="always-ask-cached">{t("항상 묻기 (승인 기억)")}</option>
						<option value="write">{t("쓰기 작업만 묻기")}</option>
						<option value="yolo">{t("묻지 않음 (yolo)")}</option>
					</select>
					<small className="muted">{t("새로 시작하는 세션부터 적용됩니다. 승인 요청은 대화 화면에 카드로 나타납니다.")}</small>
				</div>
			</Section>
		</>
	);
}

// ── 모델 역할 ──────────────────────────────────────────────────────────────
function SelectorEditor({ value, onChange, models, allowClear = true }: { value?: string; onChange: (v: string) => void; models: any[]; allowClear?: boolean }) {
	const { model, level } = parseSelector(value);
	const info = models.find(m => `${m.provider}/${m.id}` === model);
	return (
		<div className="row selector">
			<ModelPicker models={models} value={model || undefined} allowClear={allowClear} placeholder={t("지정 안 함")} onPick={k => onChange(joinSelector(k, k ? level : ""))} />
			<EffortSelect value={level || undefined} allowInherit levels={info?.thinking?.efforts?.length ? ["off", ...info.thinking.efforts] : undefined} onChange={l => model && onChange(joinSelector(model, l))} />
		</div>
	);
}

function Roles() {
	const { cfg, error, set } = useConfig();
	const models = useModels();
	if (!cfg) return <Loading error={error} />;
	const roles: Record<string, string> = cfg.modelRoles?.value ?? {};
	const custom = Object.keys(roles).filter(r => !MODEL_ROLES.some(m => m.id === r));
	const update = (role: string, v: string) => {
		const next = { ...roles };
		if (v) next[role] = v;
		else delete next[role];
		void set("modelRoles", next);
	};
	const rows = [...MODEL_ROLES, ...custom.map(id => ({ id, label: id, hint: "사용자 정의 역할", kind: false }))];
	return (
		<Section title={t("모델 역할")} hint={t("omp는 작업 종류마다 역할(role)을 쓰고, 역할마다 모델과 effort를 따로 둘 수 있습니다. 에이전트는 @smol 같은 별칭으로 역할을 참조합니다.")}>
			<table className="table table-form">
				<thead>
					<tr>
						<th>{t("역할")}</th>
						<th>{t("쓰이는 곳")}</th>
						<th>{t("모델 · effort")}</th>
					</tr>
				</thead>
				<tbody>
					{rows.map(r => (
						<tr key={r.id}>
							<td>
								<b>{r.label}</b> <span className="mono muted">@{r.id}</span>
							</td>
							<td className="muted">{t(r.hint)}</td>
							<td>
								<SelectorEditor models={models} value={roles[r.id]} onChange={v => update(r.id, v)} />
							</td>
						</tr>
					))}
				</tbody>
			</table>
			<p className="muted foot">
				{t("저장 위치:")} <span className="mono">modelRoles</span> ({cfg.modelRoleStorage?.value === "project" ? t("프로젝트 config.yml") : t("전역 config.yml")}). {t("비워 둔 역할은 omp 기본 규칙에 따라 다른 역할로 대체됩니다.")}
			</p>
		</Section>
	);
}

// ── 에이전트 ───────────────────────────────────────────────────────────────
/** Form for a custom agent: what it is for, which model and effort it runs on, and its instructions. */
function AgentEditor({ agent, models, taken, onClose, onSaved }: { agent?: AgentDef; models: any[]; taken: string[]; onClose: () => void; onSaved: () => void }) {
	const first = (agent?.model ?? "").split(",")[0].trim();
	const [name, setName] = useState(agent?.name ?? "");
	const [description, setDescription] = useState(agent?.description ?? "");
	const [model, setModel] = useState(parseSelector(first).model);
	const [thinking, setThinking] = useState(agent?.thinking || parseSelector(first).level);
	const [prompt, setPrompt] = useState("");
	const [busy, setBusy] = useState(false);
	const [ready, setReady] = useState(!agent?.path);
	useEffect(() => {
		if (!agent?.path) return;
		void run<{ prompt: string }>("agents.read", { path: agent.path }).then(r => {
			if (r) setPrompt(r.prompt);
			setReady(true);
		});
	}, [agent?.path]);
	const info = models.find(m => `${m.provider}/${m.id}` === model);
	const clash = !agent && taken.includes(name.trim());
	const valid = /^[a-z0-9][a-z0-9_-]{0,47}$/.test(name.trim()) && !clash && description.trim().length > 0;
	const save = async () => {
		setBusy(true);
		// A model the picker does not list (a role alias such as @smol) is kept as it was written.
		const r = await run("agents.save", { agent: { path: agent?.path, name: name.trim(), description: description.trim(), model, thinking, prompt } });
		setBusy(false);
		if (r) {
			toast(agent ? t("에이전트를 저장했습니다.") : t("에이전트를 추가했습니다. 새로 시작하는 세션부터 쓸 수 있습니다."));
			onSaved();
		}
	};
	return (
		<div className="modal-backdrop">
			<div className="modal modal-form" role="dialog" aria-label={agent ? t("에이전트 편집") : t("에이전트 추가")}>
				<h3>{agent ? t("에이전트 편집") : t("에이전트 추가")}</h3>
				<div className="field">
					<label htmlFor="agent-name">{t("이름")}</label>
					<input id="agent-name" className="input mono" value={name} disabled={!!agent} placeholder="doc-writer" onChange={e => setName(e.target.value.toLowerCase())} />
					<small className={clash ? "error-text" : "muted"}>{clash ? t("같은 이름의 에이전트가 이미 있습니다.") : t("영문 소문자·숫자·-·_ 만 사용. 메인 에이전트가 이 이름으로 작업을 맡깁니다.")}</small>
				</div>
				<div className="field">
					<label htmlFor="agent-desc">{t("설명")}</label>
					<textarea id="agent-desc" className="input" rows={2} value={description} placeholder={t("예: 변경된 코드에 맞춰 README와 문서를 고치는 에이전트")} onChange={e => setDescription(e.target.value)} />
					<small className="muted">{t("어떤 일에 쓰는 에이전트인지 적습니다. omp는 이 설명을 보고 맡길 일을 정합니다.")}</small>
				</div>
				<div className="field">
					<label>{t("모델 · effort")}</label>
					<div className="row selector">
						<ModelPicker models={models} value={model || undefined} allowClear placeholder={t("세션 모델 상속")} onPick={k => setModel(k)} />
						<EffortSelect value={thinking || undefined} allowInherit levels={info?.thinking?.efforts?.length ? ["off", ...info.thinking.efforts] : undefined} onChange={l => setThinking(l)} />
					</div>
					{model && !info && (
						<small className="muted">
							{t("현재 값:")} <span className="mono">{model}</span>
						</small>
					)}
				</div>
				<div className="field">
					<label htmlFor="agent-prompt">{t("지침")}</label>
					<textarea id="agent-prompt" className="input mono" rows={9} value={prompt} disabled={!ready} placeholder={t("이 에이전트가 따라야 할 역할, 작업 방식, 결과 형식을 적습니다.")} onChange={e => setPrompt(e.target.value)} />
				</div>
				<div className="row end">
					<button type="button" className="btn" onClick={onClose}>
						{t("취소")}
					</button>
					<button type="button" className="btn btn-primary" disabled={!valid || busy || !ready} onClick={() => void save()}>
						{t("저장")}
					</button>
				</div>
			</div>
		</div>
	);
}

function Agents() {
	const { cfg, error, set } = useConfig();
	const models = useModels();
	const [agents, setAgents] = useState<AgentDef[]>();
	const [editing, setEditing] = useState<{ agent?: AgentDef }>();
	const loadAgents = useCallback(() => void run<{ agents: AgentDef[] }>("agents.list").then(r => r && setAgents(r.agents)), []);
	useEffect(() => {
		loadAgents();
	}, [loadAgents]);
	if (!cfg || !agents) return <Loading error={error} />;
	const removeAgent = async (a: AgentDef) => {
		if (!a.path || !window.confirm(t("‘{name}’ 에이전트를 삭제할까요? 에이전트 파일이 지워지며 되돌릴 수 없습니다.", { name: a.name }))) return;
		if (await run("agents.delete", { path: a.path })) {
			toast(t("에이전트를 삭제했습니다."));
			loadAgents();
		}
	};
	const overrides: Record<string, string | string[]> = cfg["task.agentModelOverrides"]?.value ?? {};
	const disabled: string[] = cfg["task.disabledAgents"]?.value ?? [];
	const roles: Record<string, string> = cfg.modelRoles?.value ?? {};
	const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

	/** What the agent will actually run on, following @role aliases one step. */
	const effective = (a: AgentDef): string | undefined => {
		const sel = one(overrides[a.name]) ?? a.model?.split(",")[0]?.trim();
		if (!sel) return undefined;
		const { model, level } = parseSelector(sel);
		if (model.startsWith("@")) {
			const target = roles[model.slice(1)];
			if (!target) return undefined;
			const tgt = parseSelector(target);
			return joinSelector(tgt.model, level || tgt.level);
		}
		return sel;
	};

	return (
		<>
			{editing && (
				<AgentEditor
					agent={editing.agent}
					models={models}
					taken={agents.map(a => a.name)}
					onClose={() => setEditing(undefined)}
					onSaved={() => {
						setEditing(undefined);
						loadAgents();
					}}
				/>
			)}
			<Section
				title={t("에이전트별 모델")}
				hint={t("서브에이전트마다 모델과 effort를 재정의합니다. 재정의가 없으면 에이전트 정의의 기본값(대개 역할 별칭)을 따릅니다.")}
				actions={
					<button type="button" className="btn btn-primary" onClick={() => setEditing({})}>
						<Plus size={14} /> {t("에이전트 추가")}
					</button>
				}
			>
				<div className="agent-grid">
					{agents.map(a => {
						const off = disabled.includes(a.name);
						const eff = effective(a);
						const effParsed = parseSelector(eff);
						return (
							<div key={a.name} className={`agent-def ${off ? "off" : ""}`}>
								<div className="agent-def-head">
									<Bot size={16} />
									<b>{a.name}</b>
									<span className={`tag tag-${a.source}`}>{a.source === "bundled" ? t("기본 제공") : a.source === "user" ? t("사용자") : t("프로젝트")}</span>
									<span className="grow" />
									{a.source !== "bundled" && a.path && (
										<>
											<button type="button" className="icon-btn" title={t("편집")} onClick={() => setEditing({ agent: a })}>
												<Pencil size={14} />
											</button>
											<button type="button" className="icon-btn" title={t("삭제")} onClick={() => void removeAgent(a)}>
												<Trash2 size={14} />
											</button>
										</>
									)}
									<input
										type="checkbox"
										className="switch"
										checked={!off}
										title={off ? t("사용 안 함") : t("사용 중")}
										onChange={e => void set("task.disabledAgents", e.target.checked ? disabled.filter(n => n !== a.name) : [...disabled, a.name])}
									/>
								</div>
								<p className="muted">{a.description}</p>
								<div className="kv kv-tight">
									<span>{t("기본값")}</span>
									<span>
										{a.model ? <span className="mono">{a.model}</span> : <span className="muted">{t("세션 모델 상속")}</span>}
										{a.thinking ? <EffortChip level={a.thinking} /> : null}
									</span>
									<span>{t("재정의")}</span>
									<SelectorEditor
										models={models}
										value={one(overrides[a.name])}
										onChange={v => {
											const next = { ...overrides };
											if (v) next[a.name] = v;
											else delete next[a.name];
											void set("task.agentModelOverrides", next);
										}}
									/>
									<span>{t("실제 실행")}</span>
									<span>
										{eff ? (
											<>
												<ModelChip model={effParsed.model} /> <EffortChip level={effParsed.level || a.thinking} />
											</>
										) : (
											<span className="muted">{t("세션 모델 상속")}</span>
										)}
									</span>
								</div>
							</div>
						);
					})}
				</div>
				<p className="muted foot">
					{t("저장 위치:")} <span className="mono">task.agentModelOverrides</span>, <span className="mono">task.disabledAgents</span>. {t("커스텀 에이전트 파일 위치:")} <span className="mono">~/.omp/agent/agents/*.md</span> {t("또는 프로젝트의")} <span className="mono">.omp/agents/*.md</span>
				</p>
			</Section>
			<Section title={t("서브에이전트 실행 한도")}>
				<div className="form-grid">
					{(["task.maxConcurrency", "task.maxRecursionDepth"] as const).map(k => (
						<NumberField key={k} label={ompText(k, cfg[k]?.description) ?? k} value={cfg[k]?.value} onSave={v => set(k, v)} />
					))}
					<div className="field">
						<label>{ompText("task.maxEffort", cfg["task.maxEffort"]?.description) ?? t("서브에이전트 effort 상한")}</label>
						<EffortSelect value={cfg["task.maxEffort"]?.value} levels={["minimal", "low", "medium", "high", "xhigh", "max"]} onChange={l => void set("task.maxEffort", l)} />
					</div>
				</div>
			</Section>
		</>
	);
}

function NumberField({ label, value, onSave }: { label: string; value: number; onSave: (v: number) => void }) {
	const [v, setV] = useState(String(value ?? ""));
	useEffect(() => setV(String(value ?? "")), [value]);
	return (
		<div className="field">
			<label>{label}</label>
			<input className="input num" type="number" value={v} onChange={e => setV(e.target.value)} onBlur={() => v !== String(value) && v !== "" && onSave(Number(v))} />
		</div>
	);
}

// ── 계정 ───────────────────────────────────────────────────────────────────
type Identity = { email?: string; accountId?: string; projectId?: string; orgId?: string };
const ID_FIELDS = ["email", "accountId", "projectId", "orgId"] as const;
/** omp's own rule: every field the selector names must equal the account's. */
const selects = (sel: Identity | undefined, id: Identity) => !!sel && ID_FIELDS.some(k => sel[k]) && ID_FIELDS.every(k => sel[k] === undefined || sel[k] === id[k]);

/**
 * Two logins can share an e-mail (a personal plan and a team seat, say). omp refuses a policy whose
 * selector fits more than one stored account, so fields are added until the selector fits one.
 */
function selectorFor(id: Identity, all: Identity[]): Identity {
	const sel: Identity = id.email ? { email: id.email } : id.accountId ? { accountId: id.accountId } : id.projectId ? { projectId: id.projectId } : {};
	for (const k of ["orgId", "accountId", "projectId"] as const) {
		if (all.filter(o => selects(sel, o)).length <= 1) break;
		if (id[k] && !sel[k]) sel[k] = id[k];
	}
	return sel;
}

interface Account {
	provider: string;
	label: string;
	/** Selector written to auth.accountPolicies: the fewest identity fields that single this account out. */
	match: Identity;
	/** Everything omp reported about who this account is. */
	id: Identity;
	org?: string;
	plan?: string;
	limits: any[];
	policy?: any;
}

/** omp prints its bundled source around an error; keep the sentence that says what went wrong. */
function briefError(text: string): string {
	const m = /(?:[A-Z][A-Za-z]*Error|error): ([^\n]+?)(?: at [\w.<>]+ \(|\n|$)/.exec(text);
	return (m?.[1] ?? text).slice(0, 400);
}

const STATE_LABEL: Record<string, string> = { eligible: "사용 가능", "inside-reserve": "예약분 진입", exhausted: "소진", unknown: "알 수 없음" };

function Accounts() {
	const { cfg, error, set } = useConfig();
	const util = useApp(s => s.lives.util);
	const [usage, setUsage] = useState<any>();
	const [usageError, setUsageError] = useState<string>();
	const [providers, setProviders] = useState<any[]>([]);
	const [pick, setPick] = useState("");
	const [busy, setBusy] = useState(false);
	const [manage, setManage] = useState<{ provider: string; accounts: any[] }>();
	const appConfig = useApp(s => s.hello?.config);

	const reload = useCallback(async () => {
		try {
			setUsage(await call("usage.get"));
			setUsageError(undefined);
		} catch (err: any) {
			setUsageError(String(err.message));
		}
		const p = await run<{ providers: any[] }>("util.rpc", { cmd: { type: "get_login_providers" } });
		if (p) setProviders(p.providers);
	}, []);
	useEffect(() => {
		void reload();
	}, [reload]);

	const byProvider = useMemo(() => {
		const out = new Map<string, Account[]>();
		for (const r of usage?.reports ?? []) {
			const scope = (r.limits ?? []).find((l: any) => l.scope)?.scope ?? {};
			const id: Identity = {
				email: r.email ?? r.metadata?.email,
				accountId: r.accountId ?? r.metadata?.accountId ?? scope.accountId,
				projectId: r.projectId ?? r.metadata?.projectId ?? scope.projectId,
				orgId: r.orgId ?? r.metadata?.orgId ?? scope.orgId,
			};
			const acc: Account = { provider: r.provider, label: id.email ?? id.accountId ?? t("계정"), match: {}, id, org: r.orgName ?? r.metadata?.orgName, plan: r.metadata?.subscriptionPlan, limits: r.limits ?? [], policy: r.policy };
			out.set(r.provider, [...(out.get(r.provider) ?? []), acc]);
		}
		for (const list of out.values()) {
			const ids = list.map(a => a.id);
			for (const a of list) a.match = selectorFor(a.id, ids);
			list.sort((a, b) => (b.policy?.priority ?? 0) - (a.policy?.priority ?? 0));
		}
		return [...out.entries()];
	}, [usage]);

	if (!cfg) return <Loading error={error} />;
	const policies: any[] = cfg["auth.accountPolicies"]?.value ?? [];
	const same = (p: any, a: Account) => p.provider === a.provider && selects(p.account, a.id);
	// A saved selector that fits several accounts makes omp reject the whole configuration.
	const ambiguous = byProvider.filter(([provider, list]) => policies.some(p => p.provider === provider && list.filter(a => selects(p.account, a.id)).length > 1));
	const broken = /auth\.accountPolicies\[(\d+)\]\.account matches \d+ stored/.exec(usageError ?? "");
	const stuck = ambiguous.length > 0 || !!broken;
	const repair = async () => {
		// With the accounts on screen every selector is rewritten to be unique; without them
		// (omp would not even report usage) the entry it complained about is dropped.
		if (ambiguous.length) {
			const fixed = ambiguous.flatMap(([provider, list]) => list.map((a, i) => ({ ...(policies.find(p => same(p, a)) ?? {}), provider, account: a.match, priority: (list.length - i) * 10 })));
			const names = new Set(ambiguous.map(([provider]) => provider));
			if (await set("auth.accountPolicies", [...policies.filter(p => !names.has(p.provider)), ...fixed])) await reload();
		} else if (broken) {
			if (await run("accounts.repair")) await reload();
		}
	};

	const writePolicies = async (provider: string, ordered: Account[], patch?: { acc: Account; reservePct?: number }) => {
		// omp gave nothing that tells these accounts apart; a policy for them would break its configuration.
		if (ordered.some(a => ordered.filter(o => selects(a.match, o.id)).length > 1)) {
			toast(t("omp가 이 계정들을 구분할 정보를 주지 않아, 계정별 우선순위·예약 비율을 저장할 수 없습니다."), "error");
			return;
		}
		const others = policies.filter(p => p.provider !== provider);
		const mine = ordered.map((a, i) => {
			const prev = policies.find(p => same(p, a)) ?? {};
			const entry: any = { ...prev, provider, account: a.match, priority: (ordered.length - i) * 10 };
			if (patch && patch.acc === a) {
				if (patch.reservePct == null) delete entry.reservePct;
				else entry.reservePct = patch.reservePct;
			}
			return entry;
		});
		if (await set("auth.accountPolicies", [...others, ...mine])) await reload();
	};

	const login = async () => {
		if (!pick) return;
		setBusy(true);
		const r = await run("util.rpc", { cmd: { type: "login", providerId: pick } });
		setBusy(false);
		if (r) {
			toast(t("로그인이 완료되었습니다."));
			await reload();
		}
	};

	return (
		<>
			<Section
				title={t("계정과 사용량")}
				hint={t("같은 제공자에 여러 계정을 등록하면 omp가 사용량을 보고 계정을 고릅니다. 위에 있는 계정일수록 먼저 쓰이고, 예약 비율 아래로 남으면 다음 계정으로 넘어갑니다.")}
				actions={
					<button type="button" className="btn" onClick={() => void reload()}>
						<RefreshCw size={14} /> {t("새로 고침")}
					</button>
				}
			>
				{stuck && (
					<div className="banner banner-warn banner-row">
						<span>{t("같은 이메일로 로그인한 계정이 여러 개라서, 저장된 계정 설정이 어느 계정을 가리키는지 omp가 구분하지 못합니다. 조직 정보를 더해 계정마다 따로 가리키도록 고칩니다.")}</span>
						<button type="button" className="btn btn-sm btn-primary" onClick={() => void repair()}>
							{t("설정 고치기")}
						</button>
					</div>
				)}
				{usageError && !stuck && <div className="banner banner-error">{briefError(usageError)}</div>}
				{!usage && !usageError && <div className="empty-note">{t("사용량을 불러오는 중…")}</div>}
				{byProvider.map(([provider, list]) => (
					<div key={provider} className="provider">
						<div className="provider-head">
							<KeyRound size={15} />
							<b>{providers.find(p => p.id === provider)?.name ?? provider}</b>
							<span className="muted">{t("계정 {n}개", { n: list.length })}</span>
							<span className="grow" />
							<button
								type="button"
								className="btn btn-sm"
								onClick={() => void run<{ accounts: any[] }>("util.rpc", { cmd: { type: "get_logout_accounts", providerId: provider } }).then(r => r && setManage({ provider, accounts: r.accounts }))}
							>
								<LogOut size={13} /> {t("로그아웃…")}
							</button>
						</div>
						{list.map((a, i) => (
							<div key={`${a.label}-${a.id.orgId ?? a.id.accountId ?? i}`} className="account">
								<div className="account-order">
									<span className="rank num">{i + 1}</span>
									<button type="button" className="icon-btn" disabled={i === 0} title={t("우선순위 올리기")} onClick={() => void writePolicies(provider, [...list.slice(0, i - 1), a, list[i - 1], ...list.slice(i + 1)])}>
										<ArrowUp size={13} />
									</button>
									<button type="button" className="icon-btn" disabled={i === list.length - 1} title={t("우선순위 내리기")} onClick={() => void writePolicies(provider, [...list.slice(0, i), list[i + 1], a, ...list.slice(i + 2)])}>
										<ArrowDown size={13} />
									</button>
								</div>
								<div className="account-main">
									<div className="account-title">
										<b>{a.label}</b>
										{a.org && list.some(o => o !== a && o.label === a.label) && <span className="muted">{a.org}</span>}
										{a.plan && <span className="tag">{a.plan}</span>}
										{a.policy?.state && <span className={`tag tag-state-${a.policy.state}`}>{STATE_LABEL[a.policy.state] ? t(STATE_LABEL[a.policy.state]) : a.policy.state}</span>}
									</div>
									<div className="limits">
										{a.limits.map((l: any) => {
											const frac = l.amount?.usedFraction ?? (l.amount?.limit ? l.amount.used / l.amount.limit : 0);
											return (
												<div key={l.id} className="limit">
													<span className="limit-label">{windowLabel(l.window?.label ?? l.label)}</span>
													<Meter value={frac * 100} />
													<span className="num limit-pct">{Math.round(frac * 100)}%</span>
													<small className="muted">{until(l.window?.resetsAt)}</small>
												</div>
											);
										})}
										{!a.limits.length && <small className="muted">{t("사용량 정보를 제공하지 않는 계정입니다.")}</small>}
									</div>
								</div>
								<div className="account-reserve">
									<label htmlFor={`rsv-${provider}-${i}`}>{t("예약 %")}</label>
									<input
										id={`rsv-${provider}-${i}`}
										className="input input-sm num"
										type="number"
										min={0}
										max={100}
										defaultValue={a.policy?.reserveSource === "override" ? a.policy.reservePct : ""}
										placeholder={String(cfg["retry.usageReservePct"]?.value ?? 10)}
										onBlur={e => {
											const v = e.target.value === "" ? undefined : Math.max(0, Math.min(100, Number(e.target.value)));
											const cur = a.policy?.reserveSource === "override" ? a.policy?.reservePct : undefined;
											if (v !== cur) void writePolicies(provider, list, { acc: a, reservePct: v });
										}}
									/>
								</div>
							</div>
						))}
					</div>
				))}
				{(usage?.accountsWithoutUsage ?? []).length > 0 && (
					<div className="provider">
						<div className="provider-head">
							<b>{t("사용량 정보가 없는 계정")}</b>
						</div>
						<div className="fchips">
							{usage.accountsWithoutUsage.map((a: any, i: number) => (
								<span key={i} className="chip">
									{a.provider} · {a.email ?? (a.type === "api_key" ? t("API 키") : a.type)}
								</span>
							))}
						</div>
					</div>
				)}
				<p className="muted foot">
					{t("저장 위치:")} <span className="mono">auth.accountPolicies</span> (priority · reservePct). {t("자격 증명은 omp가 관리하며 이 앱은 저장소를 직접 읽지 않습니다.")}
				</p>
			</Section>

			<Section title={t("사용량 한도에 걸렸을 때")} hint={t("새로 시작하는 세션부터 적용됩니다.")}>
				<label className="switch-row">
					<span>
						<b>{t("한도 초기화 시 자동 계속")}</b>
						<small>{t("쓸 수 있는 계정이 모두 한도에 걸리면 작업을 끝내지 않고, 한도가 초기화되는 시각까지 기다렸다가 이어서 진행합니다. 기다리는 동안 대화 화면에서 중지할 수 있습니다.")}</small>
					</span>
					<input type="checkbox" className="switch" checked={appConfig?.autoContinue !== false} onChange={e => void run("app.config.set", { patch: { autoContinue: e.target.checked } })} />
				</label>
				<label className="switch-row">
					<span>
						<b>{t("초기화권은 승인한 뒤에만 사용")}</b>
						<small>{t("저장된 한도 초기화권(reset)을 omp나 에이전트가 알아서 쓰지 못하게 합니다. 쓸 일이 생기면 대화 화면에 승인 카드가 뜨고, ‘이번 한 번 사용’을 눌러야만 사용됩니다. 끄면 omp 설정(codexResets.*, claudeResets.*)을 그대로 따릅니다.")}</small>
					</span>
					<input type="checkbox" className="switch" checked={appConfig?.resetConfirm !== false} onChange={e => void run("app.config.set", { patch: { resetConfirm: e.target.checked } })} />
				</label>
			</Section>

			<Section title={t("계정 추가")} hint={t("로그인은 omp가 진행합니다. 브라우저 창이 열리면 인증을 마치세요.")}>
				<div className="row">
					<select className="input grow" value={pick} onChange={e => setPick(e.target.value)} aria-label={t("제공자")}>
						<option value="">{t("제공자 선택")}</option>
						{providers
							.filter(p => p.available !== false)
							.map(p => (
								<option key={p.id} value={p.id}>
									{p.name}
									{p.authenticated ? ` (${t("로그인됨 — 계정 추가")})` : ""}
								</option>
							))}
					</select>
					<button type="button" className="btn btn-primary" disabled={!pick || busy} onClick={() => void login()}>
						{busy ? t("진행 중…") : t("로그인")}
					</button>
				</div>
				{util?.uiRequests.map(r => (
					<UiRequestCard key={r.id} liveId="util" req={r} />
				))}
			</Section>

			<Section title={t("계정 선택 정책")}>
				<div className="form-grid">
					<NumberField label={ompText("retry.usageReservePct", cfg["retry.usageReservePct"]?.description) ?? t("기본 예약 비율 (%)")} value={cfg["retry.usageReservePct"]?.value} onSave={v => set("retry.usageReservePct", v)} />
					<EnumField cfg={cfg} k="retry.usageReservePolicy" set={set} />
					<EnumField cfg={cfg} k="usage.refreshInterval" set={set} />
					<BoolField cfg={cfg} k="retry.usageAwareFallback" set={set} />
				</div>
			</Section>

			{manage && (
				<div className="modal-backdrop">
					<div className="modal" role="dialog" aria-label={t("로그아웃")}>
						<h3>{t("{provider} 계정 로그아웃", { provider: manage.provider })}</h3>
						{manage.accounts.map(a => (
							<div key={a.credentialId} className="row between">
								<span>
									<b>{a.label}</b> <small className="muted">{a.detail}</small>
								</span>
								<button
									type="button"
									className="btn btn-sm btn-danger"
									onClick={() =>
										void run("util.rpc", { cmd: { type: "logout", providerId: manage.provider, credentialId: a.credentialId } }).then(async r => {
											if (!r) return;
											toast(t("{label} 로그아웃했습니다.", { label: a.label }));
											setManage(undefined);
											await reload();
										})
									}
								>
									{t("로그아웃")}
								</button>
							</div>
						))}
						{!manage.accounts.length && <div className="empty-note">{t("로그인된 계정이 없습니다.")}</div>}
						<div className="row end">
							<button type="button" className="btn" onClick={() => setManage(undefined)}>
								{t("닫기")}
							</button>
						</div>
					</div>
				</div>
			)}
		</>
	);
}

// ── omp 설정 (범용 편집기) ─────────────────────────────────────────────────
const enumValues = (type: string): string[] | undefined => /\(([^)]+)\)/.exec(type)?.[1].split("|").map(s => s.trim());
const baseType = (type: string) => type.split(/[\s(]/)[0];

function EnumField({ cfg, k, set }: { cfg: Cfg; k: string; set: (k: string, v: unknown) => Promise<boolean> }) {
	const e = cfg[k];
	if (!e) return null;
	return (
		<div className="field">
			<label>{ompText(k, e.description) || k}</label>
			<select className="input" value={String(e.value ?? "")} onChange={ev => void set(k, ev.target.value)}>
				{(e.values ?? enumValues(e.type) ?? [String(e.value)]).map(v => (
					<option key={v}>{v}</option>
				))}
			</select>
		</div>
	);
}

function BoolField({ cfg, k, set }: { cfg: Cfg; k: string; set: (k: string, v: unknown) => Promise<boolean> }) {
	const e = cfg[k];
	if (!e) return null;
	return (
		<label className="switch-row">
			<span>
				<b>{ompText(k, e.description) || k}</b>
			</span>
			<input type="checkbox" className="switch" checked={!!e.value} onChange={ev => void set(k, ev.target.checked)} />
		</label>
	);
}

function SettingControl({ k, entry, set }: { k: string; entry: Cfg[string]; set: (k: string, v: unknown) => Promise<boolean> }) {
	const type = baseType(entry.type);
	const values = entry.values ?? enumValues(entry.type);
	const [draft, setDraft] = useState(() => (type === "array" || type === "record" ? JSON.stringify(entry.value ?? (type === "array" ? [] : {}), null, 2) : String(entry.value ?? "")));
	useEffect(() => {
		setDraft(type === "array" || type === "record" ? JSON.stringify(entry.value ?? (type === "array" ? [] : {}), null, 2) : String(entry.value ?? ""));
	}, [entry.value, type]);

	if (entry.redacted) return <span className="muted">{t("숨겨진 값 (omp CLI에서 변경)")}</span>;
	if (type === "boolean") return <input type="checkbox" className="switch" checked={!!entry.value} onChange={e => void set(k, e.target.checked)} />;
	if (values)
		return (
			<select className="input input-sm" value={String(entry.value ?? "")} onChange={e => void set(k, e.target.value)}>
				{values.map(v => (
					<option key={v}>{v}</option>
				))}
			</select>
		);
	if (type === "number") return <input className="input input-sm num" type="number" value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => draft !== String(entry.value) && draft !== "" && void set(k, Number(draft))} />;
	if (type === "array" || type === "record") {
		const dirty = draft !== JSON.stringify(entry.value ?? (type === "array" ? [] : {}), null, 2);
		return (
			<div className="json-edit">
				<textarea className="input mono" rows={Math.min(8, draft.split("\n").length + 1)} value={draft} onChange={e => setDraft(e.target.value)} spellCheck={false} />
				{dirty && (
					<button
						type="button"
						className="btn btn-sm btn-primary"
						onClick={() => {
							try {
								void set(k, JSON.parse(draft));
							} catch {
								toast(t("JSON 형식이 올바르지 않습니다."), "error");
							}
						}}
					>
						{t("저장")}
					</button>
				)}
			</div>
		);
	}
	return <input className="input input-sm" value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => draft !== String(entry.value ?? "") && void set(k, draft)} />;
}

/** omp's own setting categories (the headings of `omp config list`). */
const SECTION_LABEL: Record<string, string> = {
	appearance: "화면",
	model: "모델",
	interaction: "상호작용 · 알림",
	context: "컨텍스트",
	memory: "메모리",
	files: "파일 · 편집",
	shell: "셸",
	tools: "도구",
	tasks: "서브에이전트 · 작업",
	providers: "제공자 · 계정",
	internal: "내부",
	"": "기타",
};
const SECTION_ORDER = ["appearance", "model", "interaction", "context", "memory", "files", "shell", "tools", "tasks", "providers", "internal", ""];

function OmpSettings() {
	const { cfg, error, set, reset } = useConfig();
	const [q, setQ] = useState("");
	const [onlyModified, setOnlyModified] = useState(false);
	const [open, setOpen] = useState<Record<string, boolean>>({});
	const total = Object.keys(cfg ?? {}).length;
	const modified = useMemo(() => Object.values(cfg ?? {}).filter(e => e.modified).length, [cfg]);
	const groups = useMemo(() => {
		const out = new Map<string, string[]>();
		const needle = q.trim().toLowerCase();
		for (const [k, e] of Object.entries(cfg ?? {})) {
			if (onlyModified && !e.modified) continue;
			if (needle && !`${k} ${e.description} ${ompText(k) ?? ""} ${(e.values ?? []).join(" ")}`.toLowerCase().includes(needle)) continue;
			const g = e.section ?? "";
			out.set(g, [...(out.get(g) ?? []), k]);
		}
		const rank = (g: string) => (SECTION_ORDER.includes(g) ? SECTION_ORDER.indexOf(g) : SECTION_ORDER.length - 1.5);
		return [...out.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
	}, [cfg, q, onlyModified]);
	if (!cfg) return <Loading error={error} />;
	// Hundreds of rows: sections stay folded unless the list has been narrowed down.
	const narrowed = !!q.trim() || onlyModified;
	return (
		<>
			<div className="settings-search">
				<label className="search">
					<Search size={14} />
					<input value={q} onChange={e => setQ(e.target.value)} placeholder={t("omp 설정 {n}개에서 검색 (이름 · 설명 · 값)", { n: total })} />
				</label>
				<div className="chips">
					<button type="button" className={`fchip ${onlyModified ? "" : "on"}`} onClick={() => setOnlyModified(false)}>
						{t("전체 {n}", { n: total })}
					</button>
					<button type="button" className={`fchip ${onlyModified ? "on" : ""}`} onClick={() => setOnlyModified(true)}>
						{t("내가 바꾼 설정 {n}", { n: modified })}
					</button>
				</div>
			</div>
			{groups.map(([g, keys]) => {
				const shown = narrowed || !!open[g];
				return (
					<section className="card" key={g}>
						<button type="button" className="sect-toggle" aria-expanded={shown} onClick={() => setOpen(o => ({ ...o, [g]: !o[g] }))}>
							{shown ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
							<h3>{SECTION_LABEL[g] != null ? t(SECTION_LABEL[g]) : g}</h3>
							<small>{t("{n}개", { n: keys.length })}</small>
						</button>
						{shown &&
							keys.map(k => (
								<div key={k} className={`setting ${["array", "record"].includes(baseType(cfg[k].type)) ? "setting-block" : ""}`}>
									<div className="setting-text">
										<b>
											{ompText(k, cfg[k].description) || k}
											{cfg[k].modified && <span className="mod-dot" title={t("기본값에서 바꾼 설정")} />}
										</b>
										<small className="mono">{k}</small>
									</div>
									<div className="setting-control">
										<SettingControl k={k} entry={cfg[k]} set={set} />
										<button type="button" className="icon-btn" title={t("기본값으로 되돌리기")} onClick={() => void reset(k)}>
											<RotateCcw size={13} />
										</button>
									</div>
								</div>
							))}
					</section>
				);
			})}
			{!groups.length && <div className="empty-note">{t("일치하는 설정이 없습니다.")}</div>}
		</>
	);
}

// ── 리모트 ─────────────────────────────────────────────────────────────────
function Remote() {
	const remote = useApp(s => s.remote);
	const home = useApp(s => s.hello?.home);
	const [hosts, setHosts] = useState<{ hosts: any[]; error?: string }>();
	const apply = (op: string, params = {}) => void run<RemoteStatus>(op, params).then(r => r && setState({ remote: r }));
	// "anywhere" shows the Tailscale address; it is only offered when this PC has one.
	const [via, setVia] = useState<"lan" | "tailscale">("lan");
	const addresses = remote?.addresses ?? [];
	const tailscale = addresses.filter(a => a.kind === "tailscale");
	const shown = via === "tailscale" && tailscale.length ? tailscale : addresses.filter(a => a.kind === "lan");
	const loadHosts = useCallback(() => void run<{ hosts: any[]; error?: string }>("collab.list").then(r => r && setHosts(r)), []);
	useEffect(() => {
		loadHosts();
	}, [loadHosts]);
	return (
		<>
			<Section title={t("원격 제어")} hint={t("다른 기기(휴대폰·노트북)에서 이 PC의 세션을 보고 제어합니다. 같은 네트워크에서, 또는 Tailscale로 어디서나.")}>
				<label className="switch-row">
					<span>
						<b>{t("원격 접속 허용")}</b>
						<small>{t("켜면 이 PC가 로컬 네트워크에 포트를 엽니다. 꺼져 있을 때는 이 PC에서만 접속할 수 있습니다.")}</small>
					</span>
					<input type="checkbox" className="switch" checked={!!remote?.enabled} onChange={e => apply(e.target.checked ? "remote.enable" : "remote.disable")} />
				</label>
				{remote?.enabled && (
					<>
						<div className="banner banner-warn">{t("암호화되지 않은 HTTP 연결입니다. 신뢰하는 네트워크나 VPN(Tailscale 등)에서만 사용하세요.")}</div>
						<div className="seg remote-via">
							<button type="button" className={via === "lan" || !tailscale.length ? "on" : ""} onClick={() => setVia("lan")}>
								{t("같은 네트워크")}
							</button>
							<button type="button" className={via === "tailscale" && tailscale.length ? "on" : ""} onClick={() => setVia("tailscale")}>
								{t("어디서나 (Tailscale)")}
							</button>
						</div>
						{via === "tailscale" && !tailscale.length && (
							<div className="banner banner-row-note remote-note">
								<span>
									{t("이 PC에서 Tailscale을 찾지 못했습니다. PC와 휴대폰에 Tailscale을 설치하고 같은 계정으로 로그인하면, 두 기기가 어느 네트워크에 있든 서로만 암호화해 연결합니다. PC는 인터넷에 공개되지 않습니다.")}{" "}
									<a href="https://tailscale.com/download" target="_blank" rel="noreferrer">
										tailscale.com/download
									</a>
								</span>
								<button type="button" className="btn btn-sm" onClick={() => apply("remote.status")}>
									<RefreshCw size={13} /> {t("다시 확인")}
								</button>
							</div>
						)}
						{via === "tailscale" && !!tailscale.length && (
							<div className="banner banner-row-note remote-note">{t("휴대폰에서도 Tailscale을 켠 뒤 이 주소로 연결하세요. 집에서도 밖에서도 이 주소 하나로 됩니다. 주소가 바뀌면 페어링은 한 번 다시 해야 합니다.")}</div>
						)}
						<div className="remote-box">
							{shown[0] && <img src={shown[0].qr} alt={t("접속 주소 QR 코드")} width={160} height={160} />}
							<div className="col grow">
								<div className="field">
									<label>{t("접속 주소")}</label>
									{shown.map(a => (
										<code key={a.url} className="url">
											{a.url}
										</code>
									))}
									{!shown.length && <span className="muted">{via === "tailscale" ? t("Tailscale 주소가 없습니다.") : t("네트워크 주소를 찾지 못했습니다.")}</span>}
								</div>
								<div className="field">
									<label>{t("페어링 코드")}</label>
									<div className="row">
										<span className="pair-code num">{remote.code}</span>
										<button type="button" className="btn btn-sm" onClick={() => apply("remote.newCode")}>
											<RefreshCw size={13} /> {t("새 코드")}
										</button>
									</div>
									<small className="muted">{t("코드는 한 번 쓰면 바뀌고, 5번 틀리면 자동으로 교체됩니다.")}</small>
								</div>
							</div>
						</div>
					</>
				)}
				<h4>{t("연결된 기기")}</h4>
				{(remote?.devices ?? []).map(d => (
					<div key={d.id} className="row between device">
						<span className="status-cell">
							<StatusDot status={d.online ? "running" : "exited"} />
							<b>{d.name}</b>
							<small className="muted">
								{d.online ? t("접속 중") : t("마지막 접속 {when}", { when: ago(d.lastSeen) })} · {t("등록 {when}", { when: ago(d.pairedAt) })}
							</small>
						</span>
						<button type="button" className="btn btn-sm btn-danger" onClick={() => apply("remote.revoke", { deviceId: d.id })}>
							{t("연결 해제")}
						</button>
					</div>
				))}
				{!remote?.devices.length && <div className="empty-note">{t("등록된 기기가 없습니다.")}</div>}
				<p className="muted foot">{t("원격 기기는 대화 보기·메시지 전송·승인·중지만 할 수 있습니다. 설정 변경, 계정 관리, 폴더 탐색은 이 PC에서만 가능합니다.")}</p>
			</Section>

			<PhoneApp remoteEnabled={!!remote?.enabled} code={remote?.code} />

			<Section
				title={t("터미널에서 실행 중인 omp")}
				hint={t("omp TUI에서 /collab 을 실행했거나 collab.autoStart가 켜진 세션입니다. 링크를 열면 omp의 웹 클라이언트로 접속합니다.")}
				actions={
					<button type="button" className="btn" onClick={loadHosts}>
						<RefreshCw size={14} /> {t("새로 고침")}
					</button>
				}
			>
				{hosts?.error && <div className="banner banner-warn">{t("목록을 가져오지 못했습니다: {error}", { error: hosts.error })}</div>}
				{(hosts?.hosts ?? []).map(h => (
					<div key={h.instanceId} className="row between device">
						<span className="col">
							<span className="status-cell">
								<StatusDot status={h.busy ? "running" : "ready"} />
								<b>{h.sessionName ?? t("이름 없는 세션")}</b>
								{h.model && <ModelChip model={`${h.model.provider}/${h.model.id}`} />}
							</span>
							<small className="mono muted">
								{shortPath(h.cwd ?? "", home)} · pid {h.pid}
							</small>
						</span>
						<button
							type="button"
							className="btn btn-sm"
							onClick={() => void run<{ url: string }>("collab.link", { hostId: h.instanceId }).then(r => r?.url && window.open(r.url, "_blank", "noopener"))}
						>
							<ExternalLink size={13} /> {t("접속 링크 열기")}
						</button>
					</div>
				))}
				{hosts && !hosts.hosts.length && !hosts.error && <div className="empty-note">{t("Collab을 호스팅 중인 omp가 없습니다.")}</div>}
			</Section>
		</>
	);
}

// ── shell ──────────────────────────────────────────────────────────────────
// "device" tabs live in this browser and are all a paired remote device may see.
const TABS = [
	{ id: "general", label: "일반", icon: SlidersHorizontal, view: General, scope: "pc" },
	{ id: "appearance", label: "화면", icon: Palette, view: Appearance, scope: "device" },
	{ id: "notifications", label: "알림", icon: Bell, view: Notifications, scope: "device" },
	{ id: "roles", label: "모델 역할", icon: Layers, view: Roles, scope: "omp" },
	{ id: "agents", label: "에이전트", icon: Bot, view: Agents, scope: "omp" },
	{ id: "accounts", label: "계정", icon: KeyRound, view: Accounts, scope: "omp" },
	{ id: "extensions", label: "확장", icon: Puzzle, view: Extensions, scope: "omp" },
	{ id: "omp", label: "omp 설정", icon: Wrench, view: OmpSettings, scope: "omp" },
	{ id: "remote", label: "리모트", icon: Radio, view: Remote, scope: "pc" },
	{ id: "device", label: "이 기기", icon: Smartphone, view: Device, scope: "remote" },
];

export function Settings({ tab }: { tab: string }) {
	const found = useApp(s => s.hello?.omp.found);
	const role = useApp(s => s.hello?.role);
	const tabs = TABS.filter(x => (role === "local" ? x.scope !== "remote" : x.scope === "device" || x.scope === "remote"));
	const current = tabs.find(x => x.id === tab) ?? tabs[0];
	const needsOmp = current.scope === "omp";
	// Setting descriptions come from omp in English; their translations load on first use.
	const [, setOmpText] = useState(0);
	useEffect(() => {
		void loadOmpText().then(fresh => fresh && setOmpText(n => n + 1));
	}, []);
	return (
		<div className="settings">
			<nav className="settings-nav">
				<h2>{t("설정")}</h2>
				{tabs.map(x => (
					<button type="button" key={x.id} className={`nav-item ${x.id === current.id ? "active" : ""}`} onClick={() => setState({ view: { kind: "settings", tab: x.id } })}>
						<x.icon size={15} /> {t(x.label)}
					</button>
				))}
			</nav>
			<div className="settings-body">
				<div className="settings-inner">
					{needsOmp && !found ? <div className="banner banner-warn">{t("omp가 연결되어 있지 않아 이 화면을 표시할 수 없습니다. 일반 탭에서 경로를 지정하거나 데모 모드를 켜세요.")}</div> : <current.view key={current.id} />}
				</div>
			</div>
		</div>
	);
}
