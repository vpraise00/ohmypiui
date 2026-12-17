import { AlertTriangle, ArrowDown, ArrowUp, Bot, Brain, Check, ChevronRight, Columns2, Columns3, Copy, CornerDownRight, Download, ExternalLink, FileText, Grid2x2, Hourglass, ListPlus, Loader2, MoreHorizontal, PanelRight, Paperclip, Pencil, ShieldQuestion, Square, Terminal, Undo2, Upload, Wrench, X } from "lucide-react";
import { Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { indexToolResults, messageText } from "../../shared/reduce";
import type { ContentBlock, LiveState, Message, ToolRun, UiRequest } from "../../shared/types";
import { type Artifact, extractArtifacts } from "../lib/artifacts";
import { type AttachedFile, attachFile, downloadFile, fileSize, fileUrl, isImagePath, sessionPath } from "../lib/files";
import { locale, t } from "../lib/i18n";
import { copyText } from "../lib/math";
import { ago, baseName, cost, duration, modelKey, shortPath, tokens } from "../lib/format";
import { call, canInsertPane, closePane, ensureLive, focusPane, getDragged, getState, loadLibrary, loadModels, MAX_PANES, openLive, openSaved, paneLive, placePane, rpc, run, runRpc, type Sel, setDragged, setPrefs, setState, splitPane, startSession, toast, useApp } from "../store";
import { ArtifactCard, ArtifactContext, CodeBlock, EffortChip, EffortSelect, Markdown, Meter, ModelChip, ModelPicker, NavButton, Popover, Resizer, StatusDot } from "./common";
import { HtmlFormCard } from "./HtmlForm";
import { ModelBar } from "./ModelBar";
import { RightPanel } from "./RightPanel";

// ── tool cards ─────────────────────────────────────────────────────────────
function argSummary(name: string, args: any): string {
	if (!args || typeof args !== "object") return "";
	const v = args.command ?? args.path ?? args.file_path ?? args.pattern ?? args.query ?? args.url ?? args.description ?? args.prompt;
	if (typeof v === "string") return v.split("\n")[0];
	if (name === "task" && Array.isArray(args.tasks)) return t("{n}개 작업", { n: args.tasks.length });
	const first = Object.values(args).find(x => typeof x === "string") as string | undefined;
	return first ? first.split("\n")[0] : "";
}

/** Pictures a tool returned (screenshots, generated or read images). */
function resultImages(r: any): { data: string; mimeType: string }[] {
	const c = r?.content;
	return Array.isArray(c) ? c.filter((b: any) => b?.type === "image" && typeof b.data === "string" && b.data.length > 0) : [];
}

/** Tools that leave a file behind, and the argument that names it. */
function producedFile(name: string, args: any): string | undefined {
	if (!args || typeof args !== "object" || !/write|edit|create|save|export|generate|download|notebook|patch/i.test(name)) return undefined;
	const p = args.path ?? args.file_path ?? args.output ?? args.output_path ?? args.filename;
	return typeof p === "string" && p.trim() ? p : undefined;
}

function resultText(r: any): string {
	const c = r?.content;
	if (!Array.isArray(c)) return "";
	return c
		.filter((b: any) => b.type === "text")
		.map((b: any) => b.text)
		.join("\n");
}

const ToolCard = memo(function ToolCard({ block, result, run }: { block: ContentBlock; result?: Message; run?: ToolRun }) {
	const [open, setOpen] = useState(false);
	const { refs, artifacts, liveId } = useContext(ArtifactContext);
	const name = block.name ?? "tool";
	const status = result ? (result.isError ? "error" : "done") : (run?.status ?? (block._argsText !== undefined ? "writing" : "pending"));
	const output = result ? resultText(result) : resultText(run?.result ?? run?.partial);
	const ref = block.id ? refs.get(`tool:${block.id}`) : undefined;
	const artifact = ref ? artifacts.find(a => a.id === ref.id) : undefined;
	const subResults: any[] | undefined = name === "task" ? (result?.details?.results ?? run?.result?.details?.results) : undefined;
	const args = { ...(block.arguments ?? {}) };
	if (artifact && typeof args.content === "string") args.content = t("({n}줄 — 아티팩트 패널에서 보기)", { n: args.content.split("\n").length });
	const images = resultImages(result ?? run?.result);
	const file = status === "done" ? producedFile(name, block.arguments) : undefined;
	return (
		<div className={`tool tool-${status}`}>
			<div className="tool-row">
			<button type="button" className="tool-head" onClick={() => setOpen(o => !o)} aria-expanded={open}>
				<ChevronRight size={13} className={open ? "rot" : ""} />
				{name === "bash" ? <Terminal size={14} /> : name === "task" ? <Bot size={14} /> : <Wrench size={14} />}
				<b>{name}</b>
				<span className="tool-arg mono">{argSummary(name, block.arguments)}</span>
				<span className="tool-status">
					{status === "running" || status === "writing" ? <Loader2 size={13} className="spin" /> : status === "error" ? <X size={13} /> : status === "done" ? <Check size={13} /> : null}
					{run?.endedAt ? <small>{duration(run.endedAt - run.startedAt)}</small> : null}
				</span>
			</button>
			{file && (
				<button type="button" className="icon-btn tool-dl" disabled={!liveId} title={liveId ? t("파일 내려받기: {file}", { file }) : t("실행 중인 세션에서만 내려받을 수 있습니다. 메시지를 보내 세션을 이어가면 활성화됩니다.")} onClick={() => liveId && downloadFile(liveId, file)}>
					<Download size={14} />
				</button>
			)}
			</div>
			{images.length > 0 && (
				<div className="tool-images">
					{images.map((img, i) => (
						<a key={i} href={`data:${img.mimeType};base64,${img.data}`} download={`${name}-${i + 1}.${(img.mimeType.split("/")[1] ?? "png").replace("jpeg", "jpg")}`} title={t("클릭하면 내려받습니다")}>
							<img src={`data:${img.mimeType};base64,${img.data}`} alt={t("도구 결과 이미지")} />
						</a>
					))}
				</div>
			)}
			{file && liveId && isImagePath(file) && !images.length && (
				<div className="tool-images">
					<img src={fileUrl(liveId, file)} alt={file} loading="lazy" />
				</div>
			)}
			{subResults && (
				<div className="tool-subs">
					{subResults.map(r => (
						<div key={r.id} className="tool-sub">
							<StatusDot status={r.aborted ? "aborted" : r.exitCode === 0 ? "completed" : "failed"} />
							<b>{r.agent}</b>
							<span className="grow ellipsis">{r.task}</span>
							<ModelChip model={r.resolvedModel} />
							<EffortChip level={r.resolvedThinkingLevel} />
							<small className="num">{tokens(r.tokens)}</small>
						</div>
					))}
				</div>
			)}
			{open && (
				<div className="tool-body">
					<CodeBlock lang="json" code={JSON.stringify(args, null, 2)} maxHeight={220} />
					{output && <CodeBlock lang="text" code={output.length > 6000 ? `${output.slice(0, 6000)}\n${t("… ({n}자 생략)", { n: output.length - 6000 })}` : output} maxHeight={320} />}
				</div>
			)}
			{artifact && ref && <ArtifactCard artifact={artifact} version={ref.version} />}
		</div>
	);
});

function Thinking({ text, live }: { text: string; live: boolean }) {
	const [open, setOpen] = useState(false);
	if (!text.trim()) return null;
	return (
		<div className="thinking">
			<button type="button" className="thinking-head" onClick={() => setOpen(o => !o)} aria-expanded={open}>
				<ChevronRight size={13} className={open ? "rot" : ""} />
				<Brain size={13} /> {live ? t("생각하는 중…") : t("생각")}
			</button>
			{(open || live) && <div className={`thinking-body ${open ? "" : "clamp"}`}>{text}</div>}
		</div>
	);
}

function contentBlocks(m: Message): ContentBlock[] {
	if (typeof m.content === "string") return m.content ? [{ type: "text", text: m.content }] : [];
	return Array.isArray(m.content) ? m.content : [];
}

/** Where a composer takes text handed back to it: a message taken out of the queue, or one being unsent. */
const draftSinks = new Map<string, (text: string, images?: { data: string; mimeType: string }[]) => void>();

async function waitIdle(liveId: string): Promise<boolean> {
	for (let i = 0; i < 300; i++) {
		const l = getState().lives[liveId];
		if (!l || l.phase === "exited") return false;
		if (!l.busy) return true;
		await new Promise(r => setTimeout(r, 50));
	}
	return false;
}

/**
 * One of the user's own messages. In a running session it can be rewritten (the conversation goes
 * back to just before it and continues from the new text) or, while the agent is still answering
 * it, taken back into the composer.
 */
function UserMessage({ m, liveId, fromEnd, busy }: { m: Message; liveId?: string; fromEnd: number; busy: boolean }) {
	const text = messageText(m);
	const images = contentBlocks(m).filter(b => b.type === "image" && b.data && !String(b.data).startsWith("blob:"));
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const [working, setWorking] = useState(false);
	if (!text && !images.length) return null;
	const pictures = images.map(b => ({ data: String(b.data), mimeType: String(b.mimeType) }));

	const resend = async () => {
		const next = draft.trim();
		if (!liveId || working || (!next && !pictures.length)) return;
		setWorking(true);
		try {
			if (!(await run("live.rewind", { liveId, fromEnd, text }))) return;
			setEditing(false);
			await runRpc(liveId, { type: "prompt", message: next, ...(pictures.length ? { images: pictures.map(p => ({ type: "image", ...p })) } : {}) });
		} finally {
			setWorking(false);
		}
	};
	const unsend = async () => {
		if (!liveId || working) return;
		setWorking(true);
		try {
			await runRpc(liveId, { type: "abort" });
			if (!(await waitIdle(liveId))) return;
			if (!(await run("live.rewind", { liveId, fromEnd, text }))) return;
			draftSinks.get(liveId)?.(text, pictures);
		} finally {
			setWorking(false);
		}
	};

	if (editing)
		return (
			<div className="msg msg-user">
				<div className="bubble bubble-edit">
					{images.map((b, i) => (
						<img key={i} src={`data:${b.mimeType};base64,${b.data}`} alt={t("첨부 이미지")} />
					))}
					<textarea
						className="input"
						autoFocus
						rows={Math.min(Math.max(draft.split("\n").length, 2), 12)}
						value={draft}
						onChange={e => setDraft(e.target.value)}
						onKeyDown={e => {
							if (e.key === "Escape") setEditing(false);
							if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void resend();
						}}
					/>
					<small className="muted">{t("이 메시지 뒤의 대화는 접히고, 여기서부터 다시 진행합니다. 그동안 바뀐 파일은 되돌려지지 않습니다.")}</small>
					<div className="row end">
						<button type="button" className="btn btn-sm" disabled={working} onClick={() => setEditing(false)}>
							{t("취소")}
						</button>
						<button type="button" className="btn btn-sm btn-primary" disabled={working || (!draft.trim() && !pictures.length)} onClick={() => void resend()}>
							{working ? <Loader2 size={13} className="spin" /> : null} {t("다시 보내기")}
						</button>
					</div>
				</div>
			</div>
		);
	return (
		<div className="msg msg-user">
			<div className="bubble">
				{images.map((b, i) => (
					<img key={i} src={`data:${b.mimeType};base64,${b.data}`} alt={t("첨부 이미지")} />
				))}
				{text}
			</div>
			{liveId && fromEnd > 0 && (
				<div className={`msg-actions ${working ? "on" : ""}`}>
					{busy && fromEnd === 1 && (
						<button type="button" className="icon-btn" disabled={working} title={t("에이전트를 멈추고 이 메시지를 입력창으로 되돌립니다")} onClick={() => void unsend()}>
							{working ? <Loader2 size={13} className="spin" /> : <Undo2 size={13} />} {t("보내기 취소")}
						</button>
					)}
					{!busy && (
						<button type="button" className="icon-btn" title={t("이 메시지를 고쳐서 다시 보냅니다")} onClick={() => (setDraft(text), setEditing(true))}>
							<Pencil size={13} /> {t("수정")}
						</button>
					)}
				</div>
			)}
		</div>
	);
}

/**
 * A message that waits for the agent: sent, but not delivered yet. Until omp takes it, it can be
 * taken back to rewrite, dropped, or sent ahead of its turn.
 */
function QueuedMessage({ liveId, text, queue }: { liveId: string; text: string; queue: "steering" | "followUp" }) {
	const [working, setWorking] = useState(false);
	const [copied, setCopied] = useState(false);
	const act = async (fn: () => Promise<void>) => {
		if (working) return;
		setWorking(true);
		try {
			await fn();
		} finally {
			setWorking(false);
		}
	};
	/** Takes it out of the queue; `restore` hands the text back to the composer. */
	const remove = (restore: boolean) =>
		act(async () => {
			const r = await runRpc(liveId, { type: "remove_queued_message", message: text, queue });
			if (!r) return;
			if (!r.removed) return toast(t("이미 전달된 메시지라 취소할 수 없습니다."), "error");
			if (restore) draftSinks.get(liveId)?.(text, r.images);
		});
	const now = () =>
		act(async () => {
			// A follow-up first joins the messages that interrupt; then the run is interrupted to take them.
			if (queue === "followUp") {
				const r = await runRpc(liveId, { type: "promote_queued_message", message: text });
				if (!r) return;
				if (!r.promoted) return toast(t("이미 전달된 메시지입니다."), "error");
			}
			await runRpc(liveId, { type: "abort_and_deliver_queue" });
		});
	return (
		<div className="msg msg-user msg-queued">
			<div className="bubble">{text}</div>
			<div className="msg-actions on">
				<span className="msg-queued-note">
					{queue === "steering" ? <CornerDownRight size={12} /> : <ListPlus size={12} />} {queue === "steering" ? t("곧 끼어듦") : t("끝난 뒤 전달")}
				</span>
				<button type="button" className="icon-btn" disabled={working} title={t("대기 중인 메시지를 취소하고 입력창으로 되돌립니다")} aria-label={t("수정")} onClick={() => void remove(true)}>
					<Pencil size={13} />
				</button>
				<button
					type="button"
					className="icon-btn"
					title={t("복사")}
					aria-label={t("복사")}
					onClick={() => void copyText(text).then(ok => ok && (setCopied(true), setTimeout(() => setCopied(false), 1200)))}
				>
					{copied ? <Check size={13} /> : <Copy size={13} />}
				</button>
				<button type="button" className="icon-btn" disabled={working} title={t("보내기 취소")} aria-label={t("보내기 취소")} onClick={() => void remove(false)}>
					<X size={13} />
				</button>
				<button type="button" className="icon-btn" disabled={working} title={t("에이전트가 하던 일을 멈추고 이 메시지를 바로 전달합니다")} onClick={() => void now()}>
					{working ? <Loader2 size={13} className="spin" /> : null} {t("지금 보내기")}
				</button>
			</div>
		</div>
	);
}

const MessageView = memo(function MessageView({
	m,
	index,
	results,
	tools,
	streaming,
	liveId,
	fromEnd = 0,
	busy = false,
}: {
	m: Message;
	index: number;
	results: Record<string, Message>;
	tools: Record<string, ToolRun>;
	streaming: boolean;
	liveId?: string;
	fromEnd?: number;
	busy?: boolean;
}) {
	switch (m.role) {
		case "user":
			return <UserMessage m={m} liveId={liveId} fromEnd={fromEnd} busy={busy} />;
		case "assistant": {
			const blocks = contentBlocks(m);
			return (
				<div className="msg msg-assistant">
					{blocks.map((b, bi) => {
						if (b.type === "thinking") return <Thinking key={bi} text={b.thinking ?? ""} live={streaming && bi === blocks.length - 1} />;
						if (b.type === "text") return b.text ? <Markdown key={bi} text={b.text} refPrefix={`${index}:${bi}`} /> : null;
						if (b.type === "toolCall") return <ToolCard key={bi} block={b} result={b.id ? results[b.id] : undefined} run={b.id ? tools[b.id] : undefined} />;
						if (b.type === "image" && b.data) return <img key={bi} className="msg-image" src={`data:${b.mimeType};base64,${b.data}`} alt={t("생성된 이미지")} />;
						return null;
					})}
					{m.stopReason === "error" && (
						<div className="banner banner-error">
							<AlertTriangle size={14} /> {m.errorMessage || t("모델 호출에 실패했습니다.")}
						</div>
					)}
					{m.stopReason === "error" && AUTH_ERROR.test(m.errorMessage ?? "") && <AuthHelp provider={m.provider} />}
					{m.stopReason === "aborted" && <div className="msg-note">{t("중단됨")}</div>}
				</div>
			);
		}
		case "bashExecution":
			return (
				<div className="msg msg-assistant">
					<CodeBlock lang="bash" code={`$ ${m.command}\n${m.output ?? ""}`} maxHeight={260} />
				</div>
			);
		case "compactionSummary":
			return <div className="divider">{m.tokensBefore ? t("컨텍스트 압축됨 · 이전 {n} 토큰", { n: tokens(m.tokensBefore) }) : t("컨텍스트 압축됨")}</div>;
		case "branchSummary":
			return <div className="divider">{t("분기 요약")}</div>;
		case "custom":
		case "hookMessage": {
			if (m.display === false) return null;
			const text = messageText(m);
			return text ? (
				<div className="msg msg-custom">
					<Markdown text={text} />
				</div>
			) : null;
		}
		default:
			return null;
	}
});

// ── host-answered requests (approvals, questions, login links) ─────────────
const USAGE_LIMIT = /usage[ _-]?limit|rate[ _-]?limit|quota|limit (?:reached|exceeded)|too many requests|\b429\b|한도/i;
const clock = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });

