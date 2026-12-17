// The row under the composer: which model and effort this session runs on, a quick way to
// change them (for the session and per subagent), and how full the context is.
import { ChevronLeft, ChevronRight, ChevronUp, Loader2, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { AgentDef, LiveState, Message } from "../../shared/types";
import { cost, tokens as fmtTokens, joinSelector, modelKey, parseSelector } from "../lib/format";
import { t } from "../lib/i18n";
import { call, ensureLive, loadModels, runRpc, setState, toast, useApp } from "../store";
import { EffortChip, Meter, ModelChip, Popover } from "./common";

const EFFORT_NAME: Record<string, string> = { off: "끔", minimal: "최소", low: "낮음", medium: "중간", high: "높음", xhigh: "매우 높음", max: "최대", persistent: "지속" };
const effortName = (level: string): string => (level in EFFORT_NAME ? t(EFFORT_NAME[level]) : level);
const ALL_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"];

/** What the last model call occupied, for sessions that are not running (no window size known). */
function savedContext(messages: Message[]): number | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (m.role === "compactionSummary") return undefined;
		const u = m.role === "assistant" ? m.usage : undefined;
		if (!u) continue;
		const n = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0) + (u.output ?? 0);
		return n > 0 ? n : (u.totalTokens ?? undefined);
	}
	return undefined;
}

// ── pieces ─────────────────────────────────────────────────────────────────
function EffortRow({ value, levels, onPick, inherit }: { value?: string; levels: string[]; onPick: (level: string) => void; inherit?: string }) {
	return (
		<div className="mb-efforts">
			{inherit !== undefined && (
				<button type="button" className={!value ? "on" : ""} onClick={() => onPick("")}>
					{inherit}
				</button>
			)}
			{levels.map(l => (
				<button type="button" key={l} className={l === value ? "on" : ""} title={`effort: ${l}`} onClick={() => onPick(l)}>
					{effortName(l)}
				</button>
			))}
		</div>
	);
}

function ModelList({ models, value, onPick, clear }: { models: any[]; value?: string; onPick: (key: string, model?: any) => void; clear?: string }) {
	const [q, setQ] = useState("");
	const groups = useMemo(() => {
		const needle = q.trim().toLowerCase();
		const out = new Map<string, any[]>();
		for (const m of models) {
			if (needle && !`${m.provider}/${m.id} ${m.name}`.toLowerCase().includes(needle)) continue;
			out.set(m.provider, [...(out.get(m.provider) ?? []), m]);
		}
		return [...out.entries()];
	}, [models, q]);
	return (
		<div className="picker">
			<div className="picker-search">
				<Search size={14} />
				<input value={q} onChange={e => setQ(e.target.value)} placeholder={t("모델 검색")} />
			</div>
			<div className="picker-list mb-list">
				{clear && (
					<button type="button" className={`picker-item ${!value ? "active" : ""}`} onClick={() => onPick("")}>
						<span className="muted">{clear}</span>
					</button>
				)}
				{groups.map(([provider, list]) => (
					<div key={provider}>
						<div className="picker-group">{provider}</div>
						{list.map(m => (
							<button type="button" key={modelKey(m)} className={`picker-item ${modelKey(m) === value ? "active" : ""}`} onClick={() => onPick(modelKey(m), m)}>
								<span>
									{m.name}
									<small className="mono">{m.id}</small>
								</span>
								<small>{m.contextWindow ? `${fmtTokens(m.contextWindow)} ctx` : ""}</small>
							</button>
						))}
					</div>
				))}
				{!groups.length && <div className="picker-empty">{models.length ? t("일치하는 모델이 없습니다.") : t("모델 목록을 불러오는 중…")}</div>}
			</div>
		</div>
	);
}

