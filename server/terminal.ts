// Shell terminals for the desktop window: one pseudo-terminal per tab.
// Only the window on this PC may open or drive them; paired devices never see these ops.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { TerminalInfo, TerminalShell } from "../shared/types";
import type { Source } from "./sources";

interface Term extends TerminalInfo {
	pty: any;
	buffer: string;
	pending: string;
	timer: ReturnType<typeof setTimeout> | null;
}

/** Output kept per terminal, so a reloaded window gets its screen back. */
const KEEP = 400_000;
const MAX_TERMINALS = 12;

const isDir = (p: string): boolean => {
	try {
		return fs.statSync(p).isDirectory();
	} catch {
		return false;
	}
};
const onPath = (name: string): string | null => {
	for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
		const full = path.join(dir, name);
		if (dir && fs.existsSync(full)) return full;
	}
	return null;
};

export class Terminals extends EventEmitter {
	private lib: any | null | undefined;
	private terms = new Map<string, Term>();
	private seq = 0;

	/** node-pty is a native module: a build without it simply has no terminal. */
	private load(): any | null {
		if (this.lib === undefined) {
			try {
				this.lib = createRequire(import.meta.url)("node-pty");
			} catch {
				this.lib = null;
			}
		}
		return this.lib;
	}
	get available(): boolean {
		return !!this.load();
	}

	shells(sources: Source[]): TerminalShell[] {
		const out: TerminalShell[] = [];
		if (process.platform === "win32") {
			out.push({ id: "powershell", label: onPath("pwsh.exe") ? "PowerShell 7" : "PowerShell" });
			out.push({ id: "cmd", label: "cmd" });
			if (this.gitBash()) out.push({ id: "gitbash", label: "Git Bash" });
			for (const s of sources) if (s.kind === "wsl" && s.distro) out.push({ id: s.id, label: s.label });
		} else out.push({ id: "shell", label: path.basename(process.env.SHELL || "/bin/bash") });
		return out;
	}

	private gitBash(): string | null {
		for (const root of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")]) {
			const full = root && path.join(root, "Git", "bin", "bash.exe");
			if (full && fs.existsSync(full)) return full;
		}
		return null;
	}

	/**
	 * `cwd` is a path on this PC, or a path inside the distro when `inDistro` names the WSL
	 * source it belongs to.
	 */
	open(o: { shell?: string; cwd?: string; inDistro?: Source; sources: Source[]; cols?: number; rows?: number }): TerminalInfo {
		const lib = this.load();
		if (!lib) throw new Error("이 빌드에는 터미널 구성 요소가 없습니다.");
		if (this.terms.size >= MAX_TERMINALS) throw new Error(`터미널은 ${MAX_TERMINALS}개까지 열 수 있습니다.`);
		const list = this.shells(o.sources);
		const shell = list.find(s => s.id === o.shell) ?? list.find(s => s.id === o.inDistro?.id) ?? list[0];
		const wsl = o.sources.find(s => s.id === shell.id && s.kind === "wsl");

		let file: string;
		let args: string[] = [];
		let cwd = os.homedir();
		if (wsl) {
			file = "wsl.exe";
			// A folder of that distro is entered as is; a Windows folder is reached through /mnt.
			const inside = o.inDistro?.id === wsl.id ? o.cwd : o.cwd && !o.inDistro && isDir(o.cwd) ? o.cwd : undefined;
			args = ["-d", wsl.distro as string, ...(inside ? ["--cd", inside] : ["--cd", "~"])];
		} else {
			const local = o.inDistro ? o.inDistro.uncRoot && o.cwd ? path.join(o.inDistro.uncRoot, o.cwd.replace(/\//g, "\\")) : undefined : o.cwd;
			if (local && isDir(local)) cwd = local;
			if (shell.id === "powershell") {
				file = onPath("pwsh.exe") ?? "powershell.exe";
				args = ["-NoLogo"];
			} else if (shell.id === "cmd") {
				file = process.env.ComSpec || "cmd.exe";
				// cmd cannot start in a network share.
				if (cwd.startsWith("\\\\")) cwd = os.homedir();
			} else if (shell.id === "gitbash") {
				file = this.gitBash() as string;
				args = ["--login", "-i"];
			} else {
				file = process.env.SHELL || "/bin/bash";
				args = ["-l"];
			}
		}

		const env: Record<string, string> = {};
		for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") env[k] = v;
		env.TERM = "xterm-256color";
		env.COLORTERM = "truecolor";
		// The bridge's own secrets are not for shells.
		for (const k of Object.keys(env)) if (k.startsWith("OMPUI_")) delete env[k];

		const pty = lib.spawn(file, args, { name: "xterm-256color", cols: Math.max(20, o.cols ?? 100), rows: Math.max(5, o.rows ?? 28), cwd, env });
		const id = `t${++this.seq}`;
		const term: Term = { id, shell: shell.id, title: shell.label, cwd: wsl ? (o.inDistro?.id === wsl.id && o.cwd ? o.cwd : "~") : cwd, pty, buffer: "", pending: "", timer: null };
		this.terms.set(id, term);

		// Output is appended to the kept buffer at the moment it is sent, so a client that
		// attaches gets every byte exactly once: the buffer first, then the pushes that follow.
		const flush = () => {
			term.timer = null;
			if (!term.pending) return;
			const data = term.pending;
			term.pending = "";
			term.buffer = (term.buffer + data).slice(-KEEP);
			this.emit("data", id, data);
		};
		pty.onData((d: string) => {
			term.pending += d;
			if (!term.timer) term.timer = setTimeout(flush, 8);
		});
		pty.onExit((e: { exitCode: number }) => {
			if (term.timer) clearTimeout(term.timer);
			flush();
			term.exited = e.exitCode;
			this.emit("exit", id, e.exitCode);
		});
		return this.info(term);
	}

	private info(t: Term): TerminalInfo {
		return { id: t.id, shell: t.shell, title: t.title, cwd: t.cwd, exited: t.exited };
	}
	list(): TerminalInfo[] {
		return [...this.terms.values()].map(t => this.info(t));
	}
	attach(id: string): { buffer: string; exited?: number } {
		const t = this.need(id);
		return { buffer: t.buffer, exited: t.exited };
	}
	private need(id: string): Term {
		const t = this.terms.get(id);
		if (!t) throw new Error("터미널을 찾을 수 없습니다.");
		return t;
	}
	write(id: string, data: string): void {
		const t = this.need(id);
		if (t.exited == null) t.pty.write(data);
	}
	resize(id: string, cols: number, rows: number): void {
		const t = this.need(id);
		if (t.exited != null || !(cols >= 2 && rows >= 1)) return;
		try {
			t.pty.resize(Math.min(500, Math.floor(cols)), Math.min(300, Math.floor(rows)));
		} catch {
			/* the shell ended between the check and the call */
		}
	}
	close(id: string): void {
		const t = this.terms.get(id);
		if (!t) return;
		this.terms.delete(id);
		if (t.timer) clearTimeout(t.timer);
		if (t.exited == null) {
			try {
				t.pty.kill();
			} catch {
				/* already gone */
			}
		}
	}
	shutdown(): void {
		for (const id of [...this.terms.keys()]) this.close(id);
	}
}
