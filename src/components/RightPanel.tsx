import { ArrowLeft, Bookmark, BookmarkCheck, Bot, Download, ExternalLink, FileCode2, Globe, ListChecks, Send, Square, SquareTerminal, X } from "lucide-react";
import { lazy, type ReactNode, Suspense, useContext, useEffect, useMemo, useState } from "react";
import type { LiveState, Subagent } from "../../shared/types";
import { type Artifact, kindLabel, withKit } from "../lib/artifacts";
import { embedMedia, hasLocalMedia, type MediaSource, resolveMedia } from "../lib/media";
import { cost, duration, tokens } from "../lib/format";
import { t } from "../lib/i18n";
import { call, type PanelTab, run, runRpc, setPrefs, setState, useApp } from "../store";
import { BrowserTab } from "./BrowserTab";
import { ArtifactContext, CodeBlock, CopyButton, EffortChip, Markdown, Meter, ModelChip, Resizer, StatusDot, statusLabel } from "./common";

const PANEL_MIN = 280;

// ── artifact preview ───────────────────────────────────────────────────────
const FRAME_CSS = "html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;background:#fff;font-family:system-ui,sans-serif}svg{max-width:100%;max-height:100%;height:auto}";

function MermaidPreview({ code }: { code: string }) {
	const [svg, setSvg] = useState<string>();
	const [error, setError] = useState<string>();
	useEffect(() => {
		let alive = true;
		setSvg(undefined);
		setError(undefined);
		void import("mermaid")
			.then(async ({ default: mermaid }) => {
				mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "neutral" });
				const { svg } = await mermaid.render(`m${Date.now()}`, code);
				if (alive) setSvg(svg);
			})
			.catch(err => alive && setError(String(err?.message ?? err)));
		return () => {
			alive = false;
		};
	}, [code]);
	if (error) return <div className="banner banner-error">{t("다이어그램을 그리지 못했습니다: {error}", { error })}</div>;
	if (!svg) return <div className="empty-note">{t("다이어그램 그리는 중…")}</div>;
	return <iframe className="artifact-frame" title={t("다이어그램 미리보기")} sandbox="" srcDoc={`<style>${FRAME_CSS}</style>${svg}`} />;
}

/** The page with its local pictures and video made reachable; undefined while they are looked up. */
function useMedia(content: string, enabled: boolean, media: MediaSource): string | undefined {
	const [done, setDone] = useState<{ from: string; html: string }>();
	const needs = enabled && hasLocalMedia(content);
	const { liveId, key, base } = media;
	useEffect(() => {
		if (!needs) return;
		let alive = true;
		void resolveMedia(content, { liveId, key, base }).then(html => alive && setDone({ from: content, html }));
		return () => {
			alive = false;
		};
	}, [content, needs, liveId, key, base]);
	return needs ? (done?.from === content ? done.html : undefined) : content;
}

function Preview({ artifact, content, media }: { artifact: Artifact; content: string; media: MediaSource }) {
	const html = useMedia(content, artifact.kind === "html", media);
	switch (artifact.kind) {
		case "html":
			if (html == null) return <div className="empty-note">{t("불러오는 중…")}</div>;
			// Scripts may run, but without allow-same-origin the frame cannot reach this page or its storage.
			return <iframe className="artifact-frame" title={artifact.title} sandbox="allow-scripts" allow="fullscreen" allowFullScreen srcDoc={withKit(html, document.documentElement.dataset.theme === "dark" ? "dark" : "light")} />;
		case "svg":
			return <iframe className="artifact-frame" title={artifact.title} sandbox="" srcDoc={`<style>${FRAME_CSS}</style>${content}`} />;
		case "mermaid":
			return <MermaidPreview code={content} />;
		case "markdown":
			return (
				<div className="artifact-doc">
					<Markdown text={content} />
				</div>
			);
		default:
			return <CodeBlock code={content} lang={artifact.lang} />;
	}
}

const MIME: Record<string, string> = { html: "text/html", svg: "image/svg+xml", markdown: "text/markdown", mermaid: "text/plain", code: "text/plain" };
const EXT: Record<string, string> = { html: "html", svg: "svg", markdown: "md", mermaid: "mmd" };

