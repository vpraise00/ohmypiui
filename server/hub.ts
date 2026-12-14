// Owns every running omp RPC process and its reduced LiveState.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import os from "node:os";
import { applyFrame, emptyLive, messageText } from "../shared/reduce";
import type { LiveState } from "../shared/types";
import type { OmpCommand } from "./locate";
import { RpcProcess } from "./rpc";

interface Live {
	state: LiveState;
	rpc: RpcProcess;
	refreshTimer?: NodeJS.Timeout;
	/** Translates session file paths for omp running somewhere else (WSL). */
	paths?: PathMap;
	/** The saved session this omp was started on; omp may move its own writes to a sibling file. */
	origin?: string;
	/** omp accepted this app's tools. */
	hostTools?: boolean;
}

export interface PathMap {
	toOmp: (p: string) => string;
	fromOmp: (p: string) => string;
}

/** Frames that change what get_state reports. */
const STATE_DIRTY = new Set([
	"agent_end",
	"prompt_result",
	"model_changed",
	"thinking_level_changed",
	"session_settled",
	"auto_compaction_end",
	"manual_compaction_end",
	"todo_auto_clear",
	"goal_updated",
]);

export class SessionHub extends EventEmitter {
	private lives = new Map<string, Live>();

	list(): LiveState[] {
		return [...this.lives.values()].map(l => l.state);
	}

	get(liveId: string): LiveState | undefined {
		return this.lives.get(liveId)?.state;
	}

	findBySessionFile(file: string): LiveState | undefined {
		return this.list().find(s => s.kind === "session" && s.phase !== "exited" && (s.sessionFile === file || this.lives.get(s.liveId)?.origin === file));
	}

	private push(live: Live, frame: any): void {
		if (frame.type === "_state" && live.paths && typeof frame.state?.sessionFile === "string") frame = { ...frame, state: { ...frame.state, sessionFile: live.paths.fromOmp(frame.state.sessionFile) } };
		applyFrame(live.state, frame);
		this.emit("frame", live.state.liveId, frame);
	}

	/** Spawns omp, performs the handshake, optionally resumes a saved session. */
	start(omp: OmpCommand, opts: { cwd: string; sessionPath?: string; approvalMode?: string; /** text appended to omp's system prompt */ guide?: string; /** tools this app runs for omp */ hostTools?: { definitions: readonly unknown[]; run: (name: string, args: any) => { text: string; isError?: boolean } }; kind?: "session" | "util"; env?: string; envLabel?: string; paths?: PathMap }): LiveState {
		const kind = opts.kind ?? "session";
		const liveId = kind === "util" ? "util" : randomUUID();
		const args =
			kind === "util"
				? ["--mode", "rpc", "--no-session", "--no-tools", "--no-extensions", "--no-skills", "--no-context-files"]
				: // A command started through a shell (.cmd) cannot carry free text as one argument.
					["--mode", "rpc-ui", ...(opts.approvalMode ? ["--approval-mode", opts.approvalMode] : []), ...(opts.guide && !omp.shell ? ["--append-system-prompt", opts.guide] : [])];
		const rpc = new RpcProcess(omp, args, kind === "util" ? os.tmpdir() : opts.cwd);
		const live: Live = { state: emptyLive(liveId, opts.cwd, kind), rpc, paths: opts.paths, origin: opts.sessionPath };
		if (opts.sessionPath) live.state.sessionFile = opts.sessionPath;
		if (opts.env) Object.assign(live.state, { env: opts.env, envLabel: opts.envLabel });
		this.lives.set(liveId, live);
		this.emit("added", live.state);

		rpc.on("frame", f => {
			if (f.type === "host_tool_call" && opts.hostTools) {
				let r: { text: string; isError?: boolean };
				try {
					r = opts.hostTools.run(String(f.toolName), f.arguments);
				} catch (err: any) {
					r = { text: String(err?.message ?? err), isError: true };
				}
				rpc.write({ type: "host_tool_result", id: f.id, result: { content: [{ type: "text", text: r.text }] }, ...(r.isError ? { isError: true } : {}) });
				return;
			}
			this.push(live, f);
			if (STATE_DIRTY.has(f.type)) this.scheduleRefresh(live);
			if (f.type === "message_end" || f.type === "session_info_update") this.emit("sessions.changed");
		});
		rpc.on("exit", (code, error) => {
			clearTimeout(live.refreshTimer);
			this.push(live, { type: "_phase", phase: "exited", code, error });
			this.emit("sessions.changed");
		});

		void this.handshake(live, opts.sessionPath, opts.hostTools?.definitions).catch(err => {
			if (!rpc.exited) this.push(live, { type: "_phase", phase: "exited", code: null, error: String(err?.message ?? err) });
			rpc.kill();
		});
		return live.state;
	}

