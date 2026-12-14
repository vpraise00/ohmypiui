import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { Check, ChevronDown, Copy, FileCode2, Folder, FolderUp, Menu, Search } from "lucide-react";
import { marked } from "marked";
import { createContext, memo, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { THINKING_LEVELS } from "../../shared/types";
import { type Artifact, isArtifactBlock, kindLabel, segments } from "../lib/artifacts";
import { fileUrl } from "../lib/files";
import { modelKey, parseSelector, tokens as fmtTokens } from "../lib/format";
import { t } from "../lib/i18n";
import { copyText } from "../lib/math";
import { run, setState, useApp } from "../store";

// ── artifacts context ──────────────────────────────────────────────────────
export interface ArtifactCtx {
	artifacts: Artifact[];
	refs: Map<string, { id: string; version: number }>;
	open: (id: string, version?: number) => void;
	/** The running session these messages belong to, if any: needed to fetch its files. */
	liveId?: string;
	/** Keeps an artifact in the library (absent when the session has no file yet). */
	save?: (a: Artifact) => void;
	/** Ids of this session's artifacts that are in the library. */
	saved?: Set<string>;
}
export const ArtifactContext = createContext<ArtifactCtx>({ artifacts: [], refs: new Map(), open: () => {} });

// ── code + markdown ────────────────────────────────────────────────────────
export function highlight(code: string, lang: string): string {
	try {
		if (lang && hljs.getLanguage(lang)) return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
	} catch {
		/* fall through to plain text */
	}
	return code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
	const [done, setDone] = useState(false);
	return (
		<button
			type="button"
			className="icon-btn"
			title={t("복사")}
			onClick={() => {
				void copyText(text).then(ok => {
					if (!ok) return;
					setDone(true);
					setTimeout(() => setDone(false), 1200);
				});
			}}
		>
			{done ? <Check size={14} /> : <Copy size={14} />}
			{label && <span>{done ? t("복사됨") : label}</span>}
		</button>
	);
}

export const CodeBlock = memo(function CodeBlock({ code, lang, maxHeight }: { code: string; lang: string; maxHeight?: number }) {
	const html = useMemo(() => highlight(code, lang), [code, lang]);
	return (
		<div className="code-block">
			<div className="code-head">
				<span>{lang || "text"}</span>
				<CopyButton text={code} />
			</div>
			{/* biome-ignore lint/security/noDangerouslySetInnerHtml: highlight.js escapes its input */}
			<pre style={maxHeight ? { maxHeight } : undefined}><code dangerouslySetInnerHTML={{ __html: html }} /></pre>
		</div>
	);
});

export function ArtifactCard({ artifact, version, streaming }: { artifact: Artifact; version: number; streaming?: boolean }) {
	const { open } = useContext(ArtifactContext);
	const v = artifact.versions[version];
	return (
		<button type="button" className="artifact-card" onClick={() => open(artifact.id, version)}>
			<span className="artifact-icon">
				<FileCode2 size={18} />
			</span>
			<span className="artifact-meta">
				<b>{artifact.title}</b>
				<small>
					{kindLabel(artifact.kind)}
					{v?.content ? ` · ${t("{n}줄", { n: v.content.split("\n").length })}` : ""}
					{artifact.versions.length > 1 ? ` · ${t("버전 {v}/{total}", { v: version + 1, total: artifact.versions.length })}` : ""}
					{streaming ? ` · ${t("작성 중…")}` : ""}
				</small>
			</span>
			<span className="artifact-open">{t("열기")}</span>
		</button>
	);
}

/** refPrefix "<messageIndex>:<blockIndex>" lets fenced blocks resolve to artifacts. */
export const Markdown = memo(function Markdown({ text, refPrefix }: { text: string; refPrefix?: string }) {
	const { refs, artifacts, liveId } = useContext(ArtifactContext);
	const segs = useMemo(() => segments(text), [text]);
	// Images the agent refers to by file path are fetched from the session's project folder.
	const localImages = (html: string) =>
		liveId ? html.replace(/<img src="([^"]+)"/g, (m, src: string) => (/^(https?:|data:|blob:|\/api\/)/i.test(src) ? m : `<img src="${fileUrl(liveId, src.replace(/&amp;/g, "&").replace(/^file:\/\/\/?/, "")).replace(/&/g, "&amp;")}"`)) : html;
	return (
		<div className="md">
			{segs.map((seg, i) => {
				if (seg.type === "code") {
					const ref = refPrefix ? refs.get(`${refPrefix}:${seg.index}`) : undefined;
					const artifact = ref ? artifacts.find(a => a.id === ref.id) : undefined;
					if (artifact && ref) return <ArtifactCard key={i} artifact={artifact} version={ref.version} />;
					if (refPrefix && isArtifactBlock(seg.lang, seg.code)) return <CodeBlock key={i} code={seg.code} lang={seg.lang} maxHeight={220} />;
					return <CodeBlock key={i} code={seg.code} lang={seg.lang} />;
				}
				const html = DOMPurify.sanitize(localImages(marked.parser(Object.assign([...seg.tokens], { links: {} }) as any) as string), { ADD_ATTR: ["target"] });
				// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized by DOMPurify
				return <div key={i} dangerouslySetInnerHTML={{ __html: html }} />;
			})}
		</div>
	);
});