export function ArtifactViewer({ artifact, version, live, libraryKey, onBack, onVersion, actions }: { artifact: Artifact; version: number; live?: LiveState; /** library entry shown without a running session */ libraryKey?: string; onBack: () => void; onVersion: (v: number) => void; actions?: ReactNode }) {
	const v = artifact.versions[version] ?? artifact.versions.at(-1)!;
	const previewable = artifact.kind !== "code";
	const [mode, setMode] = useState<"preview" | "code">(previewable ? "preview" : "code");
	const [disk, setDisk] = useState<{ key: string; text?: string; error?: string }>();
	const diskKey = `${artifact.id}:${version}:${live?.liveId ?? ""}`;

	useEffect(() => {
		setMode(previewable ? "preview" : "code");
	}, [previewable]);
	useEffect(() => {
		if (!v.fromDisk || !artifact.path) return;
		if (!live) {
			setDisk({ key: diskKey, error: t("이 버전은 파일을 수정한 결과라 실행 중인 세션에서만 불러올 수 있습니다.") });
			return;
		}
		let alive = true;
		void call<{ text: string }>("fs.readText", { liveId: live.liveId, path: artifact.path })
			.then(r => alive && setDisk({ key: diskKey, text: r.text }))
			.catch(err => alive && setDisk({ key: diskKey, error: String(err.message) }));
		return () => {
			alive = false;
		};
	}, [v.fromDisk, artifact.path, live, diskKey]);

	const content = v.fromDisk ? (disk?.key === diskKey ? disk.text : undefined) : v.content;
	const fileName = artifact.path?.split(/[/\\]/).pop() ?? `${artifact.title.replace(/[^\w가-힣.-]+/g, "_")}.${EXT[artifact.kind] ?? "txt"}`;
	// Relative paths in a page start at the folder of its own file, or at the project folder.
	const media: MediaSource = { liveId: live?.liveId, key: live ? undefined : libraryKey, base: artifact.path?.replace(/[^/\\]*$/, "") || undefined };
	/** A copy that works outside the app: kit and pictures inside the file. */
	const blobUrl = async () => URL.createObjectURL(new Blob([artifact.kind === "html" ? withKit(await embedMedia(content ?? "", media)) : (content ?? "")], { type: `${MIME[artifact.kind]};charset=utf-8` }));

	return (
		<div className="artifact-viewer">
			<div className="artifact-bar">
				<button type="button" className="icon-btn" title={t("목록으로")} onClick={onBack}>
					<ArrowLeft size={16} />
				</button>
				<div className="artifact-title">
					<b>{artifact.title}</b>
					<small>
						{kindLabel(artifact.kind)}
						{artifact.path ? ` · ${artifact.path}` : ""}
					</small>
				</div>
				{artifact.versions.length > 1 && (
					<select className="input input-sm" value={version} aria-label={t("버전")} onChange={e => onVersion(Number(e.target.value))}>
						{artifact.versions.map((x, i) => (
							<option key={i} value={i}>
								{t("버전 {n}", { n: i + 1 })}
								{x.source === "edit" ? ` (${t("수정")})` : ""}
								{i === artifact.versions.length - 1 ? ` · ${t("최신")}` : ""}
							</option>
						))}
					</select>
				)}
			</div>
			<div className="artifact-bar">
				{previewable && (
					<div className="seg">
						<button type="button" className={mode === "preview" ? "on" : ""} onClick={() => setMode("preview")}>
							{t("미리보기")}
						</button>
						<button type="button" className={mode === "code" ? "on" : ""} onClick={() => setMode("code")}>
							{t("코드")}
						</button>
					</div>
				)}
				<span className="grow" />
				{actions}
				{content != null && (
					<>
						<CopyButton text={content} label={t("복사")} />
						<button
							type="button"
							className="icon-btn"
							title={t("다운로드")}
							onClick={async () => {
								const a = document.createElement("a");
								a.href = await blobUrl();
								a.download = fileName;
								a.click();
								setTimeout(() => URL.revokeObjectURL(a.href), 2000);
							}}
						>
							<Download size={14} />
						</button>
						{(artifact.kind === "html" || artifact.kind === "svg") && (
							<button type="button" className="icon-btn" title={t("새 창에서 열기")} onClick={async () => window.open(await blobUrl(), "_blank", "noopener")}>
								<ExternalLink size={14} />
							</button>
						)}
					</>
				)}
			</div>
			<div className="artifact-body">
				{content == null ? (
					<div className={disk?.error ? "banner banner-warn" : "empty-note"}>{disk?.error ?? t("파일을 불러오는 중…")}</div>
				) : mode === "preview" ? (
					<Preview artifact={artifact} content={content} media={media} />
				) : (
					<CodeBlock code={content} lang={artifact.lang} />
				)}
			</div>
		</div>
	);
}

