import { Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EffortChip, ModelChip, StatusDot, statusLabel } from "../components/common";
import { liveStatus, liveTitle } from "../components/Sidebar";
import { cost, duration, modelKey, parseSelector, tokens } from "../lib/format";
import { openLive, runRpc, setState, useApp } from "../store";

interface Row {
	liveId: string;
	session: string;
	id: string;
	agent: string;
	main: boolean;
	status: string;
	model: string;
	level?: string;
	now: string;
	tokens?: number;
	cost?: number;
	durationMs?: number;
}

export function Activity() {
	const lives = useApp(s => s.lives);
	const [showDone, setShowDone] = useState(true);
	const [, tick] = useState(0);
	useEffect(() => {
		const t = setInterval(() => tick(n => n + 1), 1000);
		return () => clearInterval(t);
	}, []);

	const rows = useMemo(() => {
		const out: Row[] = [];
		for (const l of Object.values(lives)) {
			if (l.kind !== "session") continue;
			const session = liveTitle(l);
			out.push({
				liveId: l.liveId,
				session,
				id: "main",
				agent: "메인 에이전트",
				main: true,
				status: liveStatus(l),
				model: modelKey(l.state?.model),
				level: l.state?.thinkingLevel,
				now: l.uiRequests.length ? "응답 대기 중" : l.busy ? (Object.values(l.tools).find(t => t.status === "running")?.toolName ?? "응답 생성") : "",
				tokens: l.stats?.tokens?.total,
				cost: l.stats?.cost,
				durationMs: Date.now() - l.startedAt,
			});
			for (const a of Object.values(l.subagents).sort((x, y) => x.index - y.index)) {
				const p = a.progress;
				out.push({
					liveId: l.liveId,
					session,
					id: a.id,
					agent: a.agent,
					main: false,
					status: a.status,
					model: p?.resolvedModelIdentity ?? parseSelector(p?.resolvedModel).model,
					level: p?.resolvedThinkingLevel ?? parseSelector(p?.resolvedModel).level,
					now: a.status === "running" ? [p?.currentTool, p?.currentToolArgs].filter(Boolean).join(" ") || (a.description ?? "") : (a.description ?? a.task ?? ""),
					tokens: p?.tokens,
					cost: p?.cost,
					durationMs: p?.durationMs,
				});
			}
		}
		return out;
	}, [lives]);

	const subs = rows.filter(r => !r.main);
	const runningSubs = subs.filter(r => r.status === "running");
	const runningSessions = rows.filter(r => r.main && r.status === "running").length;
	const byModel = new Map<string, number>();
	const byLevel = new Map<string, number>();
	for (const r of runningSubs) {
		byModel.set(r.model || "?", (byModel.get(r.model || "?") ?? 0) + 1);
		byLevel.set(r.level || "기본", (byLevel.get(r.level || "기본") ?? 0) + 1);
	}
	const total = subs.reduce((s, r) => ({ tokens: s.tokens + (r.tokens ?? 0), cost: s.cost + (r.cost ?? 0) }), { tokens: 0, cost: 0 });
	const visible = rows.filter(r => r.main || showDone || r.status === "running" || r.status === "pending");

	return (
		<div className="page">
			<div className="page-head">
				<h2>활동</h2>
				<label className="check">
					<input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} /> 끝난 서브에이전트 표시
				</label>
			</div>

			<div className="kpis num">
				<div className="kpi">
					<small>실행 중 서브에이전트</small>
					<b>{runningSubs.length}</b>
					<span>전체 {subs.length}개</span>
				</div>
				<div className="kpi">
					<small>작업 중인 세션</small>
					<b>{runningSessions}</b>
					<span>열린 세션 {rows.filter(r => r.main).length}개</span>
				</div>
				<div className="kpi">
					<small>서브에이전트 토큰</small>
					<b>{tokens(total.tokens)}</b>
					<span>{cost(total.cost)}</span>
				</div>
				<div className="kpi kpi-wide">
					<small>실행 중 모델 · effort 분포</small>
					<div className="chips">
						{runningSubs.length === 0 && <span className="muted">실행 중인 서브에이전트가 없습니다.</span>}
						{[...byModel].map(([m, n]) => (
							<span key={m} className="chip-count">
								<ModelChip model={m} /> ×{n}
							</span>
						))}
						{[...byLevel].map(([lv, n]) => (
							<span key={lv} className="chip-count">
								<EffortChip level={lv} /> ×{n}
							</span>
						))}
					</div>
				</div>
			</div>

			{rows.length === 0 ? (
				<div className="empty-note">
					열린 세션이 없습니다. 세션을 시작하면 메인 에이전트와 서브에이전트가 여기에 표시됩니다.
					<br />
					<button type="button" className="btn" onClick={() => setState({ view: { kind: "welcome" }, sel: {} })}>
						새 세션
					</button>
				</div>
			) : (
				<div className="table-wrap">
					<table className="table">
						<thead>
							<tr>
								<th>에이전트</th>
								<th>상태</th>
								<th>모델</th>
								<th>effort</th>
								<th>현재 작업</th>
								<th className="r">토큰</th>
								<th className="r">비용</th>
								<th className="r">시간</th>
								<th />
							</tr>
						</thead>
						<tbody>
							{visible.map(r => (
								<tr key={`${r.liveId}:${r.id}`} className={r.main ? "row-main" : r.status === "running" ? "" : "row-done"}>
									<td>
										{r.main ? (
											<button type="button" className="link" onClick={() => openLive(r.liveId)}>
												{r.session}
											</button>
										) : (
											<span className="sub-name">
												<span className="tree">└</span> <b>{r.agent}</b> <span className="mono muted">{r.id}</span>
											</span>
										)}
									</td>
									<td>
										<span className="status-cell">
											<StatusDot status={r.status} /> {statusLabel(r.status)}
										</span>
									</td>
									<td>{r.model ? <ModelChip model={r.model} /> : <span className="muted">–</span>}</td>
									<td>{r.level ? <EffortChip level={r.level} /> : <span className="muted">–</span>}</td>
									<td className="ellipsis mono now">{r.now}</td>
									<td className="r num">{tokens(r.tokens)}</td>
									<td className="r num">{cost(r.cost)}</td>
									<td className="r num">{duration(r.durationMs)}</td>
									<td className="r">
										{!r.main && r.status === "running" && (
											<button type="button" className="icon-btn" title="취소" onClick={() => void runRpc(r.liveId, { type: "cancel_subagent", subagentId: r.id })}>
												<Square size={12} />
											</button>
										)}
										{r.main && r.status === "running" && (
											<button type="button" className="icon-btn" title="중지" onClick={() => void runRpc(r.liveId, { type: "abort" })}>
												<Square size={12} />
											</button>
										)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}