// ── chips & meters ─────────────────────────────────────────────────────────
export function ModelChip({ model }: { model?: string }) {
	if (!model) return <span className="chip chip-muted">{t("상속")}</span>;
	const { model: id } = parseSelector(model);
	const slash = id.indexOf("/");
	return (
		<span className="chip chip-model" title={id}>
			{slash > 0 && <span className="chip-provider">{id.slice(0, slash)}</span>}
			{slash > 0 ? id.slice(slash + 1) : id}
		</span>
	);
}

const EFFORT_LABEL: Record<string, string> = { off: "off", minimal: "min", low: "low", medium: "med", high: "high", xhigh: "xhigh", max: "max", auto: "auto", inherit: "상속" };

export function EffortChip({ level }: { level?: string }) {
	if (!level) return null;
	return (
		<span className={`chip chip-effort effort-${level}`} title={`effort: ${level}`}>
			{level in EFFORT_LABEL ? t(EFFORT_LABEL[level]) : level}
		</span>
	);
}

export function Meter({ value, tone, label }: { value: number; tone?: "ok" | "warn" | "bad"; label?: string }) {
	const pct = Math.max(0, Math.min(100, value));
	const level = tone ?? (pct >= 100 ? "bad" : pct >= 85 ? "warn" : "ok");
	return (
		<span className={`meter meter-${level}`} title={label ?? `${pct.toFixed(0)}%`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
			<span style={{ width: `${pct}%` }} />
		</span>
	);
}

const STATUS_LABEL: Record<string, string> = {
	running: "실행 중", pending: "대기", completed: "완료", failed: "실패", aborted: "중단", complete: "완료", error: "오류",
	interrupted: "중단됨", unknown: "", starting: "시작 중", ready: "대기 중", exited: "종료됨", busy: "작업 중",
};
export const statusLabel = (s: string) => (s in STATUS_LABEL ? t(STATUS_LABEL[s]) : s);

export function StatusDot({ status }: { status: string }) {
	return <span className={`dot dot-${status}`} title={statusLabel(status)} />;
}

// ── popover ────────────────────────────────────────────────────────────────
export function Popover({ trigger, children, align = "left", width, up, defaultOpen }: { trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right"; width?: number; /** opens above the trigger */ up?: boolean; /** already open when it first appears */ defaultOpen?: boolean }) {
	const [open, setOpen] = useState(!!defaultOpen);
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const down = (e: MouseEvent) => {
			if (!ref.current?.contains(e.target as Node)) setOpen(false);
		};
		const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
		document.addEventListener("mousedown", down);
		document.addEventListener("keydown", key);
		return () => {
			document.removeEventListener("mousedown", down);
			document.removeEventListener("keydown", key);
		};
	}, [open]);
	return (
		<div className="popover-wrap" ref={ref}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: wrapper delegates to the trigger button inside */}
			<span onClick={() => setOpen(o => !o)}>{trigger(open)}</span>
			{open && (
				<div className={`popover popover-${align} ${up ? "popover-up" : ""}`} style={width ? { width } : undefined}>
					{children(() => setOpen(false))}
				</div>
			)}
		</div>
	);
}

