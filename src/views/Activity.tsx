import { Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EffortChip, ModelChip, StatusDot, statusLabel } from "../components/common";
import { liveStatus, liveTitle } from "../components/Sidebar";
import { cost, duration, modelKey, parseSelector, tokens } from "../lib/format";
import { t } from "../lib/i18n";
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
	/** Korean source text shown instead of `now`; goes through t() where it is rendered. */
	nowKo?: string;
	tokens?: number;
	cost?: number;
	durationMs?: number;
}

export function Activity() {
	const lives = useApp(s => s.lives);
	const [showDone, setShowDone] = useState(true);
	const [, tick] = useState(0);
	useEffect(() => {
		const timer = setInterval(() => tick(n => n + 1), 1000);
		return () => clearInterval(timer);
	}, []);

	const rows = useMemo(() => {
		const out: Row[] = [];
		for (const l of Object.values(lives)) {
			if (l.kind !== "session") continue;
			const session = liveTitle(l);
			const tool = Object.values(l.tools).find(x => x.status === "running")?.toolName;
			out.push({
				liveId: l.liveId,
				session,
				id: "main",
				agent: "",
				main: true,
				status: liveStatus(l),
				model: modelKey(l.state?.model),
				level: l.state?.thinkingLevel,
				now: (!l.uiRequests.length && l.busy && tool) || "",
				nowKo: l.uiRequests.length ? "응답 대기 중" : l.busy && !tool ? "응답 생성" : undefined,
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
		const lv = r.level || t("기본");
		byLevel.set(lv, (byLevel.get(lv) ?? 0) + 1);
	}
	const total = subs.reduce((s, r) => ({ tokens: s.tokens + (r.tokens ?? 0), cost: s.cost + (r.cost ?? 0) }), { tokens: 0, cost: 0 });
	const visible = rows.filter(r => r.main || showDone || r.status === "running" || r.status === "pending");

	return (
		<div className="page">
			<div className="page-head">
				<h2>{t("활동")}</h2>
				<label className="check">
					<input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} /> {t("끝난 서브에이전트 표시")}
				</label>
			</div>

			<div className="kpis num">
				<div className="kpi">
					<small>{t("실행 중 서브에이전트")}</small>
					<b>{runningSubs.length}</b>
					<span>{t("전체 {n}개", { n: subs.length })}</span>
				</div>
				<div className="kpi">
					<small>{t("작업 중인 세션")}</small>
					<b>{runningSessions}</b>
					<span>{t("열린 세션 {n}개", { n: rows.filter(r => r.main).length })}</span>
				</div>
				<div className="kpi">
					<small>{t("서브에이전트 토큰")}</small>
					<b>{tokens(total.tokens)}</b>
					<span>{cost(total.cost)}</span>
				</div>
				<div className="kpi kpi-wide">
					<small>{t("실행 중 모델 · effort 분포")}</small>
					<div className="chips">
						{runningSubs.length === 0 && <span className="muted">{t("실행 중인 서브에이전트가 없습니다.")}</span>}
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
					{t("열린 세션이 없습니다. 세션을 시작하면 메인 에이전트와 서브에이전트가 여기에 표시됩니다.")}
					<br />
					<button type="button" className="btn" onClick={() => setState({ view: { kind: "welcome" }, sel: {} })}>
						{t("새 세션")}
					</button>
				</div>
			) : (
				<div className="table-wrap">
					<table className="table">
						<thead>
							<tr>
								<th>{t("에이전트")}</th>
								<th>{t("상태")}</th>
								<th>{t("모델")}</th>
								<th>effort</th>
								<th>{t("현재 작업")}</th>
								<th className="r">{t("토큰")}</th>
								<th className="r">{t("비용")}</th>
								<th className="r">{t("시간")}</th>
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
									<td className="ellipsis mono now">{r.nowKo ? t(r.nowKo) : r.now}</td>
									<td className="r num">{tokens(r.tokens)}</td>
									<td className="r num">{cost(r.cost)}</td>
									<td className="r num">{duration(r.durationMs)}</td>
									<td className="r">
										{!r.main && r.status === "running" && (
											<button type="button" className="icon-btn" title={t("취소")} onClick={() => void runRpc(r.liveId, { type: "cancel_subagent", subagentId: r.id })}>
												<Square size={12} />
											</button>
										)}
										{r.main && r.status === "running" && (
											<button type="button" className="icon-btn" title={t("중지")} onClick={() => void runRpc(r.liveId, { type: "abort" })}>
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
