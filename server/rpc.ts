// One omp child process in RPC mode. JSONL both ways; see oh-my-pi docs/rpc.md.
import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { type OmpCommand, spawnSpec } from "./locate";

interface Pending {
	resolve: (data: any) => void;
	reject: (err: Error) => void;
	timer: NodeJS.Timeout;
}

const LONG = new Set(["login", "navigate_tree", "compact", "handoff", "bash", "export_html", "get_available_models", "switch_session", "open_session"]);

export class RpcProcess extends EventEmitter {
	private child: ChildProcess | null = null;
	private buffer = "";
	private seq = 0;
	private pending = new Map<string, Pending>();
	private chunks: { id: string; count: number; parts: Buffer[] } | null = null;
	private stderrTail = "";
	ready = false;
	exited = false;

	constructor(
		private omp: OmpCommand,
		private args: string[],
		private cwd: string,
	) {
		super();
	}

	/** Resolves once omp prints its ready frame. */
	start(timeoutMs = 45_000): Promise<any> {
		return new Promise((resolve, reject) => {
			let child: ChildProcess;
			try {
				const s = spawnSpec(this.omp, this.args, this.cwd);
				child = spawn(s.cmd, s.args, {
					cwd: s.cwd,
					env: s.env,
					shell: s.shell,
					windowsHide: true,
					stdio: ["pipe", "pipe", "pipe"],
				});
			} catch (err) {
				reject(err as Error);
				return;
			}
			this.child = child;
			const timer = setTimeout(() => {
				reject(new Error(`omp가 ${timeoutMs / 1000}초 안에 준비되지 않았습니다. ${this.stderrTail.trim()}`));
				this.kill();
			}, timeoutMs);

			this.once("ready", frame => {
				clearTimeout(timer);
				resolve(frame);
			});
			child.on("error", err => {
				clearTimeout(timer);
				this.finish(null, err.message);
				reject(err);
			});
			child.on("exit", code => {
				clearTimeout(timer);
				if (!this.ready) reject(new Error(this.stderrTail.trim() || `omp가 코드 ${code}로 종료되었습니다.`));
				this.finish(code);
			});
			child.stdout!.on("data", (d: Buffer) => this.onData(d));
			child.stderr!.on("data", (d: Buffer) => {
				this.stderrTail = (this.stderrTail + d.toString("utf8")).slice(-4000);
			});
			child.stdin!.on("error", () => {});
		});
	}

	private finish(code: number | null, error?: string): void {
		if (this.exited) return;
		this.exited = true;
		for (const p of this.pending.values()) {
			clearTimeout(p.timer);
			p.reject(new Error("omp 프로세스가 종료되었습니다."));
		}
		this.pending.clear();
		this.emit("exit", code, error ?? (code ? briefStderr(this.stderrTail) : undefined));
	}

	private onData(d: Buffer): void {
		this.buffer += d.toString("utf8");
		let nl: number;
		while ((nl = this.buffer.indexOf("\n")) >= 0) {
			const line = this.buffer.slice(0, nl).trim();
			this.buffer = this.buffer.slice(nl + 1);
			if (!line) continue;
			let frame: any;
			try {
				frame = JSON.parse(line);
			} catch {
				continue; // non-JSON noise on stdout
			}
			this.onFrame(frame);
		}
	}

	private onFrame(frame: any): void {
		if (frame.type === "rpc_chunk") {
			// Protocol v2: oversized frames arrive as base64 pieces of one UTF-8 JSON document.
			if (!this.chunks || this.chunks.id !== frame.chunkId) this.chunks = { id: frame.chunkId, count: frame.count, parts: [] };
			this.chunks.parts[frame.index] = Buffer.from(frame.data, "base64");
			if (this.chunks.parts.filter(Boolean).length === this.chunks.count) {
				const whole = Buffer.concat(this.chunks.parts).toString("utf8");
				this.chunks = null;
				try {
					this.onFrame(JSON.parse(whole));
				} catch {
					/* dropped: corrupt reassembly */
				}
			}
			return;
		}
		if (frame.type === "ready") {
			this.ready = true;
			this.emit("ready", frame);
			return;
		}
		if (frame.type === "response") {
			const p = frame.id ? this.pending.get(frame.id) : undefined;
			if (p) {
				this.pending.delete(frame.id);
				clearTimeout(p.timer);
				if (frame.success) p.resolve(frame.data);
				else p.reject(Object.assign(new Error(frame.error ?? "omp 오류"), { code: frame.code }));
			}
			return;
		}
		this.emit("frame", frame);
	}

	/** Sends a command and resolves with its response `data`. */
	call(cmd: { type: string; [k: string]: any }, timeoutMs?: number): Promise<any> {
		if (this.exited || !this.child) return Promise.reject(new Error("omp 프로세스가 실행 중이 아닙니다."));
		const id = `c${++this.seq}`;
		const ms = timeoutMs ?? (LONG.has(cmd.type) ? 600_000 : 30_000);
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`${cmd.type} 응답 시간 초과`));
			}, ms);
			this.pending.set(id, { resolve, reject, timer });
			this.write({ ...cmd, id });
		});
	}

	/** Sends a frame that has no response envelope (extension_ui_response etc.). */
	write(frame: any): void {
		if (this.exited || !this.child?.stdin?.writable) return;
		this.child.stdin.write(`${JSON.stringify(frame)}\n`);
	}

	/** Closing stdin lets omp drain and exit cleanly; kill is the fallback. */
	stop(): void {
		if (this.exited || !this.child) return;
		try {
			this.child.stdin?.end();
		} catch {
			/* already closed */
		}
		setTimeout(() => this.kill(), 4000).unref();
	}

	kill(): void {
		if (this.exited || !this.child) return;
		try {
			this.child.kill();
		} catch {
			/* gone */
		}
	}
}

/**
 * What went wrong, from a crashed omp's stderr. A Bun crash prints source lines and a stack; the
 * sentence that matters is the "SomeError: …" line, not the last frames.
 */
export function briefStderr(tail: string): string {
	const lines = tail.trim().split(/\r?\n/);
	const named = lines.filter(l => /^\s*(?:[\w.]*Error|error): \S/.test(l)).pop();
	return named ? named.trim().slice(0, 500) : lines.slice(-3).join("\n");
}