/** Searchable model list. `value` and `onPick` use "provider/id". */
export function ModelPicker({ value, onPick, models, placeholder = t("모델 선택"), allowClear, compact }: { value?: string; onPick: (key: string, model?: any) => void; models: any[]; placeholder?: string; allowClear?: boolean; compact?: boolean }) {
	const [q, setQ] = useState("");
	const current = models.find(m => modelKey(m) === value);
	const groups = useMemo(() => {
		const needle = q.trim().toLowerCase();
		const out = new Map<string, any[]>();
		for (const m of models) {
			if (needle && !`${m.provider}/${m.id} ${m.name}`.toLowerCase().includes(needle)) continue;
			out.set(m.provider, [...(out.get(m.provider) ?? []), m]);
		}
		return [...out.entries()];
	}, [models, q]);
	return (
		<Popover
			width={340}
			trigger={() => (
				<button type="button" className={`select-btn ${compact ? "select-compact" : ""}`}>
					<span className={value ? "mono" : "muted"}>{current?.name ?? value ?? placeholder}</span>
					<ChevronDown size={14} />
				</button>
			)}
		>
			{close => (
				<div className="picker">
					<div className="picker-search">
						<Search size={14} />
						{/* biome-ignore lint/a11y/noAutofocus: the popover exists to type into */}
						<input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={t("모델 검색")} />
					</div>
					<div className="picker-list">
						{allowClear && (
							<button type="button" className="picker-item" onClick={() => (onPick(""), close())}>
								<span className="muted">{t("지정 안 함 (상속)")}</span>
							</button>
						)}
						{q.trim() && (q.includes("/") || q.startsWith("@")) && !models.some(m => modelKey(m) === q.trim()) && (
							<button type="button" className="picker-item" onClick={() => (onPick(q.trim()), close())}>
								<span>
									{t("직접 입력:")} <span className="mono">{q.trim()}</span>
								</span>
							</button>
						)}
						{groups.map(([provider, list]) => (
							<div key={provider}>
								<div className="picker-group">{provider}</div>
								{list.map(m => (
									<button type="button" key={modelKey(m)} className={`picker-item ${modelKey(m) === value ? "active" : ""}`} onClick={() => (onPick(modelKey(m), m), close())}>
										<span>
											{m.name}
											<small className="mono">{m.id}</small>
										</span>
										<small>{m.contextWindow ? `${fmtTokens(m.contextWindow)} ctx` : ""}</small>
									</button>
								))}
							</div>
						))}
						{!groups.length && <div className="picker-empty">{models.length ? t("일치하는 모델이 없습니다.") : t("모델 목록을 불러오는 중…")}</div>}
					</div>
				</div>
			)}
		</Popover>
	);
}

export function EffortSelect({ value, onChange, levels, allowInherit, compact }: { value?: string; onChange: (level: string) => void; levels?: string[]; allowInherit?: boolean; compact?: boolean }) {
	const list = levels?.length ? levels : [...THINKING_LEVELS];
	return (
		<Popover
			width={170}
			trigger={() => (
				<button type="button" className={`select-btn ${compact ? "select-compact" : ""}`}>
					{value ? <EffortChip level={value} /> : <span className="muted">effort</span>}
					<ChevronDown size={14} />
				</button>
			)}
		>
			{close => (
				<div className="picker-list">
					{allowInherit && (
						<button type="button" className="picker-item" onClick={() => (onChange(""), close())}>
							<span className="muted">{t("지정 안 함")}</span>
						</button>
					)}
					{list.map(l => (
						<button type="button" key={l} className={`picker-item ${l === value ? "active" : ""}`} onClick={() => (onChange(l), close())}>
							<EffortChip level={l} />
							<small>{l}</small>
						</button>
					))}
				</div>
			)}
		</Popover>
	);
}

