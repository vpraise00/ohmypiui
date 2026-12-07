// Places omp sessions are read from besides this PC's own agent directory:
// other omp profiles, WSL distros, and folders the user added.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppConfig, OmpInfo, SessionSource } from "../shared/types";
import type { OmpCommand } from "./locate";

export interface Source extends SessionSource {
	/** WSL only. */
	distro?: string;
	uncRoot?: string;
	ompPath?: string;
	/** Environment that points a local omp at this source's agent directory. */
	env?: Record<string, string>;
}

function isDir(p: string): boolean {
	try {
		return fs.statSync(p).isDirectory();
	} catch {
		return false;
	}
}

function wsl(args: string[], timeoutMs: number): Promise<Buffer | null> {
	return new Promise(resolve => {
		execFile("wsl.exe", args, { encoding: "buffer", windowsHide: true, timeout: timeoutMs }, (err, stdout) => resolve(err ? null : stdout));
	});
}

/** `wsl -l` prints UTF-16 unless WSL_UTF8 is set. */
function decode(buf: Buffer): string {
	return buf.includes(0) ? buf.toString("utf16le") : buf.toString("utf8");
}

const SKIP_DISTRO = /^(docker-desktop|rancher-desktop|podman-machine)/i;

async function wslSources(): Promise<Source[]> {
	if (process.platform !== "win32") return [];
	const listing = await wsl(["-l", "-q"], 10_000);
	if (!listing) return [];
	const distros = decode(listing)
		.split(/\r?\n/)
		.map(s => s.replace(/\0/g, "").trim())
		.filter(d => d && !SKIP_DISTRO.test(d));
	const out = await Promise.all(
		distros.map(async (distro): Promise<Source | null> => {
			// A login shell, so ~/.local/bin and ~/.bun/bin are on PATH the way they are in a terminal.
			const probe = await wsl(["-d", distro, "-e", "bash", "-lc", 'printf "%s\\n%s\\n%s\\n" "$HOME" "$(command -v omp)" "${PI_CODING_AGENT_DIR:-}"'], 25_000);
			if (!probe) return null;
			const [home, ompPath, custom] = probe.toString("utf8").split("\n").map(s => s.trim());
			if (!home?.startsWith("/")) return null;
			const linuxDir = custom?.startsWith("/") ? custom : `${home}/.omp/agent`;
			const uncRoot = [`\\\\wsl.localhost\\${distro}`, `\\\\wsl$\\${distro}`].find(r => isDir(`${r}\\`)) ?? `\\\\wsl.localhost\\${distro}`;
			const agentDir = uncRoot + linuxDir.replace(/\//g, "\\");
			if (!isDir(path.join(agentDir, "sessions"))) return null;
			return {
				id: `wsl:${distro}`,
				kind: "wsl",
				label: `WSL · ${distro}`,
				agentDir,
				canRun: !!ompPath,
				note: ompPath ? undefined : "이 배포판에서 omp를 찾지 못해 세션을 읽기만 할 수 있습니다.",
				distro,
				uncRoot,
				ompPath: ompPath || undefined,
			};
		}),
	);
	return out.filter((s): s is Source => !!s);
}

function profileSources(localAgentDir: string): Source[] {
	const root = path.join(os.homedir(), process.env.PI_CONFIG_DIR || ".omp");
	const out: Source[] = [];
	const add = (name: string, agentDir: string, env: Record<string, string>) => {
		if (path.resolve(agentDir).toLowerCase() === path.resolve(localAgentDir).toLowerCase()) return;
		if (!isDir(path.join(agentDir, "sessions"))) return;
		out.push({ id: `profile:${name}`, kind: "profile", label: `프로필 · ${name}`, agentDir, canRun: true, env });
	};
	// When a profile is active, the default agent directory is "another profile" too.
	add("기본", path.join(root, "agent"), { OMP_PROFILE: "", PI_PROFILE: "" });
	try {
		for (const d of fs.readdirSync(path.join(root, "profiles"), { withFileTypes: true }))
			if (d.isDirectory()) add(d.name, path.join(root, "profiles", d.name, "agent"), { OMP_PROFILE: d.name });
	} catch {
		/* no profiles */
	}
	return out;
}

export async function discoverSources(config: AppConfig, info: OmpInfo): Promise<Source[]> {
	const local: Source = { id: "local", kind: "local", label: "이 PC", agentDir: info.agentDir, canRun: true };
	if (info.demo) return [local];
	const out = [local, ...profileSources(info.agentDir)];
	for (const dir of config.extraAgentDirs ?? []) {
		// Accept either the agent directory or its parent (…/.omp).
		const agentDir = isDir(path.join(dir, "sessions")) ? dir : path.join(dir, "agent");
		const ok = isDir(path.join(agentDir, "sessions"));
		out.push({
			id: `dir:${dir}`,
			kind: "dir",
			label: path.basename(path.dirname(agentDir)) === ".omp" ? path.basename(path.dirname(path.dirname(agentDir))) : path.basename(dir),
			agentDir,
			canRun: ok,
			note: ok ? undefined : "sessions 폴더가 없습니다.",
			env: { PI_CODING_AGENT_DIR: agentDir },
		});
	}
	if (config.scanWsl !== false) out.push(...(await wslSources()));
	return out;
}

/** Windows path of a file inside a WSL source → the path omp sees inside the distro. */
export function toOmpPath(src: Source | undefined, p: string): string {
	if (!src?.uncRoot || !p.toLowerCase().startsWith(src.uncRoot.toLowerCase())) return p;
	return p.slice(src.uncRoot.length).replace(/\\/g, "/") || "/";
}

export function fromOmpPath(src: Source | undefined, p: string): string {
	if (!src?.uncRoot || !p.startsWith("/")) return p;
	// Windows drives mounted in the distro are reached directly, not back through the share.
	const drive = /^\/mnt\/([a-z])(\/.*)?$/.exec(p);
	if (drive) return drive[1].toUpperCase() + ":" + (drive[2] ?? "/").replace(/\//g, "\\");
	return src.uncRoot + p.replace(/\//g, "\\");
}

/** How to start omp so that it works on this source's sessions. */
export function sourceCommand(src: Source, base: OmpCommand | null): OmpCommand | null {
	if (src.kind === "wsl") {
		if (!src.distro || !src.ompPath) return null;
		const { distro, ompPath } = src;
		return {
			cmd: "wsl.exe",
			prefix: [],
			shell: false,
			env: { ...process.env },
			demo: false,
			display: `${src.label}: ${ompPath}`,
			// The working directory is a Linux path: hand it to wsl.exe instead of the Windows spawn.
			launch: cwd => ({ prefix: ["-d", distro, ...(cwd ? ["--cd", cwd] : []), "-e", "bash", "-lc", 'exec "$0" "$@"', ompPath], cwd: undefined, env: {} }),
		};
	}
	if (!base) return null;
	return src.env ? { ...base, env: { ...base.env, ...src.env } } : base;
}
