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
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const MOCK_SCRIPT = path.resolve(here, "..", "mock", "mock-omp.mjs");
export const MOCK_HOME = path.join(os.homedir(), ".ompui", "demo");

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
		for (const p of candidates(config)) {
			if (!isFile(p)) continue;
			const shell = /\.(cmd|bat)$/i.test(p);
			return { cmd: shell ? `"${p}"` : p, prefix: [], shell, env: { ...process.env }, demo: false, display: p };
		}
		return null;
	}
	return {
		cmd: process.execPath,
		prefix: [MOCK_SCRIPT],
		shell: false,
		// Electron's binary runs plain Node scripts only with this flag.
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", OMPUI_MOCK_HOME: MOCK_HOME },
		demo: true,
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
		execFile(
			omp.cmd,
			[...omp.prefix, ...args],
			{
				cwd: opts.cwd,
				env: omp.env,
				shell: omp.shell,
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
	const info: OmpInfo = { found: !!omp, demo, path: omp?.display, agentDir: agentDir(demo) };
	if (omp) {
		const r = await runOmp(omp, ["--version"], { timeoutMs: 15_000 });
		info.version = r.stdout.trim().split(/\r?\n/)[0] || undefined;
	}
	return { info, omp };
}
