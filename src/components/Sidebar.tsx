import { Activity, ArrowDownToLine, ChevronDown, ChevronRight, Columns2, Gauge, Puzzle, Shapes, Plus, Search, Settings, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { LiveState, SavedSession } from "../../shared/types";
import { messageText } from "../../shared/reduce";
import { ago, baseName, shortPath } from "../lib/format";
import { t } from "../lib/i18n";
import { call, run, liveForPath, openLive, openSaved, setDragged, setPrefs, setState, useApp } from "../store";
import { DRAG_TYPE } from "./Chat";
import { BrandMark, Resizer, StatusDot } from "./common";

const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 520;

function liveTitle(l: LiveState): string {
	if (l.title) return l.title;
	const first = l.messages.find(m => m.role === "user");
	return (first ? messageText(first).split("\n")[0].slice(0, 60) : "") || t("새 세션");
}

function liveStatus(l: LiveState): string {
	if (l.phase === "exited") return l.error ? "error" : "exited";
	if (l.phase === "starting") return "starting";
	if (l.uiRequests.length) return "pending";
	return l.busy ? "running" : "ready";
}

export function Sidebar() {
	const saved = useApp(s => s.saved);
	const lives = useApp(s => s.lives);
	const panes = useApp(s => s.panes);
	const source = useApp(s => s.prefs.source);
	const sidebarW = useApp(s => s.prefs.sidebarW);
	const zoom = useApp(s => (s.prefs.scale === "s" ? 0.93 : s.prefs.scale === "l" ? 1.1 : 1));
	const view = useApp(s => s.view);
	const hello = useApp(s => s.hello);
	const conn = useApp(s => s.conn);
	const unread = useApp(s => s.unread);
	const [q, setQ] = useState("");
	const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

	const running = Object.values(lives).filter(l => l.kind === "session");
	const runningFiles = new Set(running.filter(l => l.phase !== "exited" && l.sessionFile).map(l => l.sessionFile));
	const activeAgents = running.reduce((n, l) => n + Object.values(l.subagents).filter(a => a.status === "running").length, 0);

	const groups = useMemo(() => {
		const needle = q.trim().toLowerCase();
		const out = new Map<string, SavedSession[]>();
		for (const s of saved) {
			if (runningFiles.has(s.path)) continue;
			if (source && (s.env ?? "local") !== source) continue;
			if (needle && !`${s.title ?? ""} ${s.firstMessage ?? ""} ${s.cwd}`.toLowerCase().includes(needle)) continue;
			const key = `${s.env ?? ""}|${s.cwd}`;
			out.set(key, [...(out.get(key) ?? []), s]);
		}
		return [...out.entries()];
		// biome-ignore lint/correctness/useExhaustiveDependencies: runningFiles is derived from lives
	}, [saved, q, lives, source]);
	const sources = hello?.sources ?? [];
	const width = (clientX: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, clientX / zoom)));
	const setWidth = (w: number) => document.documentElement.style.setProperty("--sidebar-w", `${w}px`);

	const inChat = view.kind === "chat";
	const omp = hello?.omp;

	return (
		<aside className="sidebar">
			<div className="sidebar-top">
				<div className="brand">
					<BrandMark /> OhmyPiUI
				</div>
				<button type="button" className="btn btn-primary btn-block" onClick={() => setState({ view: { kind: "welcome" }, sel: {} })}>
					<Plus size={15} /> {t("새 세션")}
				</button>
				<label className="search">
					<Search size={14} />
					<input id="session-search" value={q} onChange={e => setQ(e.target.value)} placeholder={t("세션 검색")} />
					{q && (
						<button type="button" className="icon-btn" onClick={() => setQ("")} aria-label={t("검색 지우기")}>
							<X size={13} />
						</button>
					)}
				</label>
			</div>

			{sources.length > 1 && (
				<div className="fchips source-chips">
					<button type="button" className={`fchip ${!source ? "on" : ""}`} onClick={() => setPrefs({ source: "" })}>
						{t("전체")}
					</button>
					{sources.map(src => (
						<button type="button" key={src.id} className={`fchip ${source === src.id ? "on" : ""}`} title={src.agentDir} onClick={() => setPrefs({ source: src.id })}>
							{t(src.label)}
						</button>
					))}
				</div>
			)}
			<nav className="sidebar-list">
				{running.length > 0 && (
					<section>
						<h4>{t("실행 중")}</h4>
						{running.map(l => (
							<div key={l.liveId} className={`session-item ${inChat && panes.some(p => p.liveId === l.liveId) ? "active" : ""}`}>
								<button
									type="button"
									className="session-main"
									onClick={() => openLive(l.liveId)}
									draggable
									onDragStart={e => {
										e.dataTransfer.setData(DRAG_TYPE, "1");
										e.dataTransfer.effectAllowed = "move";
										setDragged({ liveId: l.liveId });
									}}
									onDragEnd={() => setDragged(undefined)}
								>
									<StatusDot status={liveStatus(l)} />
									<span className="session-text">
										<b>{liveTitle(l)}</b>
										<small>{baseName(l.cwd)}</small>
									</span>
									{unread[l.liveId] && <span className="unread" title={t("새 소식")} />}
								</button>
								<button type="button" className="icon-btn session-close hide-narrow" title={t("옆 칸에 열기 (분할)")} onClick={() => openLive(l.liveId, true)}>
									<Columns2 size={13} />
								</button>
								<button
									type="button"
									className="icon-btn session-close"
									title={l.phase === "exited" ? t("목록에서 제거") : t("프로세스 종료")}
									onClick={() => void call(l.phase === "exited" ? "live.remove" : "live.stop", { liveId: l.liveId }).then(() => l.phase !== "exited" && setTimeout(() => void call("live.remove", { liveId: l.liveId }).catch(() => {}), 600))}
								>
									<X size={13} />
								</button>
							</div>
						))}
					</section>
				)}

				{groups.map(([key, list]) => {
					const cwd = list[0].cwd;
					return (
					<section key={key}>
						<button type="button" className="group-head" title={cwd} onClick={() => setCollapsed(c => ({ ...c, [key]: !c[key] }))}>
							{collapsed[key] ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
							<span>{baseName(cwd) || t("(알 수 없는 폴더)")}</span>
							{list[0].envLabel && <em className="env-tag">{t(list[0].envLabel)}</em>}
							<small>{list.length}</small>
						</button>
						{!collapsed[key] &&
							list.map(s => (
								<div key={s.path} className={`session-item ${inChat && panes.some(p => p.path === s.path && !p.liveId) ? "active" : ""}`}>
									<button
										type="button"
										className="session-main"
										onClick={() => void openSaved(s.path)}
										title={shortPath(s.cwd, hello?.home)}
										draggable
										onDragStart={e => {
											e.dataTransfer.setData(DRAG_TYPE, "1");
											e.dataTransfer.effectAllowed = "move";
											setDragged({ path: s.path });
										}}
										onDragEnd={() => setDragged(undefined)}
									>
										<StatusDot status={s.status} />
										<span className="session-text">
											<b>{s.title ?? s.firstMessage ?? t("제목 없음")}</b>
											<small>
												{ago(s.modified)}
												{s.subagentCount ? ` · ${t("서브에이전트 {n}", { n: s.subagentCount })}` : ""}
											</small>
										</span>
									</button>
									<button type="button" className="icon-btn session-close hide-narrow" title={t("옆 칸에 열기 (분할)")} onClick={() => void openSaved(s.path, true)}>
										<Columns2 size={13} />
									</button>
								</div>
							))}
					</section>
					);
				})}
				{!groups.length && !running.length && <div className="empty-note">{q ? t("일치하는 세션이 없습니다.") : t("저장된 omp 세션이 없습니다.")}</div>}
			</nav>

			<div className="sidebar-bottom">
				<button type="button" className={`nav-item ${view.kind === "activity" ? "active" : ""}`} onClick={() => setState({ view: { kind: "activity" } })}>
					<Activity size={15} /> {t("활동")}
					{activeAgents > 0 && <span className="badge">{activeAgents}</span>}
				</button>
				<button type="button" className={`nav-item ${view.kind === "artifacts" ? "active" : ""}`} onClick={() => setState({ view: { kind: "artifacts" } })}>
					<Shapes size={15} /> {t("아티팩트")}
				</button>
				{hello?.role === "local" && (
					<button type="button" className={`nav-item ${view.kind === "plugins" ? "active" : ""}`} onClick={() => setState({ view: { kind: "plugins" } })}>
						<Puzzle size={15} /> {t("플러그인")}
					</button>
				)}
				<button type="button" className={`nav-item ${view.kind === "usage" ? "active" : ""}`} onClick={() => setState({ view: { kind: "usage" } })}>
					<Gauge size={15} /> {t("사용량")}
				</button>
				<button type="button" className={`nav-item ${view.kind === "settings" ? "active" : ""}`} onClick={() => setState({ view: { kind: "settings", tab: hello?.role === "local" ? "general" : "appearance" } })}>
					<Settings size={15} /> {t("설정")}
				</button>
				<UpdateButton />
				<div className="conn" title={hello?.version ? `OhmyPiUI ${hello.version}${omp?.path ? `\n${omp.path}` : ""}` : omp?.path}>
					<StatusDot status={conn !== "open" ? "error" : omp?.found ? "ready" : "pending"} />
					<span>
						{conn !== "open" ? t("연결 끊김") : !omp?.found ? t("omp 미설치") : omp.demo ? t("데모 모드") : (omp.version ?? "omp")}
						{hello?.role === "remote" ? ` · ${t("원격")}` : ""}
					</span>
					{hello?.version && <span className="conn-version">v{hello.version}</span>}
				</div>
			</div>
			<Resizer
				className="resizer-edge resizer-right"
				label={t("사이드바 너비")}
				onDrag={x => setWidth(width(x))}
				onEnd={x => setPrefs({ sidebarW: width(x) })}
				onReset={() => (document.documentElement.style.removeProperty("--sidebar-w"), setPrefs({ sidebarW: 0 }))}
				onNudge={d => setPrefs({ sidebarW: Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, (sidebarW || 272) + d * 16)) })}
			/>
		</aside>
	);
}