/** omp would not start: a saved account setting fits two logins. One button puts it right. */
function PolicyRepair() {
	const local = useApp(s => s.hello?.role === "local");
	const [state, setState_] = useState<"idle" | "busy" | "done">("idle");
	const repair = async () => {
		setState_("busy");
		const r = await run<{ removed: number; ok: boolean }>("accounts.repair");
		setState_(r?.ok ? "done" : "idle");
		if (r && !r.ok) toast(t("자동으로 고치지 못했습니다. 설정 › 계정에서 확인하세요."), "error");
	};
	return (
		<div className="limit-card">
			<div className="limit-card-title">
				<AlertTriangle size={15} /> {t("계정 설정 때문에 omp가 시작되지 못했습니다")}
			</div>
			{state === "done" ? (
				<p>{t("고쳤습니다. 메시지를 보내면 세션이 다시 시작됩니다.")}</p>
			) : (
				<>
					<p>{t("같은 이메일로 로그인한 계정이 여러 개인데, 저장된 우선순위 설정이 어느 계정을 가리키는지 구분되지 않습니다. 문제가 된 우선순위·예약 비율 설정만 지웁니다. 로그인은 그대로입니다.")}</p>
					<div className="row end">
						<button type="button" className="btn btn-primary" disabled={!local || state === "busy"} onClick={() => void repair()}>
							{state === "busy" ? t("고치는 중…") : t("설정 고치기")}
						</button>
					</div>
				</>
			)}
		</div>
	);
}

