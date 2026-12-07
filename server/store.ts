// Read-only access to omp's session files:
//   <agentDir>/sessions/<encoded-cwd>/<timestamp>_<id>.jsonl
// Format reference: oh-my-pi docs/session.md (v3: 256-byte title slot, header, id/parentId tree).
import fs from "node:fs";
import path from "node:path";
import type { Message, SavedSession } from "../shared/types";
import { BIG_SESSION_BYTES, indexSession, loadEntries } from "./bigsession";

const HEAD_BYTES = 16 * 1024;
const TAIL_BYTES = 48 * 1024;

function parseLines(text: string): any[] {
	const out: any[] = [];
	for (const line of text.split("\n")) {
		const t = line.trim();
		if (!t || t[0] !== "{") continue;
		try {
			out.push(JSON.parse(t));
		} catch {
			/* partial line at a window edge */
		}
	}
	return out;
}

function textOf(message: any): string {
	const c = message?.content;
	if (typeof c === "string") return c;
	if (!Array.isArray(c)) return "";
	return c
		.filter((b: any) => b?.type === "text")
		.map((b: any) => b.text ?? "")
		.join(" ");
}

function clean(s: string | undefined): string | undefined {
	if (!s) return undefined;
	const first = s.split(/\r?\n/).find(l => l.trim()) ?? "";
	// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
	const t = first.replace(/[\x00-\x1F\x7F]/g, "").trim();
	return t ? t.slice(0, 200) : undefined;
}

function statusOf(last: any): SavedSession["status"] {
	const m = last?.message;
	if (!m) return "unknown";
	if (m.role === "assistant") {
		if (m.stopReason === "error") return "error";
		if (m.stopReason === "aborted") return "aborted";
		if (m.stopReason === "length") return "interrupted";
		const c = Array.isArray(m.content) ? m.content : [];
		return c.at(-1)?.type === "toolCall" ? "interrupted" : "complete";
	}
	if (m.role === "toolResult") return "interrupted";
	if (m.role === "user") return "pending";
	return "unknown";
}

function readWindow(fd: number, start: number, length: number): string {
	const buf = Buffer.alloc(length);
	const n = fs.readSync(fd, buf, 0, length, start);
	return buf.subarray(0, n).toString("utf8");
}

function countSubagents(file: string): number {
	try {
		return fs.readdirSync(file.replace(/\.jsonl$/, "")).filter(f => f.endsWith(".jsonl") && !f.startsWith("__")).length;
	} catch {
		return 0;
	}
}

/** Scan results by file, reused while size and mtime are unchanged (WSL files are slow to read). */
const scanCache = new Map<string, { size: number; mtime: number; result: SavedSession | null }>();

function scanFile(file: string): SavedSession | null {
	let fd: number | undefined;
	try {
		const st = fs.statSync(file);
		if (!st.isFile() || st.size === 0) return null;
		const hit = scanCache.get(file);
		if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.result && { ...hit.result, subagentCount: hit.result.subagentCount };
		const result = scanUncached(file, st);
		scanCache.set(file, { size: st.size, mtime: st.mtimeMs, result });
		return result;
	} catch {
		return null;
	}
}

