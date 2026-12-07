// Read-only access to omp's session files:
//   <agentDir>/sessions/<encoded-cwd>/<timestamp>_<id>.jsonl
// Format reference: oh-my-pi docs/session.md (v3: 256-byte title slot, header, id/parentId tree).
import fs from "node:fs";
import path from "node:path";
import type { Message, SavedSession } from "../shared/types";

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

function scanFile(file: string): SavedSession | null {
	let fd: number | undefined;
	try {
		const st = fs.statSync(file);
		if (!st.isFile() || st.size === 0) return null;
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

export function listSessions(agentDir: string): SavedSession[] {
	const root = path.join(agentDir, "sessions");
	const out: SavedSession[] = [];
	let buckets: fs.Dirent[];
	try {
		buckets = fs.readdirSync(root, { withFileTypes: true });
	} catch {
		return out;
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
	return out.sort((a, b) => b.modified - a.modified);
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
}

/** Rebuilds the active branch of a session file as a flat message list. */
export function readSession(file: string): SessionTranscript {
	const all = parseLines(fs.readFileSync(file, "utf8"));
	const slot = all.find(e => e.type === "title");
	const header = all.find(e => e.type === "session") ?? {};
	const entries = all.filter(e => e.type !== "title" && e.type !== "session");

	let chain: any[];
	const hasTree = entries.some(e => e.id !== undefined);
	if (!hasTree) {
		chain = entries; // v1 files are linear in file order
	} else {
		const byId = new Map<string, any>(entries.filter(e => e.id).map(e => [e.id, e]));
		const last = entries.at(-1);
		let leaf: string | null | undefined = last ? (last.activeLeafId !== undefined ? last.activeLeafId : last.id) : null;
		if (leaf && !byId.has(leaf)) leaf = last?.id;
		chain = [];
		const seen = new Set<string>();
		while (leaf && byId.has(leaf) && !seen.has(leaf)) {
			seen.add(leaf);
			const e = byId.get(leaf);
			chain.push(e);
			leaf = e.parentId;
		}
		chain.reverse();
	}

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