/** omp is waiting out a usage limit and will carry on by itself when it resets. */
function LimitWait({ liveId, until, message }: { liveId: string; until: number; message: string }) {
	const [, tick] = useState(0);
	useEffect(() => {
		const id = setInterval(() => tick(n => n + 1), 30_000);
		return () => clearInterval(id);
	}, []);
	const left = Math.max(0, until - Date.now());
	const h = Math.floor(left / 3_600_000);
	const m = Math.ceil((left % 3_600_000) / 60_000);
	return (
		<div className="limit-card">
			<div className="limit-card-title">
				<Hourglass size={15} /> {t("사용량 한도에 도달함")}
			</div>
			<p>
				<b>{t("{time}에 자동으로 이어서 진행합니다", { time: clock(until) })}</b> <span className="muted">· {h > 0 ? t("{h}시간 {m}분 남음", { h, m }) : t("{m}분 남음", { m })}</span>
			</p>
			<p className="muted limit-card-detail">{message}</p>
			<div className="row end">
				<button type="button" className="btn" onClick={() => void rpc(liveId, { type: "abort_retry" })}>
					{t("기다리지 않고 중지")}
				</button>
			</div>
		</div>
	);
}

/** The turn stopped on a usage limit. Offers to carry on, by hand or when the limit resets. */
function LimitEnded({ liveId, provider }: { liveId: string; provider?: string }) {
	const auto = useApp(s => s.hello?.config.autoContinue !== false);
	const local = useApp(s => s.hello?.role === "local");
	const [at, setAt] = useState<number>();
	const [gone, setGone] = useState(false);
	useEffect(() => {
		let alive = true;
		void call<any>("usage.get")
			.then(u => {
				// Each account frees up when its last exhausted window resets; the session can go on
				// as soon as the first account does. An account with room left means the limit was
				// something else, and nothing is scheduled.
				const times: number[] = [];
				for (const r of (u?.reports ?? []).filter((x: any) => !provider || x.provider === provider)) {
					const full = (r.limits ?? []).filter((l: any) => (l.amount?.usedFraction ?? (l.amount?.limit ? l.amount.used / l.amount.limit : 0)) >= 0.995);
					const ends = full.map((l: any) => new Date(l.window?.resetsAt ?? 0).getTime()).filter((n: number) => n > Date.now());
					if (!full.length) return;
					if (ends.length) times.push(Math.max(...ends));
				}
				if (alive && times.length) setAt(Math.min(...times));
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [provider]);
	const resume = useCallback(() => {
		setGone(true);
		void rpc(liveId, { type: "resume" });
	}, [liveId]);
	useEffect(() => {
		if (!auto || !at) return;
		const ms = at - Date.now() + 45_000;
		if (ms > 2 ** 31 - 1) return;
		const id = setTimeout(resume, Math.max(ms, 5_000));
		return () => clearTimeout(id);
	}, [auto, at, resume]);
	if (gone) return null;
	return (
		<div className="limit-card">
			<div className="limit-card-title">
				<Hourglass size={15} /> {t("사용량 한도에 도달함")}
			</div>
			<p>{at ? (auto ? <b>{t("{time}에 자동으로 이어서 진행합니다", { time: clock(at) })}</b> : t("{time}에 한도가 초기화됩니다", { time: clock(at) })) : t("한도가 초기화되면 다시 시도할 수 있습니다.")}</p>
			<div className="row between">
				<label className="check">
					<input type="checkbox" checked={auto} disabled={!local} onChange={e => void run("app.config.set", { patch: { autoContinue: e.target.checked } })} /> {t("한도 초기화 시 자동 계속")}
				</label>
				<button type="button" className="btn btn-primary" onClick={resume}>
					{t("다시 시도")}
				</button>
			</div>
			{auto && at && <small className="muted">{t("이 대화를 화면에 열어 둔 동안에만 예약이 유지됩니다.")}</small>}
		</div>
	);
}

export function UiRequestCard({ liveId, req }: { liveId: string; req: UiRequest }) {
	const [text, setText] = useState(req.prefill ?? "");
	const [picked, setPicked] = useState<Record<string, string[]>>({});
	const [custom, setCustom] = useState<Record<string, string>>({});
	const answer = (response: Record<string, any>) => void call("live.ui", { liveId, response: { id: req.id, ...response } });
	const lines = (req.title ?? "").split("\n");
	const approval = lines[0]?.startsWith("Allow tool: ");
	const mustConfirm = useApp(s => s.hello?.config.resetConfirm !== false);

	// omp asks before spending a saved rate-limit reset. Only the user may say yes, and only for
	// this one time: "always" is offered only when confirmation has been switched off in Settings.
	const reset = req.method === "select" && /^Spend (?:a|\d+) saved (\w+) rate-limit resets?\?/.exec(lines[0] ?? "");
	if (reset)
		return (
			<div className="ui-req ui-req-approval">
				<div className="ui-req-title">
					<ShieldQuestion size={15} /> {t("저장된 초기화권 사용 승인 · {provider}", { provider: reset[1] })}
				</div>
				<p>{t("사용량 한도에 걸린 계정을 저장된 초기화권으로 되살리려고 합니다. 초기화권은 한 번 쓰면 사라지며, 승인하지 않으면 사용되지 않습니다.")}</p>
				{lines.length > 1 && <pre className="ui-req-detail">{lines.slice(1).join("\n").trim()}</pre>}
				<div className="ui-req-options">
					<button type="button" className="btn btn-primary" onClick={() => answer({ value: "Redeem once" })}>
						{t("이번 한 번 사용")}
					</button>
					<button type="button" className="btn" onClick={() => answer({ value: "Not now" })}>
						{t("사용 안 함")}
					</button>
					{!mustConfirm && (req.options ?? []).includes("Always redeem") && (
						<button type="button" className="btn" onClick={() => answer({ value: "Always redeem" })}>
							{t("앞으로 묻지 않고 사용")}
						</button>
					)}
					{(req.options ?? []).includes("Never redeem") && (
						<button type="button" className="btn btn-ghost" onClick={() => answer({ value: "Never redeem" })}>
							{t("앞으로도 사용 안 함")}
						</button>
					)}
				</div>
			</div>
		);

	if (req.method === "open_url")
		return (
			<div className="ui-req">
				<div className="ui-req-title">
					<ExternalLink size={15} /> {t("브라우저에서 로그인을 완료하세요")}
				</div>
				{req.instructions && <p className="muted">{req.instructions}</p>}
				<div className="row">
					<a className="btn btn-primary" href={req.url} target="_blank" rel="noreferrer">
						{t("로그인 페이지 열기")}
					</a>
					<button type="button" className="btn" onClick={() => answer({ cancelled: true })}>
						{t("닫기")}
					</button>
				</div>
			</div>
		);

	return (
		<div className={`ui-req ${approval ? "ui-req-approval" : ""}`}>
			<div className="ui-req-title">
				<ShieldQuestion size={15} /> {approval ? t("도구 실행 승인: {tool}", { tool: lines[0].slice(12) }) : lines[0] || (req.method === "form" || req.method === "ask" ? t("에이전트의 질문") : t("입력 요청"))}
			</div>
			{lines.length > 1 && <pre className="ui-req-detail">{lines.slice(1).join("\n").trim()}</pre>}
			{req.message && <p>{req.message}</p>}

			{req.method === "select" && (
				<div className="ui-req-options">
					{(req.options ?? []).map((o, i) => (
						<button type="button" key={o} className={`btn ${o === "Deny" ? "btn-danger" : i === 0 ? "btn-primary" : ""}`} onClick={() => answer({ value: o })} title={req.optionDetails?.[i]?.description}>
							{o}
						</button>
					))}
					<button type="button" className="btn btn-ghost" onClick={() => answer({ cancelled: true })}>
						{t("취소")}
					</button>
				</div>
			)}
			{req.method === "confirm" && (
				<div className="row">
					<button type="button" className="btn btn-primary" onClick={() => answer({ confirmed: true })}>
						{t("예")}
					</button>
					<button type="button" className="btn" onClick={() => answer({ confirmed: false })}>
						{t("아니오")}
					</button>
				</div>
			)}
			{(req.method === "input" || req.method === "editor") && (
				<form
					className={req.method === "editor" ? "col" : "row"}
					onSubmit={e => {
						e.preventDefault();
						answer({ value: text });
					}}
				>
					{req.method === "editor" ? (
						<textarea className="input grow" rows={6} value={text} onChange={e => setText(e.target.value)} />
					) : (
						<input className="input grow" type={req.secret ? "password" : "text"} placeholder={req.placeholder} value={text} onChange={e => setText(e.target.value)} />
					)}
					<div className="row">
						<button type="submit" className="btn btn-primary">
							{t("확인")}
						</button>
						<button type="button" className="btn" onClick={() => answer({ cancelled: true })}>
							{t("취소")}
						</button>
					</div>
				</form>
			)}
			{req.method === "ask" && (
				<div className="col">
					{(req.questions ?? []).map((qn: any) => (
						<div key={qn.id} className="ask-q">
							<b>{qn.question}</b>
							<div className="ui-req-options">
								{(qn.options ?? []).map((o: any) => {
									const on = (picked[qn.id] ?? []).includes(o.label);
									return (
										<button
											type="button"
											key={o.label}
											className={`btn ${on ? "btn-primary" : ""}`}
											title={o.description}
											onClick={() => setPicked(p => ({ ...p, [qn.id]: qn.multi ? (on ? (p[qn.id] ?? []).filter(x => x !== o.label) : [...(p[qn.id] ?? []), o.label]) : on ? [] : [o.label] }))}
										>
											{o.label}
											{qn.recommended === o.label ? ` (${t("권장")})` : ""}
										</button>
									);
								})}
							</div>
							<input className="input" placeholder={t("직접 입력")} value={custom[qn.id] ?? ""} onChange={e => setCustom(c => ({ ...c, [qn.id]: e.target.value }))} />
						</div>
					))}
					<div className="row">
						<button
							type="button"
							className="btn btn-primary"
							onClick={() =>
								answer({
									answers: (req.questions ?? []).map((qn: any) => {
										const c = (custom[qn.id] ?? "").trim();
										// A single-select answer is either one option or free text, never both.
										return c && !qn.multi ? { id: qn.id, selectedOptions: [], customInput: c } : { id: qn.id, selectedOptions: picked[qn.id] ?? [], ...(c ? { customInput: c } : {}) };
									}),
								})
							}
						>
							{t("답변 보내기")}
						</button>
						<button type="button" className="btn" onClick={() => answer({ cancelled: true })}>
							{t("건너뛰기")}
						</button>
					</div>
				</div>
			)}
			{req.method === "form" && (
				<HtmlFormCard html={String(req.html ?? "")} onSubmit={data => answer({ data })} onCancel={() => answer({ cancelled: true })} />
			)}
		</div>
	);
}

/** omp reports where a session is saved in English, with two long paths; say it briefly. */
/** The provider refused the credentials: an expired or wrong key, or a login that ran out. */
const AUTH_ERROR = /\b40[13]\b|api key|unauthori[sz]ed|authentication|invalid.*(token|credential)|expired/i;

/** What to do about a refused key: the app cannot fix it, but it can point at the two places that can. */
function AuthHelp({ provider }: { provider?: string }) {
	const local = useApp(s => s.hello?.role === "local");
	return (
		<div className="banner banner-row auth-help">
			<span>{provider ? t("{provider}의 인증이 만료됐거나 올바르지 않습니다. 다른 모델을 고르거나, 이 제공자에 다시 로그인하세요.", { provider }) : t("제공자 인증이 만료됐거나 올바르지 않습니다. 다른 모델을 고르거나, 다시 로그인하세요.")}</span>
			{local && (
				<span className="auth-help-actions">
					<button type="button" className="btn btn-sm" onClick={() => setState({ view: { kind: "settings", tab: "accounts" } })}>
						{t("계정")}
					</button>
					<button type="button" className="btn btn-sm" onClick={() => setState({ view: { kind: "settings", tab: "roles" } })}>
						{t("모델 역할")}
					</button>
				</span>
			)}
		</div>
	);
}

function noticeText(message: string): string {
	const file = (p: string) => baseName(p.replace(/[.,]$/, ""));
	let m = /^Session (S+) is open for writing in another omp process, so this session now saves to (S+)/.exec(message);
	if (m) return t("이 세션은 다른 omp 프로세스에서도 열려 있습니다. 내용이 섞이지 않도록 지금부터의 대화는 새 세션 파일에 저장됩니다: {file}", { file: file(m[2]) });
	m = /^Session (S+) changed on disk and no longer reads as this session; it is left untouched and this session now saves to (S+)/.exec(message);
	if (m) return t("세션 파일이 밖에서 바뀌어 그대로 두고, 지금부터의 대화는 새 세션 파일에 저장됩니다: {file}", { file: file(m[2]) });
	m = /^Another program kept writing to session (S+); it is left to that writer and this session now saves to (S+)/.exec(message);
	if (m) return t("다른 프로그램이 이 세션 파일에 계속 쓰고 있어, 지금부터의 대화는 새 세션 파일에 저장됩니다: {file}", { file: file(m[2]) });
	return message;
}

// ── composer ───────────────────────────────────────────────────────────────
async function waitReady(liveId: string): Promise<boolean> {
	// Up to five minutes: resuming a very large session (or one inside WSL) is slow.
	for (let i = 0; i < 6000; i++) {
		const l = getState().lives[liveId];
		if (!l || l.phase === "exited") return false;
		if (l.phase === "ready") return true;
		await new Promise(r => setTimeout(r, 50));
	}
	return false;
}

/** Inline images are sent to the model as pictures; anything else (or anything large) goes by path. */
const INLINE_IMAGE_MAX = 8 * 1024 * 1024;

function Composer({ live, disabledReason, dropRef }: { live?: LiveState; disabledReason?: string; dropRef: React.MutableRefObject<((files: Iterable<File>) => void) | undefined> }) {
	const [text, setText] = useState("");
	const [images, setImages] = useState<{ data: string; mimeType: string }[]>([]);
	const [files, setFiles] = useState<AttachedFile[]>([]);
	const [uploading, setUploading] = useState(0);
	const [sending, setSending] = useState(false);
	const [cmdIndex, setCmdIndex] = useState(0);
	const ta = useRef<HTMLTextAreaElement>(null);
	const fileInput = useRef<HTMLInputElement>(null);
	const busy = !!live?.busy;

	const sinkId = live?.liveId;
	useEffect(() => {
		if (!sinkId) return;
		draftSinks.set(sinkId, (handed, pictures) => {
			// Never over what is being typed: the returned text goes in front of it.
			setText(cur => (cur.trim() ? `${handed}\n${cur}` : handed));
			if (pictures?.length) setImages(cur => [...cur, ...pictures]);
			ta.current?.focus();
		});
		return () => void draftSinks.delete(sinkId);
	}, [sinkId]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: resize whenever the text changes
	useLayoutEffect(() => {
		const el = ta.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
	}, [text]);

	const slash = /^\/([^\s]*)$/.exec(text);
	const matches = slash ? (live?.commands ?? []).filter((c: any) => c.name.toLowerCase().startsWith(slash[1].toLowerCase())).slice(0, 8) : [];

	const addFiles = (list: Iterable<File>) => {
		for (const f of list) {
			if (/^image\/(png|jpeg|gif|webp)$/.test(f.type) && f.size <= INLINE_IMAGE_MAX) {
				const reader = new FileReader();
				reader.onload = () => {
					const url = String(reader.result);
					setImages(cur => [...cur, { data: url.slice(url.indexOf(",") + 1), mimeType: f.type }]);
				};
				reader.readAsDataURL(f);
				continue;
			}
			setUploading(n => n + 1);
			void attachFile(f)
				.then(a => setFiles(cur => (cur.some(x => x.path === a.path) ? cur : [...cur, a])))
				.catch(err => toast(`${f.name}: ${String(err?.message ?? err)}`, "error"))
				.finally(() => setUploading(n => n - 1));
		}
		ta.current?.focus();
	};
	dropRef.current = disabledReason ? undefined : addFiles;

	const send = async (mode: "steer" | "followUp") => {
		const typed = text.trim();
		if ((!typed && !images.length && !files.length) || sending || uploading > 0) return;
		setSending(true);
		try {
			const liveId = await ensureLive();
			if (!liveId || !(await waitReady(liveId))) {
				toast(t("omp 세션을 시작하지 못했습니다."), "error");
				return;
			}
			const cur = getState().lives[liveId];
			const imgs = images.map(i => ({ type: "image", ...i }));
			// Files travel as paths the agent can open with its own tools.
			const message = files.length ? `${typed}${typed ? "\n\n" : ""}Attached files:\n${files.map(f => `- ${sessionPath(f.path, cur)}`).join("\n")}` : typed;
			setText("");
			setImages([]);
			setFiles([]);
			await runRpc(liveId, { type: "prompt", message, ...(imgs.length ? { images: imgs } : {}), ...(cur?.busy ? { streamingBehavior: mode } : {}) });
		} finally {
			setSending(false);
			ta.current?.focus();
		}
	};

	return (
		<div className="composer-wrap">
			{matches.length > 0 && (
				<div className="slash-menu">
					{matches.map((c: any, i: number) => (
						<button type="button" key={c.name} className={`picker-item ${i === cmdIndex % matches.length ? "active" : ""}`} onClick={() => (setText(`/${c.name} `), ta.current?.focus())}>
							<span className="mono">/{c.name}</span>
							<small>{c.description}</small>
						</button>
					))}
				</div>
			)}
			<div className="composer">
				{(images.length > 0 || files.length > 0 || uploading > 0) && (
					<div className="attachments">
						{images.map((img, i) => (
							<span key={i} className="attachment">
								<img src={`data:${img.mimeType};base64,${img.data}`} alt={t("첨부")} />
								<button type="button" className="icon-btn" onClick={() => setImages(l => l.filter((_, j) => j !== i))} aria-label={t("첨부 제거")}>
									<X size={12} />
								</button>
							</span>
						))}
						{files.map(f => (
							<span key={f.path} className="attachment attachment-file" title={f.path}>
								<FileText size={15} />
								<span className="ellipsis">{f.name}</span>
								<small>{fileSize(f.size)}</small>
								<button type="button" className="icon-btn" onClick={() => setFiles(l => l.filter(x => x.path !== f.path))} aria-label={t("첨부 제거")}>
									<X size={12} />
								</button>
							</span>
						))}
						{uploading > 0 && (
							<span className="attachment attachment-file">
								<Loader2 size={14} className="spin" /> {t("파일 준비 중…")}
							</span>
						)}
					</div>
				)}
				<textarea
					ref={ta}
					rows={1}
					value={text}
					disabled={!!disabledReason}
					placeholder={disabledReason ?? (busy ? t("끼어들 메시지를 입력하세요 (Enter: 끼어들기 · Ctrl+Enter: 끝난 뒤 보내기)") : t("omp에게 요청하기  ·  / 로 명령"))}
					onChange={e => {
						setText(e.target.value);
						setCmdIndex(0);
					}}
					onPaste={e => {
						if (e.clipboardData.files.length) {
							addFiles([...e.clipboardData.files]);
							e.preventDefault();
						}
					}}
					onKeyDown={e => {
						if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
							e.preventDefault();
							setCmdIndex(i => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
						} else if (matches.length && e.key === "Tab") {
							e.preventDefault();
							setText(`/${matches[cmdIndex % matches.length].name} `);
						} else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
							e.preventDefault();
							void send(e.ctrlKey || e.metaKey || e.altKey ? "followUp" : "steer");
						} else if (e.key === "Escape" && busy && live) {
							void runRpc(live.liveId, { type: "abort" });
						}
					}}
				/>
				<div className="composer-bar">
					<input
						ref={fileInput}
						type="file"
						multiple
						hidden
						onChange={e => {
							if (e.target.files) addFiles([...e.target.files]);
							e.target.value = "";
						}}
					/>
					<button type="button" className="icon-btn" title={t("사진·파일 첨부 (끌어다 놓거나 붙여넣기도 됩니다)")} onClick={() => fileInput.current?.click()}>
						<Paperclip size={16} />
					</button>
					<span className="grow" />
					{busy && live ? (
						<>
							<button type="button" className="btn btn-sm" disabled={!text.trim()} onClick={() => void send("followUp")} title={t("현재 작업이 끝난 뒤 전달 (Ctrl+Enter)")}>
								<ListPlus size={14} /> {t("끝난 뒤")}
							</button>
							<button type="button" className="btn btn-sm" disabled={!text.trim()} onClick={() => void send("steer")} title={t("진행 중인 작업에 바로 전달 (Enter)")}>
								<CornerDownRight size={14} /> {t("끼어들기")}
							</button>
							<button type="button" className="btn btn-sm btn-danger" onClick={() => void runRpc(live.liveId, { type: "abort" })} title={t("중지 (Esc)")}>
								<Square size={12} /> {t("중지")}
							</button>
						</>
					) : (
						<button type="button" className="send-btn" disabled={(!text.trim() && !images.length && !files.length) || sending || uploading > 0 || !!disabledReason} onClick={() => void send("steer")} aria-label={t("보내기")}>
							{sending ? <Loader2 size={16} className="spin" /> : <ArrowUp size={16} />}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

// ── header ─────────────────────────────────────────────────────────────────
/** Marks a drag as one of this app's sessions; which session it is travels in the store. */
export const DRAG_TYPE = "application/x-ompui-session";

function Header({ live, title, cwd, env, index }: { live?: LiveState; title: string; cwd: string; env?: string; index: number }) {
	const home = useApp(s => s.hello?.home);
	const panel = useApp(s => s.panel);
	const paneCount = useApp(s => s.panes.length);
	const sel = useApp(s => s.panes[index]);
	const grid = useApp(s => s.prefs.grid);
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(title);
	const ready = live?.phase === "ready";

	const rename = async () => {
		setEditing(false);
		const name = draft.trim();
		if (!name || name === title) return;
		const liveId = await ensureLive();
		if (liveId && (await waitReady(liveId))) await runRpc(liveId, { type: "set_session_name", name });
	};

	return (
		<header className="chat-header">
			<NavButton />
			<div className="chat-title">
				{editing ? (
					// biome-ignore lint/a11y/noAutofocus: the field replaces the title the user just clicked
					<input className="input" autoFocus value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => void rename()} onKeyDown={e => (e.key === "Enter" ? void rename() : e.key === "Escape" && setEditing(false))} />
				) : (
					<button
						type="button"
						className="title-btn"
						title={t("이름 바꾸기")}
						onClick={() => (setDraft(title), setEditing(true))}
						draggable={!!sel && paneCount > 1}
						onDragStart={e => {
							if (!sel) return;
							e.dataTransfer.setData(DRAG_TYPE, "1");
							e.dataTransfer.effectAllowed = "move";
							setDragged(sel);
						}}
						onDragEnd={() => setDragged(undefined)}
					>
						{title}
					</button>
				)}
				<small className="mono" title={cwd}>
					{shortPath(cwd, home)}
				</small>
			</div>
			<div className="chat-controls">
				<Popover
					align="right"
					width={210}
					trigger={() => (
						<button type="button" className="icon-btn" aria-label={t("더보기")}>
							<MoreHorizontal size={17} />
						</button>
					)}
				>
					{close => (
						<div className="picker-list">
							<button type="button" className="picker-item" disabled={!ready} onClick={() => (close(), live && void runRpc(live.liveId, { type: "compact" }))}>
								{t("컨텍스트 압축")}
							</button>
							<button type="button" className="picker-item" disabled={!cwd} onClick={() => (close(), void startSession(cwd, env))}>
								{t("같은 프로젝트에서 새 세션")}
							</button>
							<button type="button" className="picker-item" disabled={!live || live.phase === "exited"} onClick={() => (close(), live && void call("live.stop", { liveId: live.liveId }))}>
								{t("omp 프로세스 종료")}
							</button>
						</div>
					)}
				</Popover>
				{paneCount >= 3 && (
					<button type="button" className="icon-btn hide-narrow" title={grid ? t("한 줄로 나란히 배치") : t("2×2 격자로 배치")} onClick={() => setPrefs({ grid: !grid })}>
						{grid ? <Columns3 size={17} /> : <Grid2x2 size={17} />}
					</button>
				)}
				{paneCount < MAX_PANES && (
					<button type="button" className="icon-btn hide-narrow" title={t("화면 분할 — 옆에 다른 세션 열기")} onClick={() => splitPane()}>
						<Columns2 size={17} />
					</button>
				)}
				{paneCount > 1 && (
					<button type="button" className="icon-btn hide-narrow" title={t("이 분할 닫기")} onClick={() => closePane(index)}>
						<X size={17} />
					</button>
				)}
				<button type="button" className={`icon-btn ${panel.open ? "on" : ""}`} title={t("패널 열기/닫기")} onClick={() => setState({ panel: { ...panel, open: !panel.open } })}>
					<PanelRight size={17} />
				</button>
			</div>
		</header>
	);
}

// ── empty pane (split view) ────────────────────────────────────────────────
function EmptyPane({ index, canClose }: { index: number; canClose: boolean }) {
	const saved = useApp(s => s.saved);
	const lives = useApp(s => s.lives);
	const panes = useApp(s => s.panes);
	const open = new Set(panes.flatMap(p => [p.liveId, p.path]).filter(Boolean));
	const running = Object.values(lives).filter(l => l.kind === "session" && !open.has(l.liveId));
	const runningFiles = new Set(Object.values(lives).map(l => l.sessionFile));
	const recent = saved.filter(s => !open.has(s.path) && !runningFiles.has(s.path)).slice(0, 12);
	return (
		<div className="chat pane-empty">
			<header className="chat-header">
				<NavButton />
				<div className="chat-title">
					<b>{t("세션 선택")}</b>
				</div>
				{canClose && (
					<button type="button" className="icon-btn" title={t("이 분할 닫기")} onClick={() => closePane(index)}>
						<X size={17} />
					</button>
				)}
			</header>
			<div className="transcript">
				<div className="transcript-inner">
					<p className="muted">{t("이 칸에 열 세션을 고르세요. 왼쪽 목록에서 골라도 이 칸에 열립니다.")}</p>
					{running.length > 0 && <h5 className="pane-h">{t("실행 중")}</h5>}
					{running.map(l => (
						<button type="button" key={l.liveId} className="picker-item" onClick={() => openLive(l.liveId)}>
							<StatusDot status={l.busy ? "running" : "ready"} />
							<span className="grow ellipsis">{l.title ?? baseName(l.cwd)}</span>
							<small>{baseName(l.cwd)}</small>
						</button>
					))}
					{recent.length > 0 && <h5 className="pane-h">{t("최근 세션")}</h5>}
					{recent.map(s => (
						<button type="button" key={s.path} className="picker-item" onClick={() => void openSaved(s.path)}>
							<StatusDot status={s.status} />
							<span className="grow ellipsis">{s.title ?? s.firstMessage ?? t("제목 없음")}</span>
							<small>
								{baseName(s.cwd)} · {ago(s.modified)}
							</small>
						</button>
					))}
					{!running.length && !recent.length && <div className="empty-note">{t("열 수 있는 다른 세션이 없습니다.")}</div>}
				</div>
			</div>
		</div>
	);
}

// ── chat view ──────────────────────────────────────────────────────────────
export function Chat() {
	const panes = useApp(s => s.panes);
	const focus = useApp(s => s.focus);
	const panel = useApp(s => s.panel);
	const split = useApp(s => s.prefs.split);
	const grid = useApp(s => s.prefs.grid);
	const [host, setHost] = useState<HTMLElement | null>(null);
	const row = useRef<HTMLDivElement>(null);
	// Where a dragged session would land: in a pane, or in a new one at its left or right edge.
	const [drop, setDrop] = useState<{ index: number; where: "replace" | "before" | "after" } | null>(null);
	const many = panes.length >= 3;
	const zone = (e: React.DragEvent<HTMLElement>, index: number) => {
		const sel = getDragged();
		if (!sel || !e.dataTransfer.types.includes(DRAG_TYPE)) return null;
		const r = e.currentTarget.getBoundingClientRect();
		const x = (e.clientX - r.left) / r.width;
		const where = !canInsertPane(getState(), sel) ? "replace" : x < 0.28 ? "before" : x > 0.72 ? "after" : "replace";
		return { index, where } as const;
	};
	const ratio = (clientX: number) => {
		const r = row.current!.getBoundingClientRect();
		return Math.min(0.75, Math.max(0.25, (clientX - r.left) / r.width));
	};
	return (
		<div className="chat-layout">
			<div
				className={`panes ${panes.length > 1 ? "split" : ""} ${many ? `many n${panes.length}` : ""} ${many && grid ? "grid" : ""}`}
				ref={row}
				style={{ "--split": split, "--n": panes.length } as React.CSSProperties}
				onDragLeave={e => {
					if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
				}}
			>
				{panes.map((sel, i) => (
					<Fragment key={i}>
						{i > 0 && !many && (
							<Resizer
								className="resizer-split"
								label={t("분할 경계")}
								onDrag={x => row.current!.style.setProperty("--split", String(ratio(x)))}
								onEnd={x => setPrefs({ split: ratio(x) })}
								onReset={() => (row.current!.style.setProperty("--split", "0.5"), setPrefs({ split: 0.5 }))}
								onNudge={d => setPrefs({ split: Math.min(0.75, Math.max(0.25, split + d * 0.03)) })}
							/>
						)}
						<div
							className={`pane ${i === focus ? "focused" : ""}`}
							onPointerDownCapture={() => focusPane(i)}
							onFocusCapture={() => focusPane(i)}
							onDragOver={e => {
								const z = zone(e, i);
								if (!z) return;
								e.preventDefault();
								e.dataTransfer.dropEffect = "move";
								if (drop?.index !== z.index || drop.where !== z.where) setDrop(z);
							}}
							onDrop={e => {
								const z = zone(e, i);
								const dragged = getDragged();
								setDrop(null);
								setDragged(undefined);
								if (!z || !dragged) return;
								e.preventDefault();
								placePane(dragged, z.index, z.where);
							}}
						>
							{drop?.index === i && <div className={`drop-hint drop-${drop.where}`} />}
							{sel.liveId || sel.path ? <ChatPane index={i} sel={sel} host={i === focus ? host : null} /> : <EmptyPane index={i} canClose={panes.length > 1} />}
						</div>
					</Fragment>
				))}
			</div>
			{panel.open && <div className="panel-host" ref={setHost} />}
		</div>
	);
}

function ChatPane({ index, sel, host }: { index: number; sel: Sel; host: HTMLElement | null }) {
	const live = useApp(s => paneLive(s, s.panes[index]));
	const transcript = useApp(s => (sel.path ? s.transcripts[sel.path] : undefined));
	const savedMeta = useApp(s => s.saved.find(x => x.path === sel.path));
	const role = useApp(s => s.hello?.role);
	const ompFound = useApp(s => s.hello?.omp.found);
	const scroller = useRef<HTMLDivElement>(null);
	const stick = useRef(true);
	const dropRef = useRef<((files: Iterable<File>) => void) | undefined>(undefined);
	const [dragging, setDragging] = useState(false);
	const dragDepth = useRef(0);
	const hasFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes("Files");

	const useLive = !!live && (live.phase !== "exited" || live.messages.length > 0 || !transcript);
	const messages = useMemo(() => {
		if (!useLive || !live) return transcript?.messages ?? [];
		const streaming = Object.values(live.streaming);
		return streaming.length ? [...live.messages, ...streaming] : live.messages;
	}, [useLive, live, transcript]);
	const streamingFrom = useLive && live ? live.messages.length : messages.length;
	const results = useMemo(() => indexToolResults(messages), [messages]);
	// Each user message's place counted from the end: how the server finds it again in omp's history.
	const userFromEnd = useMemo(() => {
		const out: number[] = [];
		let n = 0;
		for (let i = messages.length - 1; i >= 0; i--) out[i] = messages[i].role === "user" ? ++n : 0;
		return out;
	}, [messages]);
	// The conversation ended on a usage-limit error (omp did not, or could not, wait it out).
	const last = messages[messages.length - 1];
	const lastLimit = useLive && last?.role === "assistant" && last.stopReason === "error" && USAGE_LIMIT.test(last.errorMessage ?? "");
	const liveId = live && live.phase !== "exited" ? live.liveId : undefined;
	const extracted = useMemo(() => extractArtifacts(messages), [messages]);
	// The library is keyed by the session file, so a conversation that has none yet is not collected.
	const sessionFile = live?.sessionFile ?? sel.path;
	const library = useApp(s => s.library);
	const savedIds = useMemo(() => new Set((library ?? []).filter(a => a.session === sessionFile).map(a => a.artifactId)), [library, sessionFile]);
	const sessionTitle = live?.title ?? transcript?.title ?? savedMeta?.title;
	const sessionCwd = live?.cwd ?? savedMeta?.cwd;
	const syncLibrary = useCallback(
		(list: Artifact[], save?: boolean) => {
			if (!sessionFile) return;
			const items = list
				.map(a => ({ id: a.id, title: a.title, kind: a.kind, lang: a.lang, path: a.path, save, versions: a.versions.filter(v => typeof v.content === "string").map(v => ({ content: v.content, at: v.at, source: v.source })) }))
				.filter(a => a.versions.length);
			if (items.length) void call("artifacts.sync", { session: sessionFile, title: sessionTitle, cwd: sessionCwd, env: live?.env ?? savedMeta?.env, items }).catch(() => {});
		},
		[sessionFile, sessionTitle, sessionCwd, live?.env, savedMeta?.env],
	);
	const busy = !!live?.state?.busy || (useLive && !!live && Object.keys(live.streaming).length > 0);
	const synced = useRef("");
	useEffect(() => {
		if (busy || !sessionFile || !library) return;
		const list = extracted.artifacts.filter(a => a.kind !== "code" || savedIds.has(a.id));
		const sig = `${sessionFile}|${sessionTitle ?? ""}|` + list.map(a => `${a.id}:${a.versions.length}:${a.versions.at(-1)?.content?.length ?? 0}`).join(",");
		if (!list.length || sig === synced.current) return;
		const timer = setTimeout(() => {
			synced.current = sig;
			syncLibrary(list);
		}, 1200);
		return () => clearTimeout(timer);
	}, [busy, sessionFile, sessionTitle, library, extracted, savedIds, syncLibrary]);
	useEffect(() => {
		if (!getState().library) void loadLibrary();
	}, []);
	const artifactCtx = useMemo(
		() => ({
			...extracted,
			liveId: liveId,
			open: (id: string, version?: number) => setState(s => ({ panel: { ...s.panel, open: true, tab: "artifacts", artifactId: id, version } })),
			saved: savedIds,
			save: sessionFile
				? (a: Artifact) => {
						if (!a.versions.some(v => typeof v.content === "string")) return toast(t("파일을 수정한 기록만 있어 저장할 내용이 없습니다."), "error");
						syncLibrary([a], true);
						toast(t("보관함에 저장했습니다."));
					}
				: undefined,
		}),
		[extracted, liveId, savedIds, sessionFile, syncLibrary],
	);

	// Keep the newest output in view unless the reader scrolled up.
	const [away, setAway] = useState(false);
	const toBottom = useCallback((smooth?: boolean) => {
		const el = scroller.current;
		if (!el) return;
		stick.current = true;
		setAway(false);
		if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
		else el.scrollTop = el.scrollHeight;
	}, []);
	// Another conversation always opens at its newest message. Declared before the effect below so
	// it runs first: the scroll position left by the previous conversation must not decide.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset when another conversation is selected
	useLayoutEffect(() => {
		stick.current = true;
		setAway(false);
	}, [sel.liveId, sel.path]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs on every transcript change
	useLayoutEffect(() => {
		const el = scroller.current;
		if (el && stick.current) el.scrollTop = el.scrollHeight;
	}, [messages, live?.uiRequests.length, sel.liveId, sel.path]);
	// Content keeps growing after it is first drawn (highlighting, images, diagrams, a loading
	// transcript): follow it for as long as the reader has not scrolled away.
	useEffect(() => {
		const el = scroller.current;
		const inner = el?.firstElementChild;
		if (!el || !inner || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(() => {
			if (stick.current) el.scrollTop = el.scrollHeight;
		});
		ro.observe(inner);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	const [dismissed, setDismissed] = useState<Record<string, number>>({});
	const firstUser = messages.find(m => m.role === "user");
	const title = live?.title ?? transcript?.title ?? savedMeta?.title ?? (firstUser ? messageText(firstUser).split("\n")[0].slice(0, 60) : "") ?? "";
	const cwd = live?.cwd ?? transcript?.header?.cwd ?? savedMeta?.cwd ?? "";
	const stats = live?.stats;
	const disabledReason = !ompFound ? t("omp가 설치되어 있지 않습니다. 설정 › 일반을 확인하세요.") : undefined;

	return (
		<ArtifactContext.Provider value={artifactCtx}>
				<div
					className={`chat ${dragging ? "dropping" : ""}`}
					onDragEnter={e => {
						if (!hasFiles(e)) return;
						e.preventDefault();
						dragDepth.current++;
						setDragging(true);
					}}
					onDragOver={e => hasFiles(e) && e.preventDefault()}
					onDragLeave={e => {
						if (hasFiles(e) && --dragDepth.current <= 0) setDragging(false);
					}}
					onDrop={e => {
						if (!hasFiles(e)) return;
						e.preventDefault();
						dragDepth.current = 0;
						setDragging(false);
						if (dropRef.current) dropRef.current([...e.dataTransfer.files]);
					}}
				>
					{dragging && (
						<div className="drop-overlay">
							<Upload size={22} />
							<b>{t("여기에 놓아 첨부")}</b>
							<small>{t("사진은 그대로 보내고, 다른 파일은 경로로 전달합니다")}</small>
						</div>
					)}
					<Header live={live} index={index} title={title || t("새 세션")} cwd={cwd} env={savedMeta?.env} />
					<div
						className="transcript"
						ref={scroller}
						onScroll={e => {
							const el = e.currentTarget;
							stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
							setAway(!stick.current && el.scrollHeight - el.scrollTop - el.clientHeight > 240);
						}}
					>
						<div className="transcript-inner">
							{!live && transcript && <div className="banner">{savedMeta?.envLabel ? t("저장된 omp 세션입니다 ({env}). 메시지를 보내면 omp가 이 세션을 이어받습니다.", { env: savedMeta.envLabel }) : t("저장된 omp 세션입니다. 메시지를 보내면 omp가 이 세션을 이어받습니다.")}</div>}
							{!useLive && transcript?.omitted ? <div className="divider">{t("큰 세션이라 앞부분 메시지 {n}개는 표시하지 않았습니다", { n: transcript.omitted.toLocaleString() })}</div> : null}
							{!live && sel.path && !transcript && <div className="empty-note">{t("세션을 불러오는 중…")}</div>}
							{live?.phase === "starting" && (
								<div className="banner">
									<Loader2 size={14} className="spin" /> {t("omp를 시작하는 중…")}
								</div>
							)}
							{live?.phase === "exited" && /auth\.accountPolicies\[\d+\]\.account matches/.test(live.error ?? "") && <PolicyRepair />}
							{live?.phase === "exited" && !/auth\.accountPolicies\[\d+\]\.account matches/.test(live.error ?? "") && (
								<div className={`banner ${live.error ? "banner-error" : ""}`}>
									{live.error ? t("omp가 종료되었습니다: {error}", { error: live.error }) : t("omp 프로세스가 종료되었습니다. 메시지를 보내면 다시 시작합니다.")}
								</div>
							)}
							{messages.length === 0 && live?.phase === "ready" && (
								<div className="hero">
									<h2>{t("무엇을 도와드릴까요?")}</h2>
									<p className="muted mono">{cwd}</p>
								</div>
							)}
							{messages.map((m, i) => (
								<MessageView key={i} m={m} index={i} results={results} tools={live?.tools ?? {}} streaming={i >= streamingFrom} liveId={live?.phase === "ready" ? live.liveId : undefined} fromEnd={m.role === "user" ? userFromEnd[i] : 0} busy={!!live?.busy} />
							))}
							{live?.busy && live.retry?.until && live.retry.until - Date.now() > 90_000 && <LimitWait liveId={live.liveId} until={live.retry.until} message={live.retry.errorMessage} />}
							{live && !live.busy && live.phase === "ready" && lastLimit && <LimitEnded key={messages.length} liveId={live.liveId} provider={live.state?.model?.provider} />}
							{live?.busy && !(live.retry?.until && live.retry.until - Date.now() > 90_000) && !Object.keys(live.streaming).length && !live.uiRequests.length && (
								<div className="working">
									<Loader2 size={14} className="spin" /> {live.compacting ? t("컨텍스트 압축 중…") : live.retry ? t("재시도 {attempt}/{max}…", { attempt: live.retry.attempt, max: live.retry.maxAttempts }) : t("작업 중…")}
								</div>
							)}
							{live?.queue.steering.map((q, i) => (
								<QueuedMessage key={`s${i}:${q}`} liveId={live.liveId} text={q} queue="steering" />
							))}
							{live?.queue.followUp.map((q, i) => (
								<QueuedMessage key={`f${i}:${q}`} liveId={live.liveId} text={q} queue="followUp" />
							))}
							{live?.uiRequests.map(r => (
								<UiRequestCard key={r.id} liveId={live.liveId} req={r} />
							))}
							{live?.notices.filter(n => n.at > (dismissed[live.liveId] ?? 0) && !(n.level === "error" && last?.stopReason === "error" && n.message === last.errorMessage)).slice(-2).map(n => (
								<div key={n.at} className={`banner banner-row ${n.level === "error" ? "banner-error" : n.level === "warning" ? "banner-warn" : ""}`}>
									<span>{noticeText(n.message)}</span>
									<button type="button" className="icon-btn" aria-label={t("닫기")} title={t("닫기")} onClick={() => setDismissed(d => ({ ...d, [live.liveId]: n.at }))}>
										<X size={13} />
									</button>
								</div>
							))}
						</div>
					</div>
					{away && (
						<div className="jump-wrap">
							<button type="button" className="jump-bottom" onClick={() => toBottom(true)} title={t("최신 메시지로")} aria-label={t("최신 메시지로")}>
								<ArrowDown size={16} />
							</button>
						</div>
					)}
					<Composer live={live} disabledReason={disabledReason} dropRef={dropRef} />
					<div className="statusline">
						<span className="status-stats">
							{stats && (
								<>
									<span>{t("입력 {n}", { n: tokens(stats.tokens?.input) })}</span>
									<span>{t("출력 {n}", { n: tokens(stats.tokens?.output) })}</span>
									<span>{cost(stats.cost)}</span>
								</>
							)}
							{live?.state?.tokensPerSecond ? <span>{Math.round(live.state.tokensPerSecond)} tok/s</span> : null}
							{role === "remote" && <span>{t("원격 접속")}</span>}
						</span>
						<ModelBar live={live} messages={messages} savedModel={transcript?.model ?? savedMeta?.model} savedLevel={transcript?.thinkingLevel} />
					</div>
				</div>
				{host && createPortal(<RightPanel live={live} />, host)}
		</ArtifactContext.Provider>
	);
}
