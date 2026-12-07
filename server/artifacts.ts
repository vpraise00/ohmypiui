// The artifact library: documents, pages and diagrams made in sessions, kept so they can be
// found and managed without reopening the conversation that produced them.
//   <dir>/index.json     list of entries (no content)
//   <dir>/<key>.json     the versions of one artifact
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { LibraryArtifact, LibraryVersion } from "../shared/types";

/** Kinds that are collected on their own; code files only when the user saves them. */
const AUTO_KINDS = new Set(["html", "svg", "mermaid", "markdown"]);
const MAX_CONTENT = 2 * 1024 * 1024;
const MAX_VERSIONS = 30;

export interface SyncItem {
	id: string;
	title: string;
	kind: LibraryArtifact["kind"];
	lang: string;
	path?: string;
	versions: LibraryVersion[];
	/** The user asked to keep this one (any kind). */
	save?: boolean;
}

interface Entry extends LibraryArtifact {
	/** Removed by the user: stays as a marker so the next sync does not bring it back. */
	deleted?: boolean;
}

export class ArtifactLibrary {
	private entries = new Map<string, Entry>();

	constructor(private dir: string) {
		try {
			for (const e of JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")) as Entry[]) if (e?.key) this.entries.set(e.key, e);
		} catch {
			/* first run */
		}
	}

	private keyOf(session: string, id: string): string {
		return createHash("sha1").update(`${session}\n${id}`).digest("hex").slice(0, 20);
	}

	private file(key: string): string {
		return path.join(this.dir, `${key}.json`);
	}

	private persist(): void {
		fs.mkdirSync(this.dir, { recursive: true });
		const tmp = path.join(this.dir, "index.json.tmp");
		fs.writeFileSync(tmp, JSON.stringify([...this.entries.values()], null, "\t"));
		fs.renameSync(tmp, path.join(this.dir, "index.json"));
	}

	list(): LibraryArtifact[] {
		return [...this.entries.values()].filter(e => !e.deleted).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
	}

	get(key: string): { item: LibraryArtifact; versions: LibraryVersion[] } {
		const e = this.entries.get(key);
		if (!e || e.deleted) throw new Error("아티팩트를 찾을 수 없습니다.");
		let versions: LibraryVersion[] = [];
		try {
			versions = JSON.parse(fs.readFileSync(this.file(key), "utf8")).versions ?? [];
		} catch {
			/* content lost: still show the entry */
		}
		return { item: e, versions };
	}

	/** Brings the library up to date with one session's artifacts. Returns whether anything changed. */
	sync(session: { id: string; title?: string; cwd?: string; env?: string }, items: SyncItem[]): boolean {
		let changed = false;
		for (const it of items) {
			if (!it?.id || !Array.isArray(it.versions)) continue;
			const versions = it.versions.filter(v => typeof v?.content === "string" && v.content.length <= MAX_CONTENT).slice(-MAX_VERSIONS);
			if (!versions.length) continue;
			const key = this.keyOf(session.id, it.id);
			const old = this.entries.get(key);
			if (old?.deleted) {
				// "Save" on a removed artifact is the user changing their mind.
				if (!it.save) continue;
			} else if (!old && !it.save && !AUTO_KINDS.has(it.kind)) continue;
			const last = versions.at(-1)!;
			const size = Buffer.byteLength(last.content, "utf8");
			const stamp = `${versions.length}:${size}:${createHash("sha1").update(last.content).digest("hex").slice(0, 12)}`;
			const sessionTitle = session.title || old?.sessionTitle;
			if (old && !old.deleted && old.stamp === stamp && old.sessionTitle === sessionTitle) continue;
			const now = Date.now();
			const fresh = !old || old.deleted;
			this.entries.set(key, {
				key,
				artifactId: it.id,
				session: session.id,
				sessionTitle,
				cwd: session.cwd ?? old?.cwd,
				env: session.env ?? old?.env,
				title: String(it.title || "Untitled").slice(0, 200),
				customTitle: fresh ? undefined : old.customTitle,
				kind: it.kind,
				lang: it.lang,
				path: it.path,
				versions: versions.length,
				size,
				stamp,
				pinned: fresh ? undefined : old.pinned,
				createdAt: fresh ? (versions[0].at ?? now) : old.createdAt,
				updatedAt: fresh || old.stamp !== stamp ? (last.at ?? now) : old.updatedAt,
			});
			fs.mkdirSync(this.dir, { recursive: true });
			fs.writeFileSync(this.file(key), JSON.stringify({ versions }));
			changed = true;
		}
		if (changed) this.persist();
		return changed;
	}

	update(key: string, patch: { title?: string; pinned?: boolean }): LibraryArtifact {
		const e = this.entries.get(key);
		if (!e || e.deleted) throw new Error("아티팩트를 찾을 수 없습니다.");
		if (typeof patch.title === "string") e.customTitle = patch.title.trim().slice(0, 200) || undefined;
		if (typeof patch.pinned === "boolean") e.pinned = patch.pinned || undefined;
		this.persist();
		return e;
	}

	remove(key: string): void {
		const e = this.entries.get(key);
		if (!e) return;
		e.deleted = true;
		e.pinned = undefined;
		fs.rmSync(this.file(key), { force: true });
		this.persist();
	}
}

/**
 * Appended to omp's system prompt so the model writes standalone output in a form this app can
 * show, version and keep. One line: it travels as a command-line argument, also through wsl.exe.
 */
/** Appended while "confirm before spending a saved reset" is on. */
export const RESET_GUIDE =
	"Saved rate-limit resets (reset credits) belong to the user. Never spend one yourself: do not run `omp usage reset <target>`, `/usage reset <target>` or any equivalent command, and do not change the codexResets.* or claudeResets.* settings. If a reset would help, say so and let the user decide.";

/** Used instead of ARTIFACT_GUIDE when the artifact tool is loaded: its description carries the detail. */
export const ARTIFACT_TOOL_GUIDE = [
	"You are running inside OhmyPiUI, a desktop GUI that shows artifacts in a panel beside the conversation and keeps them in a library the user can browse later.",
	"When the user asks for a document, report, dashboard, page, visual, chart, diagram or other standalone deliverable, or when one clearly serves the request better than prose, create it with the `artifact` tool and follow that tool's instructions closely, including its design kit for HTML. Aim for a polished, well-organised result: clear hierarchy, real data, charts where numbers are compared.",
	"Keep short answers, explanations and snippets under about 15 lines inline; do not turn ordinary conversation into artifacts. To revise an artifact, call the tool again with the same id.",
	"If the user wants the deliverable as a file in the project, write the file with your file tools instead; the GUI previews .html, .svg, .md and .mmd files too, and the same design kit works there.",
	"These rules only concern standalone deliverables; normal work on the project's source files is unaffected.",
].join(" ");

export const ARTIFACT_GUIDE = [
	"You are running inside OhmyPiUI, a desktop GUI that shows artifacts in a panel beside the conversation and keeps them in a library the user can browse later.",
	"An artifact is substantial, self-contained content the user will look at, keep or reuse outside the conversation: an HTML page or interactive demo, an SVG image, a Mermaid diagram, a Markdown document or report, or a complete standalone code file.",
	"Create one when the user asks for a document, page, visual, diagram or other standalone deliverable, or when such a thing clearly serves the request better than prose. Keep short answers, explanations and snippets under about 15 lines inline, and do not turn ordinary conversation into artifacts.",
	"To create an artifact, prefer writing it to a file with your file-writing tool, using a descriptive file name and the right extension (.html, .svg, .md, .mmd): the GUI previews it, tracks its versions and lets the user download it. For a quick visual that needs no file, a single fenced code block tagged html, svg, mermaid or markdown also becomes an artifact.",
	"An HTML artifact must be one complete, self-contained document: inline CSS and JavaScript, a meaningful title element, no build step, no references to local files. It is shown in a sandboxed frame without access to the network origin or storage, so it must work when opened on its own.",
	"To revise an artifact, update the same file (write the full new content to the same path, or edit it in place) instead of creating a copy with a new name; the GUI keeps every version. One artifact per deliverable.",
	"After creating or updating an artifact, do not paste its content into the chat again: say in a sentence or two what it is or what changed.",
	"These rules only concern standalone deliverables; normal work on the project's source files is unaffected.",
].join(" ");