export { liveStatus, liveTitle };
export const savedForLive = (saved: SavedSession[], l: LiveState) => saved.find(s => s.path === l.sessionFile);
export { liveForPath };

/** Shown when a newer release exists: download it, then restart into it. */
function UpdateButton() {
	const u = useApp(s => s.hello?.update);
	if (!u || u.status === "none" || !u.version) return null;
	const pct = u.size && u.received !== undefined ? Math.min(100, Math.floor((u.received / u.size) * 100)) : 0;
	const act = () => {
		if (u.status === "downloading") return;
		if (!u.canInstall) return void window.open(u.page, "_blank", "noopener");
		if (u.status === "ready") {
			if (window.confirm(t("앱을 닫고 {v} 버전으로 업데이트합니다. 실행 중인 세션은 중단됩니다. 계속할까요?", { v: u.version ?? "" }))) void run("update.install");
			return;
		}
		void run("update.download");
	};
	const label =
		u.status === "downloading" ? t("업데이트 받는 중 {pct}%", { pct }) : u.status === "ready" ? t("다시 시작해 {v} 설치", { v: u.version }) : u.canInstall ? t("{v} 업데이트 받기", { v: u.version }) : t("새 버전 {v}", { v: u.version });
	return (
		<button type="button" className={`update-btn ${u.status}`} onClick={act} disabled={u.status === "downloading"} title={u.error ?? t("현재 버전 {v}", { v: u.current })}>
			<ArrowDownToLine size={14} />
			<span>{label}</span>
			{u.status === "downloading" && <i style={{ width: `${pct}%` }} />}
		</button>
	);
}
