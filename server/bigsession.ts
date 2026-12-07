// Session files can reach hundreds of megabytes (long-running agents). Those are never loaded
// whole: one streaming pass records where each entry is, then only the end of the active
// branch is read back.
import fs from "node:fs";

export const BIG_SESSION_BYTES = 24 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
const SMALL_LINE = 4096;
const NL = 0x0a;

export interface IndexedEntry {
	type: string;
	id?: string;
	parentId?: string | null;
	off: number;
	len: number;
	/** Whole entry, kept only for short lines (model changes, leaf markers, headers). */
	small?: any;
}

// omp writes `{"type":…,"id":…,"parentId":…` first, so the tree can be read from line prefixes.
const PREFIX = /^\{"type":"([^"]+)"(?:,"id":"([^"]+)","parentId":(null|"[^"]*"))?/;

function indexLine(line: Buffer, off: number): IndexedEntry | null {
	if (line.length < 2 || line[0] !== 0x7b) return null;
	if (line.length <= SMALL_LINE) {
		try {
			const e = JSON.parse(line.toString("utf8"));
			return { type: e.type, id: e.id, parentId: e.parentId, off, len: line.length, small: e };
		} catch {
			return null;
		}
	}
	const m = PREFIX.exec(line.subarray(0, 512).toString("utf8"));
	if (m?.[2]) return { type: m[1], id: m[2], parentId: m[3] === "null" ? null : m[3].slice(1, -1), off, len: line.length };
	try {
		const e = JSON.parse(line.toString("utf8"));
		return { type: e.type, id: e.id, parentId: e.parentId, off, len: line.length };
	} catch {
		return null;
	}
}

const cache = new Map<string, { size: number; mtime: number; entries: IndexedEntry[] }>();

export async function indexSession(file: string): Promise<IndexedEntry[]> {
	const st = await fs.promises.stat(file);
	const hit = cache.get(file);
	if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.entries;
	const entries: IndexedEntry[] = [];
	const fh = await fs.promises.open(file, "r");
	try {
		const buf = Buffer.allocUnsafe(CHUNK);
		let carry: Buffer[] = [];
		let carryLen = 0;
		let pos = 0;
		for (;;) {
			const { bytesRead } = await fh.read(buf, 0, CHUNK, pos);
			if (!bytesRead) break;
			let start = 0;
			for (;;) {
				const nl = buf.indexOf(NL, start);
				if (nl < 0 || nl >= bytesRead) break;
				const piece = buf.subarray(start, nl);
				const line = carryLen ? Buffer.concat([...carry, piece]) : piece;
				const e = indexLine(line, pos + start - carryLen);
				if (e) entries.push(e);
				carry = [];
				carryLen = 0;
				start = nl + 1;
			}
			if (start < bytesRead) {
				carry.push(Buffer.from(buf.subarray(start, bytesRead)));
				carryLen += bytesRead - start;
			}
			pos += bytesRead;
		}
		if (carryLen) {
			const e = indexLine(Buffer.concat(carry), pos - carryLen);
			if (e) entries.push(e);
		}
	} finally {
		await fh.close();
	}
	if (cache.size > 8) cache.delete(cache.keys().next().value as string);
	cache.set(file, { size: st.size, mtime: st.mtimeMs, entries });
	return entries;
}

/** Reads the full JSON of selected entries (the ones whose lines were too long to keep). */
export async function loadEntries(file: string, list: IndexedEntry[]): Promise<any[]> {
	const fh = await fs.promises.open(file, "r");
	try {
		const out: any[] = [];
		for (const e of list) {
			if (e.small) {
				out.push(e.small);
				continue;
			}
			const b = Buffer.allocUnsafe(e.len);
			await fh.read(b, 0, e.len, e.off);
			try {
				out.push(JSON.parse(b.toString("utf8")));
			} catch {
				/* torn line: skip */
			}
		}
		return out;
	} finally {
		await fh.close();
	}
}
