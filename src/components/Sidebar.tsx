import { Activity, ChevronDown, ChevronRight, Plus, Search, Settings, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { LiveState, SavedSession } from "../../shared/types";
import { messageText } from "../../shared/reduce";
import { ago, baseName, shortPath } from "../lib/format";
import { call, liveForPath, openLive, openSaved, setState, useApp } from "../store";
import { StatusDot } from "./common";

function liveTitle(l: LiveState): string {
	if (l.title) return l.title;
	const first = l.messages.find(m => m.role === "user");
	return (first ? messageText(first).split("\n")[0].slice(0, 60) : "") || "새 세션";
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
	const sel = useApp(s => s.sel);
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
			if (needle && !`${s.title ?? ""} ${s.firstMessage ?? ""} ${s.cwd}`.toLowerCase().includes(needle)) continue;
			out.set(s.cwd, [...(out.get(s.cwd) ?? []), s]);
		}
		return [...out.entries()];
		// biome-ignore lint/correctness/useExhaustiveDependencies: runningFiles is derived from lives
	}, [saved, q, lives]);

	const inChat = view.kind === "chat";
	const omp = hello?.omp;

	return (
		<aside className="sidebar">
			<div className="sidebar-top">
				<div className="brand">
					<span className="brand-mark">π</span> OhmyPiUI
				</div>
				<button type="button" className="btn btn-primary btn-block" onClick={() => setState({ view: { kind: "welcome" }, sel: {} })}>
					<Plus size={15} /> 새 세션
				</button>
				<label className="search">
					<Search size={14} />
					<input id="session-search" value={q} onChange={e => setQ(e.target.value)} placeholder="세션 검색" />
					{q && (
						<button type="button" className="icon-btn" onClick={() => setQ("")} aria-label="검색 지우기">
							<X size={13} />
						</button>
					)}
				</label>
			</div>

			<nav className="sidebar-list">
				{running.length > 0 && (
					<section>
						<h4>실행 중</h4>
						{running.map(l => (
							<div key={l.liveId} className={`session-item ${inChat && sel.liveId === l.liveId ? "active" : ""}`}>
								<button type="button" className="session-main" onClick={() => openLive(l.liveId)}>
									<StatusDot status={liveStatus(l)} />
									<span className="session-text">
										<b>{liveTitle(l)}</b>
										<small>{baseName(l.cwd)}</small>
									</span>
									{unread[l.liveId] && <span className="unread" title="새 소식" />}
								</button>
								<button
									type="button"
									className="icon-btn session-close"
									title={l.phase === "exited" ? "목록에서 제거" : "프로세스 종료"}
									onClick={() => void call(l.phase === "exited" ? "live.remove" : "live.stop", { liveId: l.liveId }).then(() => l.phase !== "exited" && setTimeout(() => void call("live.remove", { liveId: l.liveId }).catch(() => {}), 600))}
								>
									<X size={13} />
								</button>
							</div>
						))}
					</section>
				)}

				{groups.map(([cwd, list]) => (
					<section key={cwd}>
						<button type="button" className="group-head" title={cwd} onClick={() => setCollapsed(c => ({ ...c, [cwd]: !c[cwd] }))}>
							{collapsed[cwd] ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
							<span>{baseName(cwd) || "(알 수 없는 폴더)"}</span>
							<small>{list.length}</small>
						</button>
						{!collapsed[cwd] &&
							list.map(s => (
								<div key={s.path} className={`session-item ${inChat && sel.path === s.path && !sel.liveId ? "active" : ""}`}>
									<button type="button" className="session-main" onClick={() => void openSaved(s.path)} title={shortPath(s.cwd, hello?.home)}>
										<StatusDot status={s.status} />
										<span className="session-text">
											<b>{s.title ?? s.firstMessage ?? "제목 없음"}</b>
											<small>
												{ago(s.modified)}
												{s.subagentCount ? ` · 서브에이전트 ${s.subagentCount}` : ""}
											</small>
										</span>
									</button>
								</div>
							))}
					</section>
				))}
				{!groups.length && !running.length && <div className="empty-note">{q ? "일치하는 세션이 없습니다." : "저장된 omp 세션이 없습니다."}</div>}
			</nav>

			<div className="sidebar-bottom">
				<button type="button" className={`nav-item ${view.kind === "activity" ? "active" : ""}`} onClick={() => setState({ view: { kind: "activity" } })}>
					<Activity size={15} /> 활동
					{activeAgents > 0 && <span className="badge">{activeAgents}</span>}
				</button>
				<button type="button" className={`nav-item ${view.kind === "settings" ? "active" : ""}`} onClick={() => setState({ view: { kind: "settings", tab: hello?.role === "local" ? "general" : "appearance" } })}>
					<Settings size={15} /> 설정
				</button>
				<div className="conn" title={omp?.path}>
					<StatusDot status={conn !== "open" ? "error" : omp?.found ? "ready" : "pending"} />
					<span>
						{conn !== "open" ? "연결 끊김" : !omp?.found ? "omp 미설치" : omp.demo ? "데모 모드" : (omp.version ?? "omp")}
						{hello?.role === "remote" ? " · 원격" : ""}
					</span>
				</div>
			</div>
		</aside>
	);
}

export { liveStatus, liveTitle };
export const savedForLive = (saved: SavedSession[], l: LiveState) => saved.find(s => s.path === l.sessionFile);
export { liveForPath };
