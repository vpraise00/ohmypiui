// Finds the omp executable and describes how to spawn it.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AppConfig, OmpInfo } from "../shared/types";

export interface OmpCommand {
	cmd: string;
	prefix: string[];
	shell: boolean;
	env: NodeJS.ProcessEnv;
	demo: boolean;
	display: string;
	origin?: "installed" | "bundled" | "demo";
	/** Per-start adjustments for commands that cannot simply be spawned in the project folder. */
	launch?: (cwd: string | undefined) => { prefix: string[]; cwd: string | undefined; env: NodeJS.ProcessEnv };
}

/** Resolves an OmpCommand into what spawn/execFile need for one start. */
export function spawnSpec(omp: OmpCommand, args: string[], cwd: string | undefined): { cmd: string; args: string[]; cwd: string | undefined; env: NodeJS.ProcessEnv; shell: boolean } {
	const l = omp.launch?.(cwd);
	return { cmd: omp.cmd, args: [...(l ? l.prefix : omp.prefix), ...args], cwd: l ? l.cwd : cwd, env: l ? { ...omp.env, ...l.env } : omp.env, shell: omp.shell };
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const MOCK_SCRIPT = path.resolve(here, "..", "mock", "mock-omp.mjs");
export const MOCK_HOME = process.env.OMPUI_MOCK_HOME || path.join(os.homedir(), ".ompui", "demo");
/** omp as a git submodule, prepared by `npm run omp:setup` (scripts/setup-omp.mjs). */
/** Normally next to the app; a packaged build points back at the checkout it was built from. */
function vendorDir(): string {
	if (process.env.OMPUI_VENDOR_DIR) return process.env.OMPUI_VENDOR_DIR;
	const local = path.resolve(here, "..", "vendor");
	if (fs.existsSync(local)) return local;
	try {
		return fs.readFileSync(path.resolve(here, "..", "vendor-path.txt"), "utf8").trim() || local;
	} catch {
		return local;
	}
}
export const BUNDLED_DIR = path.join(vendorDir(), "oh-my-pi");
const BUNDLED_STATE = path.join(vendorDir(), ".runtime", "bundled.json");

/** A ready-made omp binary shipped inside the installed app (scripts/build-setup.mjs puts it there). */
const PACKED_DIR = path.resolve(here, "..", "omp");
const PACKED_OMP = path.join(PACKED_DIR, process.platform === "win32" ? "omp.exe" : "omp");
/** True in a source checkout, where `npm run omp:setup` can prepare the submodule. */
const CAN_SETUP = isFile(path.resolve(here, "..", "scripts", "setup-omp.mjs"));

export function bundledInfo(): { present: boolean; ready: boolean; version?: string; path: string; bun?: string; packed?: boolean; canSetup?: boolean } {
	if (isFile(PACKED_OMP)) {
		let version: string | undefined;
		try {
			version = fs.readFileSync(path.join(PACKED_DIR, "version.txt"), "utf8").trim() || undefined;
		} catch {
			/* unknown version */
		}
		return { present: true, ready: true, version, path: PACKED_OMP, packed: true };
	}
	const cli = path.join(BUNDLED_DIR, "packages", "coding-agent", "src", "cli.ts");
	const present = isFile(cli);
	let version: string | undefined;
	let bun: string | undefined;
	try {
		version = JSON.parse(fs.readFileSync(path.join(BUNDLED_DIR, "packages", "coding-agent", "package.json"), "utf8")).version;
		const st = JSON.parse(fs.readFileSync(BUNDLED_STATE, "utf8"));
		// Prepared for another release than the one checked out: needs setup again.
		if (st.version === version && isFile(st.bun) && isFile(st.addon)) bun = st.bun;
	} catch {
		/* not prepared */
	}
	return { present, ready: present && !!bun, version, path: BUNDLED_DIR, bun, canSetup: CAN_SETUP };
}

function bundledCommand(): OmpCommand | null {
	const b = bundledInfo();
	if (b.packed) return { cmd: b.path, prefix: [], shell: false, env: { ...process.env }, demo: false, origin: "bundled", display: b.path };
	if (!b.ready || !b.bun) return null;
	const agent = path.join(BUNDLED_DIR, "packages", "coding-agent");
	// Same launch as omp's own dev wrapper (scripts/omp): Bun starts in an empty folder so a
	// project's bunfig.toml cannot inject preloads, and the preload shim restores the real cwd.
	const launchDir = path.join(path.dirname(BUNDLED_STATE), "launch");
	fs.mkdirSync(launchDir, { recursive: true });
	const prefix = ["--preload", path.join(agent, "scripts", "omp.ts"), path.join(agent, "src", "cli.ts")];
	return {
		cmd: b.bun,
		prefix,
		shell: false,
		env: { ...process.env },
		demo: false,
		origin: "bundled",
		display: `내장 omp ${b.version ?? ""} (vendor/oh-my-pi)`,
		launch: cwd => ({ prefix, cwd: launchDir, env: { OMP_LAUNCH_CWD: cwd ?? os.homedir() } }),
	};
}

function isFile(p: string): boolean {
	try {
		return fs.statSync(p).isFile();
	} catch {
		return false;
	}
}

function fromPath(): string | undefined {
	const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
	for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
		if (!dir) continue;
		for (const ext of exts) {
			const p = path.join(dir, `omp${ext}`);
			if (isFile(p)) return p;
		}
	}
	return undefined;
}