type Overrides = Record<string, string | string[]>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// ── the panel ──────────────────────────────────────────────────────────────
function ModelPanel({ live, close }: { live: LiveState; close: () => void }) {
	const models = useApp(s => s.models);
	const local = useApp(s => s.hello?.role === "local");
	const [view, setView] = useState<"main" | "model" | { agent: string }>("main");
	const [agents, setAgents] = useState<AgentDef[]>();
	const [overrides, setOverrides] = useState<Overrides>({});
	const [roles, setRoles] = useState<Record<string, string>>({});
	const st = live.state;
	const current = st?.model;

	useEffect(() => {
		void loadModels();
		// Subagent settings are this PC's omp configuration: a paired remote device may not change it.
		if (!local) return;
		void (async () => {
			try {
				const [list, cfg] = await Promise.all([call<{ agents: AgentDef[] }>("agents.list"), call<Record<string, { value: any }>>("config.list")]);
				const off: string[] = cfg["task.disabledAgents"]?.value ?? [];
				setAgents(list.agents.filter(a => !off.includes(a.name)));
				setOverrides(cfg["task.agentModelOverrides"]?.value ?? {});
				setRoles(cfg.modelRoles?.value ?? {});
			} catch {
				setAgents([]);
			}
		})();
	}, [local]);

	/** What an agent actually runs on, following an @role alias one step. */
	const effective = (a: AgentDef): { model: string; level: string } => {
		const sel = one(overrides[a.name]) ?? a.model?.split(",")[0]?.trim();
		const p = parseSelector(sel);
		if (p.model.startsWith("@")) {
			const target = parseSelector(roles[p.model.slice(1)]);
			return { model: target.model, level: p.level || target.level || a.thinking || "" };
		}
		return { model: p.model, level: p.level || a.thinking || "" };
	};

	const setOverride = async (name: string, value: string) => {
		const next = { ...overrides };
		if (value) next[name] = value;
		else delete next[name];
		try {
			await call("config.set", { key: "task.agentModelOverrides", value: next });
			setOverrides(next);
		} catch (err: any) {
			toast(String(err.message), "error");
		}
	};

	if (view === "model")
		return (
			<div className="mb-panel">
				<button type="button" className="mb-back" onClick={() => setView("main")}>
					<ChevronLeft size={15} /> {t("이 세션의 모델")}
				</button>
				<ModelList
					models={models}
					value={modelKey(current)}
					onPick={(_k, m) => {
						if (m) void runRpc(live.liveId, { type: "set_model", provider: m.provider, modelId: m.id });
						setView("main");
					}}
				/>
			</div>
		);

	if (typeof view === "object") {
		const a = agents?.find(x => x.name === view.agent);
		if (!a) return null;
		const over = parseSelector(one(overrides[a.name]));
		// An effort alone needs a model to attach to: the agent's own default if it names one.
		const own = parseSelector(a.model?.split(",")[0]?.trim()).model;
		const base = over.model || own;
		return (
			<div className="mb-panel">
				<button type="button" className="mb-back" onClick={() => setView("main")}>
					<ChevronLeft size={15} /> {a.name}
				</button>
				<div className="mb-sub">
					<span className="mb-label">effort</span>
					{base ? <EffortRow value={over.level} levels={ALL_LEVELS} inherit={t("기본값")} onPick={l => void setOverride(a.name, l || (over.model && over.model !== own) ? joinSelector(base, l) : "")} /> : <small className="muted">{t("모델을 먼저 고르면 effort를 정할 수 있습니다.")}</small>}
				</div>
				<ModelList models={models} value={over.model} clear={a.model ? t("기본값 사용 ({model})", { model: a.model }) : t("기본값 사용 (세션 모델 상속)")} onPick={k => void setOverride(a.name, k ? joinSelector(k, over.level) : "")} />
			</div>
		);
	}

	return (
		<div className="mb-panel">
			<div className="mb-head">{t("이 세션")}</div>
			<button type="button" className="mb-row" onClick={() => setView("model")}>
				<span>{t("모델")}</span>
				<span className="mb-value">
					{current?.name ?? current?.id ?? t("모델 선택")}
					{current?.provider && <small className="mb-provider">{current.provider}</small>} <ChevronRight size={14} />
				</span>
			</button>
			<div className="mb-sub">
				<span className="mb-label">effort</span>
				<EffortRow value={st?.thinkingLevel} levels={["off", ...(current?.thinking?.efforts ?? [])]} onPick={level => void runRpc(live.liveId, { type: "set_thinking_level", level })} />
			</div>
			{local && (
				<>
					<div className="mb-head">
						{t("서브에이전트")}
						<button
							type="button"
							className="link"
							onClick={() => {
								close();
								setState({ view: { kind: "settings", tab: "agents" } });
							}}
						>
							{t("자세히")}
						</button>
					</div>
					<div className="mb-agents">
						{!agents && <div className="picker-empty">{t("불러오는 중…")}</div>}
						{agents?.map(a => {
							const e = effective(a);
							return (
								<button type="button" key={a.name} className="mb-row" title={a.description} onClick={() => setView({ agent: a.name })}>
									<span className="ellipsis">
										{a.name}
										{overrides[a.name] ? <i className="mb-dot" title={t("재정의됨")} /> : null}
									</span>
									<span className="mb-value">
										{e.model ? <ModelChip model={e.model} /> : <span className="muted">{t("세션 모델")}</span>}
										<EffortChip level={e.level} />
										<ChevronRight size={14} />
									</span>
								</button>
							);
						})}
					</div>
					<small className="mb-note">{t("서브에이전트 변경은 다음에 시작하는 작업부터 적용됩니다.")}</small>
				</>
			)}
		</div>
	);
}

