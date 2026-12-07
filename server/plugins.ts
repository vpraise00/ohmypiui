// The plugin directory: what omp's configured marketplaces offer and what is installed.
// Catalogs are read from the files omp keeps (its CLI prints them as text only); every
// change goes through `omp plugin …` so omp stays the one writer of its own state.
import fs from "node:fs";
import path from "node:path";
import type { PluginCatalog, PluginEntry, PluginMarketplace } from "../shared/types";
import { type OmpCommand, runOmp } from "./locate";

const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/;
/** owner/repo, a URL, a git address or a path: no spaces, quotes or shell characters. */
const SOURCE = /^[A-Za-z0-9~./\\@:][A-Za-z0-9._~:/\\@+=%-]{0,299}$/;
const MAX_CATALOG = 16 * 1024 * 1024;

export const validName = (v: unknown): v is string => typeof v === "string" && NAME.test(v);
export function pluginId(v: unknown): string {
	const [name, market, ...rest] = typeof v === "string" ? v.split("@") : [];
	if (rest.length || !validName(name) || !validName(market)) throw new Error("플러그인 이름이 올바르지 않습니다.");
	return `${name}@${market}`;
}
export function marketplaceSource(v: unknown): string {
	const s = typeof v === "string" ? v.trim() : "";
	if (!SOURCE.test(s) || s.startsWith("-")) throw new Error("마켓플레이스 주소가 올바르지 않습니다. owner/repo, Git 주소, 카탈로그 URL 또는 폴더 경로를 넣으세요.");
	return s;
}

const str = (v: unknown, max = 400): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const web = (v: unknown): string | undefined => {
	const s = str(v, 500);
	return s && /^https?:\/\//i.test(s) ? s : undefined;
};

function sourceLabel(source: any): string | undefined {
	if (typeof source === "string") return undefined;
	if (source?.source === "github") return str(source.repo, 200);
	if (source?.source === "url" || source?.source === "git-subdir") return str(source.url, 300)?.replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/\.git$/, "");
	if (source?.source === "npm") return str(source.package, 200);
	return undefined;
}

/** `root` is the folder that holds omp's marketplaces.json (the parent of the agent folder). */
function readMarketplaces(root: string): { marketplaces: PluginMarketplace[]; plugins: PluginEntry[] } {
	const marketplaces: PluginMarketplace[] = [];
	const plugins: PluginEntry[] = [];
	let registry: any;
	try {
		registry = JSON.parse(fs.readFileSync(path.join(root, "marketplaces.json"), "utf8"));
	} catch {
		return { marketplaces, plugins };
	}
	for (const m of Array.isArray(registry?.marketplaces) ? registry.marketplaces : []) {
		if (!validName(m?.name)) continue;
		const info: PluginMarketplace = { name: m.name, source: str(m.sourceUri, 300) ?? "", updatedAt: str(m.updatedAt, 40), count: 0 };
		marketplaces.push(info);
		try {
			const file = String(m.catalogPath ?? "");
			if (!file || fs.statSync(file).size > MAX_CATALOG) throw new Error("catalog");
			const cat = JSON.parse(fs.readFileSync(file, "utf8"));
			info.owner = str(cat?.owner?.name, 120);
			info.description = str(cat?.description ?? cat?.metadata?.description, 400);
			for (const p of Array.isArray(cat?.plugins) ? cat.plugins : []) {
				if (!validName(p?.name)) continue;
				const kind = typeof p.source === "string" ? "path" : str(p.source?.source, 20);
				plugins.push({
					id: `${p.name}@${m.name}`,
					name: p.name,
					title: str(p.displayName, 120),
					marketplace: m.name,
					description: str(p.description, 2000),
					category: str(p.category, 40)?.toLowerCase(),
					author: str(p.author?.name ?? p.author, 120),
					homepage: web(p.homepage) ?? web(p.repository),
					version: str(p.version, 60),
					from: sourceLabel(p.source),
					// omp cannot install npm-sourced catalog entries yet.
					installable: kind !== "npm",
					tags: [...(Array.isArray(p.tags) ? p.tags : []), ...(Array.isArray(p.keywords) ? p.keywords : [])].filter((x: unknown) => typeof x === "string").slice(0, 12),
				});
				info.count++;
			}
		} catch {
			info.error = true;
		}
	}
	return { marketplaces, plugins };
}