function ArtifactsTab({ live }: { live?: LiveState }) {
	const { artifacts, save, saved } = useContext(ArtifactContext);
	const panel = useApp(s => s.panel);
	const current = artifacts.find(a => a.id === panel.artifactId);
	if (current) {
		const kept = saved?.has(current.id);
		return (
			<ArtifactViewer
				artifact={current}
				version={panel.version ?? current.versions.length - 1}
				live={live}
				onBack={() => setState(s => ({ panel: { ...s.panel, artifactId: undefined, version: undefined } }))}
				onVersion={v => setState(s => ({ panel: { ...s.panel, version: v } }))}
				actions={
					save && (
						<button type="button" className={`icon-btn ${kept ? "on" : ""}`} title={kept ? t("보관함에 있음 — 아티팩트 화면에서 관리") : t("보관함에 저장")} onClick={() => (kept ? setState({ view: { kind: "artifacts" } }) : save(current))}>
							{kept ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
						</button>
					)
				}
			/>
		);
	}
	if (!artifacts.length)
		return (
			<div className="empty-note">
				{t("아직 아티팩트가 없습니다.")}
				<br />
				{t("HTML·SVG·다이어그램·문서나 에이전트가 쓴 파일이 여기에 모입니다.")}
			</div>
		);
	return (
		<div className="panel-list">
			{[...artifacts].reverse().map(a => (
				<button type="button" key={a.id} className="artifact-row" onClick={() => setState(s => ({ panel: { ...s.panel, artifactId: a.id, version: undefined } }))}>
					<FileCode2 size={16} />
					<span className="grow">
						<b>{a.title}</b>
						<small>
							{kindLabel(a.kind)}
							{a.versions.length > 1 ? ` · ${t("버전 {n}개", { n: a.versions.length })}` : ""}
							{a.path ? ` · ${a.path}` : ""}
						</small>
					</span>
				</button>
			))}
		</div>
	);
}

// ── subagents ──────────────────────────────────────────────────────────────
export function SubagentCard({ liveId, a }: { liveId: string; a: Subagent }) {
	const [msg, setMsg] = useState("");
	const [steering, setSteering] = useState(false);
	const p = a.progress;
	const running = a.status === "running" || a.status === "pending";
	const ctxPct = p?.contextTokens && p?.contextWindow ? (p.contextTokens / p.contextWindow) * 100 : undefined;
	return (
		<div className={`agent-card agent-${a.status}`}>
			<div className="agent-head">
				<StatusDot status={a.status} />
				<b>{a.agent}</b>
				<span className="mono muted">{a.id}</span>
				<span className="grow" />
				<small>{statusLabel(a.status)}</small>
			</div>
			<div className="agent-task">{a.description ?? a.task}</div>
			<div className="agent-chips">
				<ModelChip model={p?.resolvedModelIdentity ?? p?.resolvedModel} />
				<EffortChip level={p?.resolvedThinkingLevel} />
				{p?.modelRole && <span className="chip chip-muted">@{p.modelRole}</span>}
			</div>
			{running && p?.currentTool && (
				<div className="agent-now mono">
					▸ {p.currentTool} {p.currentToolArgs}
				</div>
			)}
			<div className="agent-stats num">
				<span title={t("도구 호출")}>{t("도구 {n}", { n: p?.toolCount ?? 0 })}</span>
				<span title={t("누적 토큰")}>{tokens(p?.tokens)} tok</span>
				<span>{cost(p?.cost)}</span>
				<span>{duration(p?.durationMs)}</span>
			</div>
			{ctxPct != null && (
				<div className="agent-ctx" title={t("컨텍스트 {used} / {total}", { used: tokens(p?.contextTokens), total: tokens(p?.contextWindow) })}>
					<Meter value={ctxPct} />
					<small className="num">{Math.round(ctxPct)}%</small>
				</div>
			)}
			{running && (
				<div className="agent-actions">
					{steering ? (
						<form
							className="row grow"
							onSubmit={e => {
								e.preventDefault();
								if (!msg.trim()) return;
								void runRpc(liveId, { type: "steer_subagent", subagentId: a.id, message: msg.trim() });
								setMsg("");
								setSteering(false);
							}}
						>
							{/* biome-ignore lint/a11y/noAutofocus: opened by the user to type a message */}
							<input className="input input-sm grow" autoFocus value={msg} onChange={e => setMsg(e.target.value)} placeholder={t("이 에이전트에게 전달할 말")} />
							<button type="submit" className="icon-btn" aria-label={t("보내기")}>
								<Send size={13} />
							</button>
							<button type="button" className="icon-btn" aria-label={t("닫기")} onClick={() => setSteering(false)}>
								<X size={13} />
							</button>
						</form>
					) : (
						<>
							<button type="button" className="btn btn-sm" onClick={() => setSteering(true)}>
								<Send size={12} /> {t("메시지")}
							</button>
							<button type="button" className="btn btn-sm btn-danger" onClick={() => void runRpc(liveId, { type: "cancel_subagent", subagentId: a.id })}>
								<Square size={11} /> {t("취소")}
							</button>
						</>
					)}
				</div>
			)}
		</div>
	);
}

function AgentsTab({ live }: { live?: LiveState }) {
	const list = useMemo(() => Object.values(live?.subagents ?? {}).sort((a, b) => Number(b.status === "running") - Number(a.status === "running") || a.index - b.index), [live?.subagents]);
	if (!live) return <div className="empty-note">{t("실행 중인 세션에서 서브에이전트가 표시됩니다.")}</div>;
	if (!list.length)
		return (
			<div className="empty-note">
				{t("이 세션에서 실행된 서브에이전트가 없습니다.")}
				<br />
				{t("에이전트가 작업을 위임하면 모델·effort·진행 상황이 여기에 나타납니다.")}
			</div>
		);
	const running = list.filter(a => a.status === "running").length;
	const total = list.reduce((s, a) => ({ tokens: s.tokens + (a.progress?.tokens ?? 0), cost: s.cost + (a.progress?.cost ?? 0) }), { tokens: 0, cost: 0 });
	return (
		<div className="panel-list">
			<div className="panel-summary num">
				<span>
					<b>{running}</b> {t("실행 중")} / {list.length}
				</span>
				<span>{tokens(total.tokens)} tok</span>
				<span>{cost(total.cost)}</span>
			</div>
			{list.map(a => (
				<SubagentCard key={a.id} liveId={live.liveId} a={a} />
			))}
		</div>
	);
}

// ── todos + session stats ──────────────────────────────────────────────────
function TodosTab({ live }: { live?: LiveState }) {
	const phases: any[] = live?.state?.todoPhases ?? [];
	const stats = live?.stats;
	useEffect(() => {
		if (live?.phase === "ready" && !live.stats) void run("live.rpc", { liveId: live.liveId, cmd: { type: "get_session_stats" } });
	}, [live?.phase, live?.liveId, live?.stats]);
	return (
		<div className="panel-list">
			{!phases.length && <div className="empty-note">{t("할 일 목록이 없습니다.")}</div>}
			{phases.map(ph => (
				<div key={ph.name} className="todo-phase">
					<h5>{ph.name}</h5>
					{(ph.tasks ?? []).map((task: any, i: number) => (
						<div key={i} className={`todo todo-${task.status}`}>
							<StatusDot status={task.status === "in_progress" ? "running" : task.status === "completed" ? "completed" : task.status === "abandoned" ? "aborted" : "pending"} />
							{task.content}
						</div>
					))}
				</div>
			))}
			{stats && (
				<div className="stat-grid num">
					<div>
						<small>{t("메시지 수")}</small>
						<b>{stats.totalMessages}</b>
					</div>
					<div>
						<small>{t("도구 호출")}</small>
						<b>{stats.toolCalls}</b>
					</div>
					<div>
						<small>{t("입력 토큰")}</small>
						<b>{tokens(stats.tokens?.input)}</b>
					</div>
					<div>
						<small>{t("출력 토큰")}</small>
						<b>{tokens(stats.tokens?.output)}</b>
					</div>
					<div>
						<small>{t("비용")}</small>
						<b>{cost(stats.cost)}</b>
					</div>
				</div>
			)}
		</div>
	);
}

const TerminalTab = lazy(() => import("./TerminalTab"));

const TABS: { id: PanelTab; label: string; icon: typeof Bot }[] = [
	{ id: "artifacts", label: "아티팩트", icon: FileCode2 },
	{ id: "agents", label: "에이전트", icon: Bot },
	{ id: "todos", label: "할 일", icon: ListChecks },
	{ id: "browser", label: "브라우저", icon: Globe },
	{ id: "terminal", label: "터미널", icon: SquareTerminal },
];

export function RightPanel({ live }: { live?: LiveState }) {
	const panel = useApp(s => s.panel);
	const { artifacts } = useContext(ArtifactContext);
	const runningAgents = Object.values(live?.subagents ?? {}).filter(a => a.status === "running").length;
	const zoom = useApp(s => (s.prefs.scale === "s" ? 0.93 : s.prefs.scale === "l" ? 1.1 : 1));
	// Shells run on this PC only: a paired phone or a build without the component has no tab.
	const hasTerminal = useApp(s => (s.hello?.shells?.length ?? 0) > 0);
	const hasBrowser = useApp(s => !!s.hello?.browser);
	const browserPages = useApp(s => s.browserPages);
	const tab = (panel.tab === "terminal" && !hasTerminal) || (panel.tab === "browser" && !hasBrowser) ? "artifacts" : panel.tab;
	const wide = (tab === "artifacts" && !!panel.artifactId) || tab === "terminal" || tab === "browser";
	// Two remembered widths: the list is narrow, an open artifact wants room.
	const key = wide ? "artifactW" : "panelW";
	const cssVar = wide ? "--artifact-w" : "--panel-w";
	const stored = useApp(s => s.prefs[key]);
	const width = (clientX: number) => Math.round(Math.min(window.innerWidth * 0.7, Math.max(PANEL_MIN, window.innerWidth - clientX)) / zoom);
	return (
		<aside className={`right-panel ${wide ? "wide" : ""}`}>
			<Resizer
				className="resizer-edge resizer-left"
				label={t("패널 너비")}
				onDrag={x => document.documentElement.style.setProperty(cssVar, `${width(x)}px`)}
				onEnd={x => setPrefs({ [key]: width(x) })}
				onReset={() => (document.documentElement.style.removeProperty(cssVar), setPrefs({ [key]: 0 }))}
				onNudge={d => setPrefs({ [key]: Math.max(PANEL_MIN, (stored || (wide ? 560 : 380)) - d * 16) })}
			/>
			<div className="panel-tabs">
				{TABS.filter(x => (x.id !== "terminal" || hasTerminal) && (x.id !== "browser" || hasBrowser)).map(x => (
					<button type="button" key={x.id} className={tab === x.id ? "on" : ""} title={t(x.label)} onClick={() => setState({ panel: { ...panel, tab: x.id } })}>
						<x.icon size={14} /> <span className="tab-label">{t(x.label)}</span>
						{x.id === "artifacts" && artifacts.length > 0 && <span className="badge badge-muted">{artifacts.length}</span>}
						{x.id === "agents" && runningAgents > 0 && <span className="badge">{runningAgents}</span>}
						{x.id === "browser" && browserPages > 0 && <span className="badge">{browserPages}</span>}
					</button>
				))}
				<span className="grow" />
				<button type="button" className="icon-btn" aria-label={t("패널 닫기")} onClick={() => setState({ panel: { ...panel, open: false } })}>
					<X size={15} />
				</button>
			</div>
			<div className="panel-body">
				{tab === "artifacts" && <ArtifactsTab live={live} />}
				{tab === "agents" && <AgentsTab live={live} />}
				{tab === "todos" && <TodosTab live={live} />}
				{tab === "browser" && <BrowserTab />}
				{tab === "terminal" && (
					<Suspense fallback={null}>
						<TerminalTab live={live} />
					</Suspense>
				)}
			</div>
		</aside>
	);
}