	private async handshake(live: Live, sessionPath?: string, hostTools?: readonly unknown[]): Promise<void> {
		const { rpc } = live;
		const ready = await rpc.start();
		const quiet = (p: Promise<any>) => p.catch(() => undefined);
		if (ready?.supportedProtocolVersions?.includes?.(2)) await quiet(rpc.call({ type: "negotiate_protocol", protocolVersion: 2 }));
		if (live.state.kind === "session") {
			await quiet(rpc.call({ type: "set_event_filter", events: null, messageUpdates: "delta" }));
			await quiet(rpc.call({ type: "set_subagent_subscription", level: "progress" }));
			await quiet(rpc.call({ type: "set_ask_dialog", enabled: true }));
			// An omp too old for host tools simply keeps working without them.
			if (hostTools?.length) live.hostTools = !!(await quiet(rpc.call({ type: "set_host_tools", tools: hostTools })));
			if (sessionPath) await rpc.call({ type: "switch_session", sessionPath: live.paths ? live.paths.toOmp(sessionPath) : sessionPath });
			await this.reload(live);
		}
		this.push(live, { type: "_phase", phase: "ready" });
	}

	/** Re-reads everything that a session switch invalidates. */
	private async reload(live: Live): Promise<void> {
		const { rpc } = live;
		const [state, msgs, cmds, subs] = await Promise.all([
			rpc.call({ type: "get_state" }).catch(() => undefined),
			rpc.call({ type: "get_messages" }).catch(() => undefined),
			rpc.call({ type: "get_available_commands" }).catch(() => undefined),
			rpc.call({ type: "get_subagents" }).catch(() => undefined),
		]);
		if (state) this.push(live, { type: "_state", state });
		if (msgs) this.push(live, { type: "_messages", messages: msgs.messages ?? [] });
		if (cmds) this.push(live, { type: "_commands", commands: cmds.commands ?? [] });
		if (subs?.subagents?.length) this.push(live, { type: "_subagents", subagents: subs.subagents });
	}

	private scheduleRefresh(live: Live): void {
		clearTimeout(live.refreshTimer);
		live.refreshTimer = setTimeout(() => void this.refresh(live), 150);
	}

	private async refresh(live: Live): Promise<void> {
		if (live.rpc.exited || live.state.kind !== "session") return;
		const [state, stats] = await Promise.all([
			live.rpc.call({ type: "get_state" }).catch(() => undefined),
			live.rpc.call({ type: "get_session_stats" }).catch(() => undefined),
		]);
		if (state) this.push(live, { type: "_state", state });
		if (stats) this.push(live, { type: "_stats", stats });
	}

	/** Forwards an arbitrary RPC command and keeps cached state in step with it. */
	async rpc(liveId: string, cmd: { type: string; [k: string]: any }): Promise<any> {
		const live = this.lives.get(liveId);
		if (!live) throw new Error("세션을 찾을 수 없습니다.");
		if (cmd.type === "prompt" || cmd.type === "abort_and_prompt") this.push(live, { type: "_local_user" });
		const data = await live.rpc.call(cmd);
		switch (cmd.type) {
			case "new_session":
			case "switch_session":
			case "open_session":
			case "fork":
			case "branch":
			case "navigate_tree":
			case "clear_context":
			case "compact":
				// The omp may be on another session now; the one it started on is free to open again.
				if (cmd.type !== "compact" && cmd.type !== "clear_context") live.origin = undefined;
				await this.reload(live);
				this.emit("sessions.changed");
				break;
			case "set_model":
			case "cycle_model":
			case "set_thinking_level":
			case "cycle_thinking_level":
			case "set_session_name":
			case "set_fast_mode":
			case "set_slow_mode":
			case "set_auto_compaction":
			case "set_todos":
				this.scheduleRefresh(live);
				break;
			case "get_session_stats":
				this.push(live, { type: "_stats", stats: data });
				break;
			case "get_state":
				this.push(live, { type: "_state", state: data });
				break;
			case "prompt":
				if (data?.agentInvoked === false) {
					this.push(live, { type: "prompt_result", status: "completed", agentInvoked: false });
					this.scheduleRefresh(live);
				}
				break;
		}
		return data;
	}

