// Thin wrappers over omp's JSON-capable CLI subcommands, plus the agent catalog.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { AgentDef } from "../shared/types";
import { type OmpCommand, runOmp } from "./locate";

async function json(omp: OmpCommand, args: string[], timeoutMs = 30_000): Promise<any> {
	const r = await runOmp(omp, args, { timeoutMs });
	const text = r.stdout.trim();
	const start = text.search(/[[{]/);
	if (start < 0) throw new Error(r.stderr.trim() || text || `omp ${args.join(" ")} 실패 (코드 ${r.code})`);
	try {
		return JSON.parse(text.slice(start));
	} catch {
		throw new Error(r.stderr.trim() || `omp ${args[0]} 출력을 해석할 수 없습니다.`);
	}
}

const BASIC_TYPES = new Set(["string", "boolean", "number", "array", "record"]);

/**
 * Every omp setting. The JSON listing lacks two things the plain listing has (the category
 * each key belongs to and the options of an enum), so both are read and merged. "modified"
 * marks keys the user's global config.yml sets.
 */
export async function configList(omp: OmpCommand): Promise<Record<string, any>> {
	const [data, text, global] = await Promise.all([
		json(omp, ["config", "list", "--json"]),
		runOmp(omp, ["config", "list"], { timeoutMs: 30_000 }).then(
			r => r.stdout,
			() => "",
		),
		json(omp, ["config", "list", "--json", "--scope=global"]).catch(() => null),
	]);
	let section = "";
	const meta = new Map<string, { section: string; values?: string[] }>();
	// biome-ignore lint/suspicious/noControlCharactersInRegex: the listing is coloured when omp thinks it has a terminal
	for (const line of text.replace(/\u001b\[[0-9;]*m/g, "").split(/\r?\n/)) {
		const head = /^\[([\w-]+)\]\s*$/.exec(line);
		if (head) {
			section = head[1];
			continue;
		}
		const m = /^\s+(\S+) = .*\(([^()]*)\)\s*$/.exec(line);
		if (m) meta.set(m[1], { section, values: BASIC_TYPES.has(m[2]) ? undefined : m[2].split("|") });
	}
	const scoped = global && Object.keys(global).length < Object.keys(data).length ? new Set(Object.keys(global)) : null;
	for (const [key, entry] of Object.entries<any>(data)) {
		const m = meta.get(key);
		const inline = /\(([^)]+)\)/.exec(String(entry.type))?.[1];
		entry.values = m?.values ?? inline?.split("|").map((v: string) => v.trim());
		if (inline) entry.type = "enum";
		entry.section = m?.section || undefined;
		if (scoped) entry.modified = scoped.has(key);
	}
	return data;
}

export function configSet(omp: OmpCommand, key: string, value: unknown): Promise<any> {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	return json(omp, ["config", "set", key, text, "--json"]);
}

export const configReset = (omp: OmpCommand, key: string) => json(omp, ["config", "reset", key, "--json"]);
export const usage = (omp: OmpCommand) => json(omp, ["usage", "--json"], 60_000);
export const collabList = (omp: OmpCommand) => json(omp, ["collab", "list", "--json"], 15_000);
export const collabLink = (omp: OmpCommand, id: string, view: boolean) =>
	json(omp, ["collab", "link", id, ...(view ? ["--view"] : []), "--json"], 15_000);

export const pluginList = (omp: OmpCommand) => json(omp, ["plugin", "list", "--json"], 30_000);
export const skillList = (omp: OmpCommand) => json(omp, ["skill", "list", "--json"], 30_000);

export async function updateCheck(omp: OmpCommand): Promise<{ text: string; upToDate: boolean }> {
	const r = await runOmp(omp, ["update", "--check"], { timeoutMs: 60_000 });
	// biome-ignore lint/suspicious/noControlCharactersInRegex: strips terminal colour codes
	const text = (r.stdout + "\n" + r.stderr).replace(/\u001b\[[0-9;]*m/g, "").trim();
	return { text, upToDate: /up to date/i.test(text) };
}

// ── MCP servers (the user-level mcp.json omp owns) ─────────────────────────
const MCP_SCHEMA = "https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/src/config/mcp-schema.json";
const MCP_NAME = /^[\w.:-]+( [\w.:-]+)*$/;

export function mcpRead(agentDir: string): { path: string; servers: Record<string, any>; disabled: string[] } {
	const file = path.join(agentDir, "mcp.json");
	let doc: any = {};
	try {
		doc = JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		/* no file yet */
	}
	return { path: file, servers: doc?.mcpServers ?? {}, disabled: Array.isArray(doc?.disabledServers) ? doc.disabledServers : [] };
}

export function mcpWrite(agentDir: string, servers: Record<string, any>, disabled: string[]): void {
	if (!servers || typeof servers !== "object" || Array.isArray(servers)) throw new Error("mcpServers 형식이 올바르지 않습니다.");
	for (const [name, def] of Object.entries(servers)) {
		if (name.length > 100 || !MCP_NAME.test(name)) throw new Error("서버 이름을 사용할 수 없습니다: " + name);
		if (!def || typeof def !== "object" || Array.isArray(def)) throw new Error(name + ": 서버 설정은 객체여야 합니다.");
		if (!def.command && !def.url) throw new Error(name + ": command 또는 url이 필요합니다.");
	}
	const file = path.join(agentDir, "mcp.json");
	let doc: any = {};
	try {
		doc = JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		/* created below */
	}
	const next = { $schema: MCP_SCHEMA, ...doc, mcpServers: servers, disabledServers: disabled.filter(n => typeof n === "string") };
	if (!next.disabledServers.length) delete next.disabledServers;
	fs.mkdirSync(agentDir, { recursive: true });
	fs.writeFileSync(file, JSON.stringify(next, null, "\t") + "\n");
}

export interface LocalSkill {
	name: string;
	kind: "skill" | "command";
	path: string;
	description?: string;
}

/** Skills and slash commands found on disk in the user's agent folder. */
export function localSkills(agentDir: string): LocalSkill[] {
	const out: LocalSkill[] = [];
	const front = (file: string): any => {
		try {
			const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(file, "utf8"));
			return m ? (YAML.parse(m[1]) ?? {}) : {};
		} catch {
			return {};
		}
	};
	for (const dirName of ["skills", "managed-skills"]) {
		const dir = path.join(agentDir, dirName);
		let names: string[] = [];
		try {
			names = fs.readdirSync(dir);
		} catch {
			continue;
		}
		for (const n of names) {
			const file = path.join(dir, n, "SKILL.md");
			if (fs.existsSync(file)) out.push({ name: n, kind: "skill", path: file, description: front(file).description });
		}
	}
	try {
		const dir = path.join(agentDir, "commands");
		for (const n of fs.readdirSync(dir)) if (n.endsWith(".md")) out.push({ name: "/" + n.slice(0, -3), kind: "command", path: path.join(dir, n), description: front(path.join(dir, n)).description });
	} catch {
		/* none */
	}
	return out;
}

/** Agents bundled with omp 19.x (packages/coding-agent/src/prompts/agents). */
const BUNDLED: AgentDef[] = [
	{ name: "task", source: "bundled", model: "@task", thinking: "auto", description: "위임된 다단계 작업을 처리하는 범용 서브에이전트" },
	{ name: "scout", source: "bundled", model: "@smol", thinking: "medium", description: "코드베이스를 빠르게 탐색해 압축된 컨텍스트를 돌려주는 읽기 전용 에이전트" },
	{ name: "reviewer", source: "bundled", model: "@slow", description: "품질·보안 관점의 코드 리뷰 전문 에이전트" },
	{ name: "security-reviewer", source: "bundled", description: "근거 기반 취약점 탐색을 하는 읽기 전용 보안 에이전트" },
	{ name: "sonic", source: "bundled", model: "@smol", thinking: "medium", description: "기계적인 수정·데이터 수집 전용 저추론 에이전트" },
];

function scanAgentDir(dir: string, source: "user" | "project"): AgentDef[] {
	const out: AgentDef[] = [];
	let files: string[];
	try {
		files = fs.readdirSync(dir);
	} catch {
		return out;
	}
	for (const f of files) {
		if (!f.endsWith(".md")) continue;
		const file = path.join(dir, f);
		try {
			const text = fs.readFileSync(file, "utf8");
			const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
			if (!m) continue;
			const fm = YAML.parse(m[1]) ?? {};
			if (!fm.name) continue;
			const list = (v: unknown) => (Array.isArray(v) ? v.join(", ") : v != null ? String(v) : undefined);
			out.push({
				name: String(fm.name),
				description: String(fm.description ?? ""),
				source,
				path: file,
				model: list(fm.model),
				thinking: list(fm["thinking-level"] ?? fm.thinkingLevel ?? fm.thinking),
				tools: list(fm.tools),
				spawns: list(fm.spawns),
			});
		} catch {
			/* unreadable agent file */
		}
	}
	return out;
}

/** project > user > bundled; the first definition of a name wins, as in omp. */
export function listAgents(agentDir: string, projects: string[]): AgentDef[] {
	const all = [
		...projects.flatMap(p => scanAgentDir(path.join(p, ".omp", "agents"), "project")),
		...scanAgentDir(path.join(agentDir, "agents"), "user"),
		...BUNDLED,
	];
	const seen = new Set<string>();
	return all.filter(a => (seen.has(a.name) ? false : (seen.add(a.name), true)));
}