function candidates(config: AppConfig): string[] {
	const home = os.homedir();
	const win = process.platform === "win32";
	const list = [
		process.env.OMPUI_OMP_PATH,
		config.ompPath,
		win && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "omp", "omp.exe") : undefined,
		process.env.PI_INSTALL_DIR ? path.join(process.env.PI_INSTALL_DIR, win ? "omp.exe" : "omp") : undefined,
		fromPath(),
		path.join(home, ".local", "bin", "omp"),
		path.join(process.env.BUN_INSTALL ?? path.join(home, ".bun"), "bin", win ? "omp.exe" : "omp"),
	];
	return list.filter((p): p is string => !!p);
}

export function resolveOmp(config: AppConfig, forceDemo: boolean): OmpCommand | null {
	if (!(forceDemo || config.demo)) {
		const mode = config.ompSource ?? "auto";
		if (mode !== "bundled")
			for (const p of candidates(config)) {
				if (!isFile(p)) continue;
				const shell = /\.(cmd|bat)$/i.test(p);
				return { cmd: shell ? `"${p}"` : p, prefix: [], shell, env: { ...process.env }, demo: false, display: p, origin: "installed" };
			}
		return mode !== "installed" ? bundledCommand() : null;
	}
	return {
		cmd: process.execPath,
		prefix: [MOCK_SCRIPT],
		shell: false,
		// Electron's binary runs plain Node scripts only with this flag.
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", OMPUI_MOCK_HOME: MOCK_HOME },
		demo: true,
		origin: "demo",
		display: "mock-omp (데모)",
	};
}

/** Mirrors omp's getAgentDir() (packages/utils/src/dirs.ts). */
export function agentDir(demo: boolean): string {
	if (demo) return path.join(MOCK_HOME, "agent");
	const profile = process.env.OMP_PROFILE || process.env.PI_PROFILE;
	const root = path.join(os.homedir(), process.env.PI_CONFIG_DIR || ".omp");
	if (profile) return path.join(root, "profiles", profile, "agent");
	return process.env.PI_CODING_AGENT_DIR || path.join(root, "agent");
}

export function runOmp(
	omp: OmpCommand,
	args: string[],
	opts: { cwd?: string; timeoutMs?: number } = {},
): Promise<{ stdout: string; stderr: string; code: number }> {
	return new Promise(resolve => {
		const s = spawnSpec(omp, args, opts.cwd);
		execFile(
			s.cmd,
			s.args,
			{
				cwd: s.cwd,
				env: s.env,
				shell: s.shell,
				timeout: opts.timeoutMs ?? 30_000,
				maxBuffer: 64 * 1024 * 1024,
				windowsHide: true,
			},
			(err, stdout, stderr) => {
				const code = err ? (typeof (err as any).code === "number" ? (err as any).code : 1) : 0;
				resolve({ stdout: String(stdout), stderr: String(stderr) || (err && code ? String(err.message) : ""), code });
			},
		);
	});
}

export async function describeOmp(config: AppConfig, forceDemo: boolean): Promise<{ info: OmpInfo; omp: OmpCommand | null }> {
	const omp = resolveOmp(config, forceDemo);
	const demo = !!omp?.demo;
	const { bun: _bun, ...bundled } = bundledInfo();
	const info: OmpInfo = { found: !!omp, demo, path: omp?.display, agentDir: agentDir(demo), origin: omp?.origin, bundled };
	if (omp) {
		const r = await runOmp(omp, ["--version"], { timeoutMs: 15_000 });
		info.version = r.stdout.trim().split(/\r?\n/)[0] || undefined;
	}
	return { info, omp };
}