export async function catalog(omp: OmpCommand, root: string): Promise<PluginCatalog> {
	const { marketplaces, plugins } = readMarketplaces(root);
	const out: PluginCatalog = { marketplaces, plugins, installed: [] };
	const r = await runOmp(omp, ["plugin", "list", "--json"], { timeoutMs: 30_000 });
	try {
		const text = r.stdout.trim();
		const list = JSON.parse(text.slice(Math.max(0, text.search(/[[{]/))));
		for (const p of Array.isArray(list?.marketplace) ? list.marketplace : []) {
			const id = str(p?.id, 140);
			if (!id) continue;
			const entries: any[] = Array.isArray(p.entries) ? p.entries : [];
			const e = entries.find(x => x?.scope === "user") ?? entries[0] ?? {};
			out.installed.push({ id, kind: "marketplace", version: str(e.version, 60), enabled: !entries.length || entries.some(x => x?.enabled !== false), scopes: entries.map(x => String(x?.scope ?? "user")) });
		}
		for (const p of Array.isArray(list?.npm) ? list.npm : []) {
			const id = str(typeof p === "string" ? p : (p?.name ?? p?.id ?? p?.spec), 200);
			if (id) out.installed.push({ id, kind: "npm", version: str(p?.version, 60), enabled: p?.enabled !== false, scopes: [] });
		}
	} catch {
		out.error = r.stderr.trim().slice(0, 400) || "omp plugin list 출력을 해석할 수 없습니다.";
	}
	return out;
}

/** Runs one `omp plugin …` change and returns what omp printed. */
async function act(omp: OmpCommand, args: string[], timeoutMs: number): Promise<string> {
	const r = await runOmp(omp, ["plugin", ...args], { timeoutMs });
	// biome-ignore lint/suspicious/noControlCharactersInRegex: omp colours its output
	const clean = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, "").trim();
	if (r.code !== 0) throw new Error(clean(r.stderr) || clean(r.stdout) || `omp plugin ${args[0]} 실패 (코드 ${r.code})`);
	return clean(r.stdout).split(/\r?\n/).filter(Boolean).slice(-3).join("\n");
}

const LONG = 5 * 60_000;
export const marketplaceAdd = (omp: OmpCommand, source: unknown) => act(omp, ["marketplace", "add", marketplaceSource(source)], LONG);
export const marketplaceRemove = (omp: OmpCommand, name: unknown) => {
	if (!validName(name)) throw new Error("마켓플레이스 이름이 올바르지 않습니다.");
	return act(omp, ["marketplace", "remove", name], 60_000);
};
export const marketplaceUpdate = (omp: OmpCommand, name?: unknown) => {
	if (name !== undefined && !validName(name)) throw new Error("마켓플레이스 이름이 올바르지 않습니다.");
	return act(omp, ["marketplace", "update", ...(name ? [name as string] : [])], LONG);
};
export const install = (omp: OmpCommand, id: unknown) => act(omp, ["install", pluginId(id)], LONG);
export const uninstall = (omp: OmpCommand, id: unknown) => act(omp, ["uninstall", pluginId(id)], 60_000);
export const upgrade = (omp: OmpCommand, id: unknown) => act(omp, ["upgrade", pluginId(id)], LONG);
export const setEnabled = (omp: OmpCommand, id: unknown, on: boolean) => act(omp, [on ? "enable" : "disable", pluginId(id)], 60_000);
