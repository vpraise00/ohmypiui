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

export const configList = (omp: OmpCommand) => json(omp, ["config", "list", "--json"]);

export function configSet(omp: OmpCommand, key: string, value: unknown): Promise<any> {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	return json(omp, ["config", "set", key, text, "--json"]);
}

export const configReset = (omp: OmpCommand, key: string) => json(omp, ["config", "reset", key, "--json"]);
export const usage = (omp: OmpCommand) => json(omp, ["usage", "--json"], 60_000);
export const collabList = (omp: OmpCommand) => json(omp, ["collab", "list", "--json"], 15_000);
export const collabLink = (omp: OmpCommand, id: string, view: boolean) =>
	json(omp, ["collab", "link", id, ...(view ? ["--view"] : []), "--json"], 15_000);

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
