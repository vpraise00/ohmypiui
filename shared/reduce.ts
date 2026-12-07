// Pure reducer turning omp RPC frames into LiveState. Runs on the server (source of
// truth for snapshots) and in the UI (live updates), so both always agree.
import type { ContentBlock, LiveState, Message, Subagent, UiRequest } from "./types";

export function emptyLive(liveId: string, cwd: string, kind: "session" | "util" = "session"): LiveState {
	const now = Date.now();
	return {
		liveId,
		cwd,
		kind,
		phase: "starting",
		messages: [],
		streaming: {},
		tools: {},
		subagents: {},
		uiRequests: [],
		notices: [],
		queue: { steering: [], followUp: [] },
		commands: [],
		busy: false,
		compacting: false,
		startedAt: now,
		lastActivity: now,
	};
}

const DIALOGS = new Set(["select", "confirm", "input", "editor", "ask", "form", "open_url"]);

function blocks(m: Message): ContentBlock[] {
	if (!Array.isArray(m.content)) m.content = [];
	return m.content;
}

function applyAssistantEvent(s: LiveState, messageId: string, ev: any): void {
	let m = s.streaming[messageId];
	if (!m || ev.type === "start") {
		m = { role: "assistant", content: [], ...(ev.message ?? ev.partial ?? {}) };
		if (!Array.isArray(m.content)) m.content = [];
		s.streaming[messageId] = m;
		if (ev.type === "start") return;
	}
	// Full-snapshot mode: every event carries the whole partial message.
	if (ev.partial) {
		s.streaming[messageId] = { ...ev.partial };
		return;
	}
	const c = blocks(m);
	const i: number = ev.contentIndex ?? c.length - 1;
	switch (ev.type) {
		case "text_start":
			c[i] = { type: "text", text: "", ...(ev.block ?? {}) };
			break;
		case "thinking_start":
			c[i] = { type: "thinking", thinking: "", ...(ev.block ?? {}) };
			break;
		case "toolcall_start":
			c[i] = { type: "toolCall", name: "", arguments: {}, _argsText: "", ...(ev.block ?? {}) };
			break;
		case "text_delta":
			c[i] = { ...(c[i] ?? { type: "text" }), text: (c[i]?.text ?? "") + ev.delta };
			break;
		case "thinking_delta":
			c[i] = { ...(c[i] ?? { type: "thinking" }), thinking: (c[i]?.thinking ?? "") + ev.delta };
			break;
		case "toolcall_delta":
			c[i] = { ...(c[i] ?? { type: "toolCall" }), _argsText: (c[i]?._argsText ?? "") + ev.delta };
			break;
		case "text_end":
			if (typeof ev.content === "string") c[i] = { ...(c[i] ?? { type: "text" }), ...(ev.block ?? {}), text: ev.content };
			break;
		case "thinking_end":
			if (typeof ev.content === "string")
				c[i] = { ...(c[i] ?? { type: "thinking" }), ...(ev.block ?? {}), thinking: ev.content };
			break;
		case "toolcall_end":
			if (ev.toolCall) c[i] = ev.toolCall;
			break;
		case "image_end":
			if (ev.content) c[i] = ev.content;
			break;
		case "done":
			if (ev.message) s.streaming[messageId] = ev.message;
			return;
		case "error":
			if (ev.error) s.streaming[messageId] = ev.error;
			return;
	}
	s.streaming[messageId] = { ...m, content: [...c] };
}

function upsertSubagent(s: LiveState, id: string, patch: Partial<Subagent>): void {
	const now = Date.now();
	const prev: Subagent = s.subagents[id] ?? { id, index: 0, agent: "agent", status: "running", startedAt: now, updatedAt: now };
	// Drop undefined fields so a sparse update never erases what an earlier frame reported.
	const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<Subagent>;
	s.subagents = { ...s.subagents, [id]: { ...prev, ...defined, id, updatedAt: now } };
}