// ── folder picker (native dialog in Electron, simple browser otherwise) ────
export function FolderPicker({ onPick, onCancel }: { onPick: (path: string) => void; onCancel: () => void }) {
	const home = useApp(s => s.hello?.home ?? "");
	const [dir, setDir] = useState<{ path: string; parent: string | null; entries: string[] } | null>(null);
	const [typed, setTyped] = useState("");
	const load = async (p: string) => {
		const r = await run<{ path: string; parent: string | null; entries: string[] }>("fs.dirs", { path: p });
		if (r) {
			setDir(r);
			setTyped(r.path);
		}
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: load once for the home directory
	useEffect(() => {
		void load(home);
	}, [home]);
	const sep = home.includes("\\") ? "\\" : "/";
	return (
		<div className="modal-backdrop">
			<div className="modal" role="dialog" aria-label={t("프로젝트 폴더 선택")}>
				<h3>{t("프로젝트 폴더 선택")}</h3>
				<form
					className="row"
					onSubmit={e => {
						e.preventDefault();
						void load(typed);
					}}
				>
					<input className="input mono grow" value={typed} onChange={e => setTyped(e.target.value)} />
					<button type="submit" className="btn">
						{t("이동")}
					</button>
				</form>
				<div className="folder-list">
					{dir?.parent && (
						<button type="button" className="folder-item" onClick={() => void load(dir.parent!)}>
							<FolderUp size={15} /> {t("상위 폴더")}
						</button>
					)}
					{dir?.entries.map(e => (
						<button type="button" key={e} className="folder-item" onClick={() => void load(`${dir.path.replace(/[/\\]$/, "")}${sep}${e}`)}>
							<Folder size={15} /> {e}
						</button>
					))}
					{dir && !dir.entries.length && <div className="picker-empty">{t("하위 폴더가 없습니다.")}</div>}
				</div>
				<div className="row end">
					<button type="button" className="btn" onClick={onCancel}>
						{t("취소")}
					</button>
					<button type="button" className="btn btn-primary" disabled={!dir} onClick={() => dir && onPick(dir.path)}>
						{t("이 폴더 선택")}
					</button>
				</div>
			</div>
		</div>
	);
}

/** A draggable border. Callers turn pointer positions into a size; double-click resets it. */
export function Resizer({ className, label, onDrag, onEnd, onReset, onNudge }: { className: string; label: string; onDrag: (clientX: number) => void; onEnd: (clientX: number) => void; onReset: () => void; onNudge: (dir: 1 | -1) => void }) {
	const [active, setActive] = useState(false);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a draggable splitter has no native element
		<div
			role="separator"
			aria-orientation="vertical"
			aria-label={label}
			tabIndex={0}
			title={t("드래그해서 크기 조절 · 더블클릭하면 기본 크기")}
			className={`resizer ${className} ${active ? "dragging" : ""}`}
			onPointerDown={e => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.currentTarget.setPointerCapture(e.pointerId);
				setActive(true);
				document.body.classList.add("resizing");
			}}
			onPointerMove={e => active && onDrag(e.clientX)}
			onPointerUp={e => {
				if (!active) return;
				setActive(false);
				document.body.classList.remove("resizing");
				onEnd(e.clientX);
			}}
			onPointerCancel={() => (setActive(false), document.body.classList.remove("resizing"))}
			onDoubleClick={onReset}
			onKeyDown={e => {
				if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
					e.preventDefault();
					onNudge(e.key === "ArrowRight" ? 1 : -1);
				} else if (e.key === "Home") onReset();
			}}
		/>
	);
}

/** omp's mark (the π with a plug), from oh-my-pi assets/icon.svg. */
export function BrandMark({ big }: { big?: boolean }) {
	return (
		<span className={`brand-mark ${big ? "big" : ""}`} aria-hidden="true">
			<svg viewBox="0 0 120 90" role="img" aria-label="omp">
				<rect x="10" y="8" width="100" height="12" rx="2" fill="#fafafa" />
				<rect x="25" y="20" width="12" height="62" rx="2" fill="#fafafa" />
				<rect x="75" y="20" width="12" height="45" rx="2" fill="#fafafa" />
				<rect x="71" y="55" width="20" height="16" rx="3" fill="#f97316" />
				<rect x="76" y="59" width="3" height="8" rx="1" fill="#0d0d0d" />
				<rect x="82" y="59" width="3" height="8" rx="1" fill="#0d0d0d" />
				<circle cx="18" cy="14" r="2" fill="#f97316" opacity="0.8" />
				<circle cx="102" cy="14" r="2" fill="#f97316" opacity="0.8" />
			</svg>
		</span>
	);
}

/** Opens the session drawer; only visible on narrow screens. */
export function NavButton() {
	const unread = useApp(s => Object.keys(s.unread).length);
	return (
		<button type="button" className="icon-btn only-narrow" aria-label={t("세션 목록")} onClick={() => setState({ nav: true })}>
			<Menu size={19} />
			{unread > 0 && <span className="unread" />}
		</button>
	);
}
