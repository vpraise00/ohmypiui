// How much of each account's allowance is left, at a glance.
import { Gauge, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Meter } from "../components/common";
import { cost, tokens, until } from "../lib/format";
import { call, setState, useApp } from "../store";

interface Row {
	provider: string;
	label: string;
	plan?: string;
	state?: string;
	limits: any[];
}

const STATE_LABEL: Record<string, string> = { eligible: "사용 가능", "inside-reserve": "예약분 진입", exhausted: "소진", unknown: "알 수 없음" };

function amountText(a: any): string {
	if (!a || a.limit == null || a.used == null) return "";
	const unit = a.unit === "usd" || a.unit === "USD" ? "$" : "";
	const f = (n: number) => (unit ? `${unit}${n.toFixed(2)}` : n >= 1000 ? tokens(n) : String(Math.round(n * 100) / 100));
	return `${f(a.used)} / ${f(a.limit)}`;
}

export function Usage() {
	const lives = useApp(s => s.lives);
	const local = useApp(s => s.hello?.role === "local");
	const [usage, setUsage] = useState<any>();
	const [error, setError] = useState<string>();
	const [loading, setLoading] = useState(false);
	const [at, setAt] = useState<number>();

	const reload = useCallback(async () => {
		setLoading(true);
		try {
			setUsage(await call("usage.get"));
			setError(undefined);
			setAt(Date.now());
		} catch (err: any) {
			setError(String(err.message));
		} finally {
			setLoading(false);
		}
	}, []);
	useEffect(() => {
		void reload();
		const timer = setInterval(() => !document.hidden && void reload(), 120_000);
		return () => clearInterval(timer);
	}, [reload]);

	const groups = useMemo(() => {
		const out = new Map<string, Row[]>();
		for (const r of usage?.reports ?? []) {
			const label = r.email ?? r.metadata?.email ?? r.accountId ?? r.limits?.[0]?.scope?.accountId ?? "계정";
			out.set(r.provider, [...(out.get(r.provider) ?? []), { provider: r.provider, label, plan: r.metadata?.subscriptionPlan, state: r.policy?.state, limits: r.limits ?? [] }]);
		}
		return [...out.entries()];
	}, [usage]);

	// What the sessions opened in this app have spent so far.
	const session = useMemo(() => {
		const list = Object.values(lives).filter(l => l.kind === "session" && l.stats);
		return {
			count: list.length,
			input: list.reduce((n, l) => n + (l.stats?.tokens?.input ?? 0), 0),
			output: list.reduce((n, l) => n + (l.stats?.tokens?.output ?? 0), 0),
			cost: list.reduce((n, l) => n + (l.stats?.cost ?? 0), 0),
		};
	}, [lives]);

	const without: any[] = usage?.accountsWithoutUsage ?? [];
	return (
		<div className="page">
			<div className="page-head">
				<h2>
					<Gauge size={18} /> 사용량
				</h2>
				<span className="grow" />
				{at && <small className="muted">{new Date(at).toLocaleTimeString()} 기준</small>}
				<button type="button" className="btn btn-sm" disabled={loading} onClick={() => void reload()}>
					<RefreshCw size={13} className={loading ? "spin" : ""} /> 새로 고침
				</button>
			</div>

			{session.count > 0 && (
				<section className="card">
					<div className="card-head">
						<div>
							<h3>이 앱에서 연 세션</h3>
							<p className="muted">지금 실행 중인 세션 {session.count}개의 합계입니다.</p>
						</div>
					</div>
					<div className="stat-grid num">
						<div>
							<small>입력 토큰</small>
							<b>{tokens(session.input)}</b>
						</div>
						<div>
							<small>출력 토큰</small>
							<b>{tokens(session.output)}</b>
						</div>
						<div>
							<small>비용</small>
							<b>{cost(session.cost)}</b>
						</div>
					</div>
				</section>
			)}

			{error && <div className="banner banner-error">{error}</div>}
			{!usage && !error && <div className="empty-note">사용량을 불러오는 중…</div>}
			{usage && !groups.length && !without.length && <div className="empty-note">로그인된 계정이 없습니다. 설정 › 계정에서 로그인하세요.</div>}

			{groups.map(([provider, rows]) => (
				<section key={provider} className="card">
					<div className="card-head">
						<div>
							<h3>{provider}</h3>
							<p className="muted">계정 {rows.length}개</p>
						</div>
					</div>
					{rows.map(a => (
						<div key={a.label} className="usage-account">
							<div className="account-title">
								<b>{a.label}</b>
								{a.plan && <span className="tag">{a.plan}</span>}
								{a.state && <span className={`tag tag-state-${a.state}`}>{STATE_LABEL[a.state] ?? a.state}</span>}
							</div>
							{a.limits.map((l: any) => {
								const used = Math.min(1, Math.max(0, l.amount?.usedFraction ?? (l.amount?.limit ? l.amount.used / l.amount.limit : 0)));
								const left = Math.round((1 - used) * 100);
								return (
									<div key={l.id} className="usage-limit">
										<span className="usage-name">{l.window?.label ?? l.label}</span>
										<Meter value={used * 100} />
										<b className={`num usage-left ${left <= 10 ? "bad" : left <= 30 ? "warn" : ""}`}>{left}% 남음</b>
										<small className="muted num">
											{[amountText(l.amount), until(l.window?.resetsAt)].filter(Boolean).join(" · ")}
										</small>
									</div>
								);
							})}
							{!a.limits.length && <small className="muted">사용량 정보를 제공하지 않는 계정입니다.</small>}
						</div>
					))}
				</section>
			))}

			{without.length > 0 && (
				<section className="card">
					<div className="card-head">
						<div>
							<h3>사용량을 알 수 없는 계정</h3>
							<p className="muted">API 키처럼 제공자가 남은 양을 알려 주지 않는 계정입니다.</p>
						</div>
					</div>
					<div className="row" style={{ flexWrap: "wrap" }}>
						{without.map((a: any, i: number) => (
							<span key={i} className="tag">
								{a.provider}
								{a.email || a.accountId ? ` · ${a.email ?? a.accountId}` : ""}
							</span>
						))}
					</div>
				</section>
			)}

			{local && (
				<p className="muted">
					계정 추가, 우선순위와 예약 비율은{" "}
					<button type="button" className="link" onClick={() => setState({ view: { kind: "settings", tab: "accounts" } })}>
						설정 › 계정
					</button>
					에서 바꿉니다.
				</p>
			)}
		</div>
	);
}