	/**
	 * Takes the conversation back to just before one of the user's messages, so it can be rewritten.
	 * The message is named by its place among the user's messages counted from the end, and by its
	 * text: the count alone could point at another message once the session has been compacted.
	 */
	async rewind(liveId: string, fromEnd: number, text: string): Promise<{ text: string }> {
		const live = this.lives.get(liveId);
		if (!live) throw new Error("세션을 찾을 수 없습니다.");
		const found = await live.rpc.call({ type: "get_entries" });
		const byId = new Map<string, any>((found?.entries ?? []).map((e: any) => [e.id, e]));
		const users: any[] = [];
		for (let e = byId.get(found?.leafId); e; e = e.parentId ? byId.get(e.parentId) : undefined) {
			if (e.type === "message" && e.message?.role === "user") users.unshift(e);
		}
		const target = Number.isInteger(fromEnd) && fromEnd > 0 ? users[users.length - fromEnd] : undefined;
		if (!target || messageText(target.message).trim() !== String(text ?? "").trim()) throw new Error("이 메시지로는 되돌릴 수 없습니다.");
		const data = await this.rpc(liveId, { type: "navigate_tree", entryId: target.id });
		if (data?.cancelled) throw new Error("되돌리기가 취소되었습니다.");
		return { text: typeof data?.editorText === "string" ? data.editorText : text };
	}

	uiResponse(liveId: string, response: { id: string; [k: string]: any }): void {
		const live = this.lives.get(liveId);
		if (!live) return;
		live.rpc.write({ type: "extension_ui_response", ...response });
		this.push(live, { type: "_ui_answered", id: response.id });
	}

	stop(liveId: string): void {
		const live = this.lives.get(liveId);
		if (!live) return;
		live.rpc.stop();
	}

	/** Drops an exited session from the list. */
	remove(liveId: string): void {
		const live = this.lives.get(liveId);
		if (!live) return;
		if (!live.rpc.exited) live.rpc.kill();
		clearTimeout(live.refreshTimer);
		this.lives.delete(liveId);
		this.emit("removed", liveId);
	}

	/** The hidden helper process used by Settings (models, login, logout). */
	util(omp: OmpCommand): string {
		const cur = this.lives.get("util");
		if (cur && !cur.rpc.exited) return "util";
		if (cur) this.lives.delete("util");
		this.start(omp, { cwd: os.tmpdir(), kind: "util" });
		return "util";
	}

	async whenReady(liveId: string, timeoutMs = 45_000): Promise<void> {
		const t0 = Date.now();
		for (;;) {
			const s = this.get(liveId);
			if (!s) throw new Error("세션을 찾을 수 없습니다.");
			if (s.phase === "ready") return;
			if (s.phase === "exited") throw new Error(s.error || "omp를 시작하지 못했습니다.");
			if (Date.now() - t0 > timeoutMs) throw new Error("omp 시작 시간 초과");
			await new Promise(r => setTimeout(r, 60));
		}
	}

	/**
	 * Ends every omp. Closing stdin first lets each one exit by itself: killing only the launcher
	 * (wsl.exe) can leave the omp inside WSL alive, still holding its session file.
	 */
	async shutdown(graceMs = 2500): Promise<void> {
		const open = [...this.lives.values()].filter(l => !l.rpc.exited);
		for (const l of open) l.rpc.stop();
		const until = Date.now() + graceMs;
		while (open.some(l => !l.rpc.exited) && Date.now() < until) await new Promise(r => setTimeout(r, 50));
		for (const l of open) l.rpc.kill();
	}
}
