// Artifact extraction: turns conversation output into previewable documents.
import { marked, type Token } from "marked";
import type { Message } from "../../shared/types";
import kitCss from "../kit/kit.css?raw";
import kitJs from "../kit/kit.js?raw";
import { t } from "./i18n";

const KIT_TAG = /<script\b[^>]*\bsrc=["']ompui:kit["'][^>]*>\s*<\/script>/i;

/**
 * Puts the built-in design kit in place of <script src="ompui:kit"></script>, so the page works
 * in the sandboxed preview and as a downloaded file. `theme` pins the page to the app's theme.
 */
export function withKit(html: string, theme?: "light" | "dark"): string {
	if (!KIT_TAG.test(html)) return html;
	const pin = theme ? `<script>document.documentElement.setAttribute("data-theme","${theme}")</script>` : "";
	// A function replacement: "$" in the kit must not be read as a replacement pattern.
	return html.replace(KIT_TAG, () => `${pin}<style>${kitCss}</style><script>${kitJs.replace(/<\/script/gi, "<\\/script")}</script>`);
}

export type ArtifactKind = "html" | "svg" | "mermaid" | "markdown" | "code";

export interface ArtifactVersion {
	content?: string;
	/** File changed by an edit tool: content must be read from disk. */
	fromDisk?: boolean;
	at?: number;
	source: "message" | "write" | "edit";
}

export interface Artifact {
	id: string;
	title: string;
	kind: ArtifactKind;
	lang: string;
	path?: string;
	versions: ArtifactVersion[];
}

export type Segment = { type: "md"; tokens: Token[] } | { type: "code"; lang: string; code: string; index: number };

const cache = new Map<string, Segment[]>();

/** Markdown split into prose runs and fenced code blocks (cached per text). */
export function segments(text: string): Segment[] {
	const hit = cache.get(text);
	if (hit) return hit;
	const out: Segment[] = [];
	let run: Token[] = [];
	let index = 0;
	for (const t of marked.lexer(text)) {
		if (t.type === "code") {
			if (run.length) out.push({ type: "md", tokens: run });
			run = [];
			out.push({ type: "code", lang: (t.lang ?? "").trim().split(/\s+/)[0].toLowerCase(), code: t.text, index: index++ });
		} else run.push(t);
	}
	if (run.length) out.push({ type: "md", tokens: run });
	if (cache.size > 400) cache.delete(cache.keys().next().value!);
	cache.set(text, out);
	return out;
}

const lines = (s: string) => s.split("\n").length;

export function kindOfLang(lang: string): ArtifactKind {
	if (lang === "html" || lang === "htm") return "html";
	if (lang === "svg") return "svg";
	if (lang === "mermaid" || lang === "mmd") return "mermaid";
	if (lang === "markdown" || lang === "md") return "markdown";
	return "code";
}

/** Whether a fenced block is substantial enough to live in the artifact panel. */
export function isArtifactBlock(lang: string, code: string): boolean {
	const kind = kindOfLang(lang);
	if (kind === "html" || kind === "svg" || kind === "mermaid") return lines(code) >= 3;
	if (kind === "markdown") return lines(code) >= 15;
	return lines(code) >= 25;
}

const EXT_LANG: Record<string, string> = {
	html: "html", htm: "html", svg: "svg", md: "markdown", mmd: "mermaid", json: "json", csv: "csv", ts: "typescript", tsx: "tsx",
	js: "javascript", jsx: "jsx", mjs: "javascript", py: "python", rs: "rust", go: "go", css: "css", yml: "yaml", yaml: "yaml",
	sh: "bash", sql: "sql", toml: "toml", java: "java", c: "c", cpp: "cpp", h: "c", rb: "ruby", php: "php", kt: "kotlin", swift: "swift",
};

export function langOfPath(p: string): string {
	return EXT_LANG[p.split(".").pop()?.toLowerCase() ?? ""] ?? "";
}

function htmlTitle(code: string): string | undefined {
	return /<title[^>]*>([^<]{1,80})<\/title>/i.exec(code)?.[1]?.trim() || undefined;
}

const KIND_LABEL: Record<ArtifactKind, string> = { html: "HTML 문서", svg: "SVG 이미지", mermaid: "다이어그램", markdown: "문서", code: "코드" };

export interface Extracted {
	artifacts: Artifact[];
	/** "<messageIndex>:<blockIndex>:<codeIndex>" or "tool:<toolCallId>" → artifact + version. */
	refs: Map<string, { id: string; version: number }>;
}

const WRITE_TOOLS = new Set(["write", "create", "write_file"]);
const EDIT_TOOLS = new Set(["edit", "multiedit", "patch", "apply_patch", "edit_file"]);

export function extractArtifacts(messages: Message[]): Extracted {
	const byId = new Map<string, Artifact>();
	const refs = new Map<string, { id: string; version: number }>();
	const counters: Record<string, number> = {};

	const add = (id: string, make: () => Omit<Artifact, "versions" | "id">, v: ArtifactVersion, ref: string) => {
		let a = byId.get(id);
		if (!a) {
			a = { id, ...make(), versions: [] };
			byId.set(id, a);
		}
		const last = a.versions.at(-1);
		if (!last || last.content !== v.content || v.fromDisk) a.versions.push(v);
		refs.set(ref, { id, version: a.versions.length - 1 });
	};

	messages.forEach((m, mi) => {
		if (m.role !== "assistant" || !Array.isArray(m.content)) return;
		m.content.forEach((b, bi) => {
			if (b.type === "text" && b.text) {
				for (const seg of segments(b.text)) {
					if (seg.type !== "code" || !isArtifactBlock(seg.lang, seg.code)) continue;
					const kind = kindOfLang(seg.lang);
					const named = kind === "html" ? htmlTitle(seg.code) : undefined;
					const n = named ? 0 : (counters[kind] = (counters[kind] ?? 0) + 1);
					// The id keeps the Korean source text so it stays the same across interface languages.
					const idTitle = named ?? (kind === "code" ? `${seg.lang || "text"} 코드 ${n}` : `${KIND_LABEL[kind]} ${n}`);
					const title = named ?? (kind === "code" ? t("{lang} 코드 {n}", { lang: seg.lang || "text", n }) : `${t(KIND_LABEL[kind])} ${n}`);
					add(`block:${kind}:${idTitle}`, () => ({ title, kind, lang: seg.lang || "text" }), { content: seg.code, at: m.timestamp, source: "message" }, `${mi}:${bi}:${seg.index}`);
				}
			} else if (b.type === "toolCall" && b.id) {
				const args = b.arguments ?? {};
				// The built-in artifact tool: the content is the argument itself, no file involved.
				if (String(b.name ?? "").toLowerCase() === "artifact" && typeof args.content === "string" && typeof args.id === "string") {
					const kind = kindOfLang(String(args.type ?? "html"));
					const title = String(args.title || (kind === "html" && htmlTitle(args.content)) || args.id);
					const id = `artifact:${args.id}`;
					add(id, () => ({ title, kind, lang: String(args.type ?? "html") }), { content: args.content, at: m.timestamp, source: "write" }, `tool:${b.id}`);
					byId.get(id)!.title = title;
					return;
				}
				const p: unknown = args.path ?? args.file_path ?? args.filePath ?? args.file;
				if (typeof p !== "string" || !p) return;
				const tool = String(b.name ?? "").toLowerCase();
				const lang = langOfPath(p);
				const meta = () => ({ title: p.split(/[/\\]/).pop() ?? p, kind: kindOfLang(lang), lang: lang || "text", path: p });
				if (WRITE_TOOLS.has(tool) && typeof args.content === "string")
					add(`file:${p}`, meta, { content: args.content, at: m.timestamp, source: "write" }, `tool:${b.id}`);
				else if (EDIT_TOOLS.has(tool)) add(`file:${p}`, meta, { fromDisk: true, at: m.timestamp, source: "edit" }, `tool:${b.id}`);
			}
		});
	});
	return { artifacts: [...byId.values()], refs };
}

export const kindLabel = (k: ArtifactKind) => t(KIND_LABEL[k]);