function scanUncached(file: string, st: fs.Stats): SavedSession | null {
	let fd: number | undefined;
	try {
		fd = fs.openSync(file, "r");
		const head = parseLines(readWindow(fd, 0, Math.min(HEAD_BYTES, st.size)));
		const tail =
			st.size > HEAD_BYTES ? parseLines(readWindow(fd, Math.max(0, st.size - TAIL_BYTES), Math.min(TAIL_BYTES, st.size))) : head;

		const slot = head.find(e => e.type === "title");
		const header = head.find(e => e.type === "session");
		if (!header) return null;
		if (header.origin || header.forkTrigger === "task") return null; // browser-panel and subagent sessions

		const firstUser = head.find(e => e.type === "message" && e.message?.role === "user");
		const lastMsg = [...tail].reverse().find(e => e.type === "message");
		const lastAssistant = [...tail].reverse().find(e => e.type === "message" && e.message?.role === "assistant");
		const firstMessage = clean(textOf(firstUser?.message));
		const title = clean(slot?.title) ?? clean(header.title);
		if (!title && !firstMessage && !lastAssistant) return null; // empty session

		const am = lastAssistant?.message;
		return {
			path: file,
			id: header.id ?? path.basename(file, ".jsonl"),
			cwd: header.cwd ?? "",
			title,
			firstMessage,
			created: header.timestamp ?? st.birthtime.toISOString(),
			modified: st.mtimeMs,
			size: st.size,
			status: statusOf(lastMsg),
			model: am?.provider && am?.model ? `${am.provider}/${am.model}` : undefined,
			subagentCount: countSubagents(file),
		};
	} catch {
		return null;
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
}

export function listSessions(sources: { id: string; label: string; agentDir: string }[]): SavedSession[] {
	const out: SavedSession[] = [];
	for (const src of sources) {
		const found: SavedSession[] = [];
		listInto(found, src.agentDir);
		for (const s of found) out.push(src.id === "local" ? s : { ...s, env: src.id, envLabel: src.label });
	}
	return out.sort((a, b) => b.modified - a.modified);
}

function listInto(out: SavedSession[], agentDir: string): void {
	const root = path.join(agentDir, "sessions");
	let buckets: fs.Dirent[];
	try {
		buckets = fs.readdirSync(root, { withFileTypes: true });
	} catch {
		return;
	}
	for (const b of buckets) {
		if (!b.isDirectory()) continue;
		const dir = path.join(root, b.name);
		let files: string[];
		try {
			files = fs.readdirSync(dir);
		} catch {
			continue;
		}
		for (const f of files) {
			if (!f.endsWith(".jsonl") || f.includes(".bak")) continue;
			const s = scanFile(path.join(dir, f));
			if (s) out.push(s);
		}
	}
}

/** Only files under the sessions root may be read through the bridge. */
export function isSessionPath(agentDir: string, file: string): boolean {
	const root = path.resolve(agentDir, "sessions") + path.sep;
	const full = path.resolve(file);
	const a = process.platform === "win32" ? full.toLowerCase() : full;
	const b = process.platform === "win32" ? root.toLowerCase() : root;
	return a.startsWith(b) && full.endsWith(".jsonl");
}

export interface SessionTranscript {
	header: any;
	title?: string;
	messages: Message[];
	model?: string;
	thinkingLevel?: string;
	/** Earlier messages left out because the file is too large to show whole. */
	omitted?: number;
}

/** The session header's working directory, read from the start of the file only. */
export function sessionCwd(file: string): string | undefined {
	let fd: number | undefined;
	try {
		fd = fs.openSync(file, "r");
		return parseLines(readWindow(fd, 0, HEAD_BYTES)).find(e => e.type === "session")?.cwd || undefined;
	} catch {
		return undefined;
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
}

/** Messages shown from a session too large to load whole. */
const BIG_TAIL = 300;

/** Like readSession, but bounded in memory: huge files yield the end of the active branch. */
export async function readSessionSafe(file: string): Promise<SessionTranscript> {
	if (fs.statSync(file).size <= BIG_SESSION_BYTES) return readSession(file);
	const index = await indexSession(file);
	const slot = index.find(e => e.type === "title")?.small;
	const header = index.find(e => e.type === "session")?.small ?? {};
	const chain = activeChain(index.filter(e => e.type !== "title" && e.type !== "session").map(e => (e.small ? { ...e, activeLeafId: e.small.activeLeafId } : e)));
	const cut = Math.max(0, chain.length - BIG_TAIL);
	const earlier = chain.slice(0, cut);
	// Model and thinking-level changes before the cut still decide what the header shows.
	const loaded = await loadEntries(file, [...earlier.filter(e => e.type === "model_change" || e.type === "thinking_level_change"), ...chain.slice(cut)]);
	return { ...transcriptOf(slot, header, loaded), omitted: earlier.filter(e => e.type === "message").length || undefined };
}

/** Rebuilds the active branch of a session file as a flat message list. */
export function readSession(file: string): SessionTranscript {
	const all = parseLines(fs.readFileSync(file, "utf8"));
	const slot = all.find(e => e.type === "title");
	const header = all.find(e => e.type === "session") ?? {};
	return transcriptOf(slot, header, activeChain(all.filter(e => e.type !== "title" && e.type !== "session")));
}

function activeChain<T extends { id?: string; parentId?: string | null; activeLeafId?: string | null }>(entries: T[]): T[] {
	let chain: T[];
	const hasTree = entries.some(e => e.id !== undefined);
	if (!hasTree) {
		chain = entries; // v1 files are linear in file order
	} else {
		const byId = new Map<string, T>(entries.filter(e => e.id).map(e => [e.id as string, e]));
		const last = entries.at(-1);
		let leaf: string | null | undefined = last ? (last.activeLeafId !== undefined ? last.activeLeafId : last.id) : null;
		if (leaf && !byId.has(leaf)) leaf = last?.id;
		chain = [];
		const seen = new Set<string>();
		while (leaf && byId.has(leaf) && !seen.has(leaf)) {
			seen.add(leaf);
			const e = byId.get(leaf) as T;
			chain.push(e);
			leaf = e.parentId;
		}
		chain.reverse();
	}
	return chain;
}

function transcriptOf(slot: any, header: any, chain: any[]): SessionTranscript {

	const messages: Message[] = [];
	let model: string | undefined;
	let thinkingLevel: string | undefined;
	for (const e of chain) {
		const ts = e.timestamp ? Date.parse(e.timestamp) : undefined;
		switch (e.type) {
			case "message":
				if (e.message) messages.push(e.message);
				break;
			case "custom_message":
				if (e.display !== false) messages.push({ role: "custom", customType: e.customType, content: e.content, display: true, timestamp: ts });
				break;
			case "compaction":
				messages.push({ role: "compactionSummary", summary: e.summary, shortSummary: e.shortSummary, tokensBefore: e.tokensBefore, timestamp: ts });
				break;
			case "branch_summary":
				messages.push({ role: "branchSummary", summary: e.summary, fromId: e.fromId, timestamp: ts });
				break;
			case "model_change":
				if (!e.role || e.role === "default") model = e.model;
				break;
			case "thinking_level_change":
				thinkingLevel = e.thinkingLevel ?? undefined;
				break;
		}
	}
	if (!model) {
		const a = [...messages].reverse().find(m => m.role === "assistant" && m.provider && m.model);
		if (a) model = `${a.provider}/${a.model}`;
	}
	return { header, title: clean(slot?.title) ?? clean(header.title), messages, model, thinkingLevel };
}