// ── context ring ───────────────────────────────────────────────────────────
function ContextRing({ live, messages }: { live?: LiveState; messages: Message[] }) {
	const ctx = live?.phase === "ready" ? live.state?.contextUsage : undefined;
	const stats = live?.stats;
	if (!ctx?.contextWindow) {
		const est = savedContext(messages);
		return est ? (
			<span className="mb-est" title={t("마지막 모델 호출 기준 추정치")}>
				{t("컨텍스트 약 {n}", { n: fmtTokens(est) })}
			</span>
		) : null;
	}
	const pct = Math.max(0, Math.min(100, ctx.percent ?? (ctx.tokens / ctx.contextWindow) * 100));
	const r = 7;
	const len = 2 * Math.PI * r;
	const tone = pct >= 90 ? "bad" : pct >= 70 ? "warn" : "ok";
	const label = t("컨텍스트 {used} / {total}", { used: fmtTokens(ctx.tokens), total: fmtTokens(ctx.contextWindow) });
	return (
		<Popover
			up
			align="right"
			width={250}
			trigger={() => (
				<button type="button" className={`ctx-ring ctx-${tone}`} title={`${label} · ${Math.round(pct)}%`} aria-label={`${label} · ${Math.round(pct)}%`}>
					<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
						<circle className="ctx-track" cx="10" cy="10" r={r} />
						<circle className="ctx-fill" cx="10" cy="10" r={r} strokeDasharray={`${(len * pct) / 100} ${len}`} transform="rotate(-90 10 10)" />
					</svg>
				</button>
			)}
		>
			{close => (
				<div className="ctx-pop">
					<b>
						{t("컨텍스트")} {Math.round(pct)}%
					</b>
					<Meter value={pct} tone={tone} />
					<small>{t("{used} / {total} 토큰", { used: fmtTokens(ctx.tokens), total: fmtTokens(ctx.contextWindow) })}</small>
					{stats && (
						<small>
							{t("입력 {n}", { n: fmtTokens(stats.tokens?.input) })} · {t("출력 {n}", { n: fmtTokens(stats.tokens?.output) })} · {cost(stats.cost)}
						</small>
					)}
					<button
						type="button"
						className="btn btn-sm"
						onClick={() => {
							close();
							if (live) void runRpc(live.liveId, { type: "compact" });
						}}
					>
						{t("컨텍스트 압축")}
					</button>
				</div>
			)}
		</Popover>
	);
}

// ── the bar ────────────────────────────────────────────────────────────────
export function ModelBar({ live, messages, savedModel, savedLevel }: { live?: LiveState; messages: Message[]; savedModel?: string; savedLevel?: string }) {
	const ready = live?.phase === "ready";
	const st = live?.state;
	useEffect(() => {
		if (ready) void loadModels();
	}, [ready]);
	const saved = parseSelector(savedModel).model;
	const name = ready ? (st?.model?.name ?? st?.model?.id) : saved ? saved.slice(saved.indexOf("/") + 1) : undefined;
	// The same model name can come from several providers, each with its own key.
	const provider = ready ? st?.model?.provider : saved.includes("/") ? saved.slice(0, saved.indexOf("/")) : undefined;
	const level = ready ? st?.thinkingLevel : savedLevel;
	// The model can only be changed on a running omp. A saved or stopped session is started by
	// the click itself, and the panel opens as soon as omp is ready.
	const [want, setWant] = useState(false);
	const phase = live?.phase;
	useEffect(() => {
		if (phase === "exited") setWant(false);
	}, [phase]);
	const begin = async () => {
		if (ready || want) return;
		setWant(true);
		if (!(await ensureLive())) setWant(false);
	};
	const button = (
		<button type="button" className="mb-btn" onClick={() => void begin()} title={ready ? t("모델과 effort 바꾸기") : want ? t("omp를 시작하는 중…") : t("눌러서 세션을 시작하고 모델을 바꿉니다.")}>
			<span className="mb-name">{name ?? t("모델")}</span>
			{provider && <span className="mb-provider">{provider}</span>}
			{level && <span className="mb-level">{effortName(level)}</span>}
			{want && !ready ? <Loader2 size={13} className="spin" /> : <ChevronUp size={13} />}
		</button>
	);
	return (
		<div className="modelbar">
			{ready && live ? (
				<Popover up align="right" width={360} defaultOpen={want} trigger={() => button}>
					{close => <ModelPanel live={live} close={close} />}
				</Popover>
			) : (
				button
			)}
			<ContextRing live={live} messages={messages} />
		</div>
	);
}