/** Mutates the top level of `s` (callers clone first when they need immutability). */
export function applyFrame(s: LiveState, f: any): LiveState {
	s.lastActivity = Date.now();
	switch (f.type) {
		// ── synthetic frames produced by the bridge ─────────────────────────
		case "_phase":
			s.phase = f.phase;
			if (f.error) s.error = f.error;
			if (f.phase === "exited") {
				s.exitCode = f.code;
				s.busy = false;
				s.streaming = {};
				s.uiRequests = [];
			}
			break;
		case "_state": {
			const st = f.state ?? {};
			s.state = st;
			s.sessionFile = st.sessionFile ?? s.sessionFile;
			s.sessionId = st.sessionId ?? s.sessionId;
			if (st.sessionName) s.title = st.sessionName;
			if (st.queuedMessages) s.queue = { steering: st.queuedMessages.steering ?? [], followUp: st.queuedMessages.followUp ?? [] };
			if (typeof st.isStreaming === "boolean" && !st.isStreaming && !Object.keys(s.streaming).length) s.busy = false;
			s.compacting = !!st.isCompacting;
			break;
		}
		case "_stats":
			s.stats = f.stats;
			break;
		case "_messages":
			s.messages = f.messages ?? [];
			s.streaming = {};
			s.tools = {};
			break;
		case "_commands":
		case "available_commands_update":
			s.commands = f.commands ?? [];
			break;
		case "_subagents":
			for (const sub of f.subagents ?? [])
				upsertSubagent(s, sub.id, { ...sub, status: sub.progress?.status ?? sub.status ?? "running" });
			break;
		case "_local_user":
			// Optimistic echo of a prompt before omp confirms it with message_end.
			s.busy = true;
			break;

		// ── omp session events ──────────────────────────────────────────────
		case "agent_start":
			s.busy = true;
			break;
		case "agent_end":
			if (f.isTerminal !== false) {
				s.busy = false;
				s.streaming = {};
			}
			break;
		case "prompt_result":
			// A queued prompt that was taken back or aborted reports here while another run may still be
			// going (omp 19.4.8): only a result that ends the work clears busy; the state refresh that
			// follows every prompt_result settles the rest.
			if (f.status !== "aborted" || f.sessionSettled === true) s.busy = false;
			if (f.status === "error" && f.error?.message)
				s.notices = [...s.notices, { level: "error" as const, message: f.error.message, at: Date.now() }].slice(-20);
			break;
		case "message_start":
			if (f.message?.role === "assistant" && f.messageId) {
				const m = { ...f.message };
				if (!Array.isArray(m.content)) m.content = [];
				s.streaming = { ...s.streaming, [f.messageId]: m };
			}
			break;
		case "message_update":
			if (f.messageId && f.assistantMessageEvent) {
				s.streaming = { ...s.streaming };
				applyAssistantEvent(s, f.messageId, f.assistantMessageEvent);
			}
			break;
		case "message_end": {
			if (f.messageId && s.streaming[f.messageId]) {
				const { [f.messageId]: _gone, ...rest } = s.streaming;
				s.streaming = rest;
			}
			if (f.message) s.messages = [...s.messages, f.message];
			break;
		}
		case "tool_execution_start":
			s.tools = {
				...s.tools,
				[f.toolCallId]: {
					toolCallId: f.toolCallId,
					toolName: f.toolName,
					args: f.args,
					intent: f.intent,
					status: "running",
					startedAt: Date.now(),
				},
			};
			break;
		case "tool_execution_update": {
			const t = s.tools[f.toolCallId];
			if (t) s.tools = { ...s.tools, [f.toolCallId]: { ...t, partial: f.partialResult ?? t.partial } };
			// Task tool progress doubles as a subagent feed when no subscription is active.
			for (const p of f.partialResult?.details?.progress ?? []) {
				if (p?.id) upsertSubagent(s, p.id, { index: p.index, agent: p.agent, status: p.status, task: p.task, description: p.description, progress: p, parentToolCallId: f.toolCallId });
			}
			break;
		}
		case "tool_execution_end": {
			const t = s.tools[f.toolCallId];
			s.tools = {
				...s.tools,
				[f.toolCallId]: {
					...(t ?? { toolCallId: f.toolCallId, toolName: f.toolName, startedAt: Date.now() }),
					status: f.isError ? "error" : "done",
					result: f.result,
					endedAt: Date.now(),
				},
			};
			break;
		}
		case "auto_compaction_start":
		case "manual_compaction_start":
			s.compacting = true;
			break;
		case "auto_compaction_end":
		case "manual_compaction_end":
			s.compacting = false;
			break;
		case "auto_retry_start":
			s.retry = { attempt: f.attempt, maxAttempts: f.maxAttempts, errorMessage: f.errorMessage, until: typeof f.delayMs === "number" ? Date.now() + f.delayMs : undefined };
			break;
		case "auto_retry_end":
			s.retry = null;
			break;
		case "queue_update":
			s.queue = { steering: f.steering ?? [], followUp: f.followUp ?? [] };
			break;
		case "session_info_update":
			if (f.title) s.title = f.title;
			if (f.sessionId) s.sessionId = f.sessionId;
			break;
		case "config_update":
			s.state = { ...(s.state ?? {}), ...(f.model ? { model: f.model } : {}), ...(f.thinkingLevel ? { thinkingLevel: f.thinkingLevel } : {}) };
			break;
		case "thinking_level_changed":
			s.state = { ...(s.state ?? {}), thinkingLevel: f.thinkingLevel ?? s.state?.thinkingLevel };
			break;
		case "notice":
		case "command_output":
			s.notices = [
				...s.notices,
				{ level: (f.level ?? "info") as "info" | "warning" | "error", message: f.message ?? f.text ?? "", at: Date.now() },
			].slice(-20);
			break;
		case "extension_error":
			s.notices = [...s.notices, { level: "error" as const, message: `${f.extensionPath}: ${f.error}`, at: Date.now() }].slice(-20);
			break;

		// ── subagents ───────────────────────────────────────────────────────
		case "subagent_lifecycle": {
			const p = f.payload ?? {};
			const status = p.status === "started" ? "running" : p.status;
			upsertSubagent(s, p.id, {
				index: p.index,
				agent: p.agent,
				agentSource: p.agentSource,
				status,
				description: p.description,
				sessionFile: p.sessionFile,
				parentToolCallId: p.parentToolCallId,
				detached: p.detached,
			});
			break;
		}
		case "subagent_progress": {
			const p = f.payload ?? {};
			const pr = p.progress ?? {};
			if (pr.id)
				upsertSubagent(s, pr.id, {
					index: p.index ?? pr.index,
					agent: p.agent ?? pr.agent,
					agentSource: p.agentSource,
					status: pr.status ?? "running",
					task: p.task ?? pr.task,
					description: pr.description,
					sessionFile: p.sessionFile,
					parentToolCallId: p.parentToolCallId,
					detached: p.detached,
					progress: pr,
				});
			break;
		}

		// ── host-answered UI ────────────────────────────────────────────────
		case "extension_ui_request": {
			if (f.method === "cancel") {
				s.uiRequests = s.uiRequests.filter(r => r.id !== f.targetId);
			} else if (f.method === "notify") {
				const level = f.notifyType === "error" ? "error" : f.notifyType === "warning" ? "warning" : "info";
				s.notices = [...s.notices, { level: level as "info" | "warning" | "error", message: f.message ?? "", at: Date.now() }].slice(-20);
			} else if (DIALOGS.has(f.method)) {
				s.uiRequests = [...s.uiRequests.filter(r => r.id !== f.id), f as UiRequest];
			}
			break;
		}
		case "_ui_answered":
			s.uiRequests = s.uiRequests.filter(r => r.id !== f.id);
			break;
	}
	return s;
}

/** Tool result messages keyed by toolCallId, for pairing with assistant tool calls. */
export function indexToolResults(messages: Message[]): Record<string, Message> {
	const out: Record<string, Message> = {};
	for (const m of messages) if (m.role === "toolResult" && m.toolCallId) out[m.toolCallId] = m;
	return out;
}

export function messageText(m: Message): string {
	if (typeof m.content === "string") return m.content;
	if (!Array.isArray(m.content)) return "";
	return m.content
		.filter(b => b.type === "text")
		.map(b => b.text ?? "")
		.join("\n");
}
