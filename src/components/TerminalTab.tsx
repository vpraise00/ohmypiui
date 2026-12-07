// The terminal panel: real shells on this PC (or in a WSL distro), one per tab.
// Loaded on demand, so the terminal emulator is not part of the first paint.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { ChevronDown, Plus, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { LiveState, Push, TerminalInfo } from "../../shared/types";
import { t } from "../lib/i18n";
import { call, getState, pushListeners, run, setState, toast, useApp } from "../store";
import { Popover } from "./common";

interface Slot {
	term: XTerm;
	fit: FitAddon;
	el: HTMLDivElement;
	/** The emulator measures its font when opened, so that waits until its element is on screen. */
	opened: boolean;
	/** Output pushed before the saved screen arrived is already part of that screen. */
	ready: boolean;
	cols: number;
	rows: number;
}

// Terminal emulators outlive the panel: switching tabs or closing the panel keeps the screen.
const slots = new Map<string, Slot>();

const LIGHT = { background: "#ffffff", foreground: "#1f2328", cursor: "#1f2328", selectionBackground: "#b6d7ff", black: "#1f2328", red: "#cf222e", green: "#116329", yellow: "#7d4e00", blue: "#0969da", magenta: "#8250df", cyan: "#1b7c83", white: "#6e7781", brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#1a7f37", brightYellow: "#633c01", brightBlue: "#218bff", brightMagenta: "#a475f9", brightCyan: "#3192aa", brightWhite: "#8c959f" };
const DARK = { background: "#16171a", foreground: "#e6e6e6", cursor: "#e6e6e6", selectionBackground: "#3a4a63", black: "#16171a", red: "#ff7b72", green: "#56d364", yellow: "#e3b341", blue: "#79c0ff", magenta: "#d2a8ff", cyan: "#76e3ea", white: "#c9d1d9", brightBlack: "#8b949e", brightRed: "#ffa198", brightGreen: "#7ee787", brightYellow: "#f2cc60", brightBlue: "#a5d6ff", brightMagenta: "#e2c5ff", brightCyan: "#b3f0ff", brightWhite: "#ffffff" };
const isDark = () => {
	const pinned = document.documentElement.getAttribute("data-theme");
	return pinned ? pinned === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
};

function slotFor(id: string): Slot {
	const had = slots.get(id);
	if (had) return had;
	const el = document.createElement("div");
	el.className = "term-screen";
	const term = new XTerm({ fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, "D2Coding", "Malgun Gothic", monospace', fontSize: 13, lineHeight: 1.15, cursorBlink: true, scrollback: 8000, allowProposedApi: false, theme: isDark() ? DARK : LIGHT });
	const fit = new FitAddon();
	term.loadAddon(fit);
	const slot: Slot = { term, fit, el, opened: false, ready: false, cols: 0, rows: 0 };
	slots.set(id, slot);
	term.onData(data => void call("term.write", { term: id, data }).catch(() => {}));
	// Ctrl+C copies when text is selected, Ctrl+V pastes; otherwise keys go to the shell.
	term.attachCustomKeyEventHandler(e => {
		if (e.type !== "keydown" || !(e.ctrlKey || e.metaKey) || e.altKey) return true;
		const k = e.key.toLowerCase();
		if (k === "c" && term.hasSelection()) {
			void navigator.clipboard.writeText(term.getSelection());
			term.clearSelection();
			return false;
		}
		return k !== "v";
	});
	void call<{ buffer: string; exited?: number }>("term.attach", { term: id })
		.then(r => {
			if (r.buffer) term.write(r.buffer);
			if (r.exited != null) term.write(`\r\n\x1b[2m[${t("셸이 끝났습니다 (코드 {code}).", { code: r.exited })}]\x1b[0m\r\n`);
		})
		.catch(() => {})
		.finally(() => {
			slot.ready = true;
		});
	return slot;
}

function drop(id: string): void {
	const s = slots.get(id);
	if (!s) return;
	slots.delete(id);
	s.term.dispose();
	s.el.remove();
}

pushListeners.add((p: Push) => {
	if (p.ev === "term.data") {
		const s = slots.get(p.term);
		if (s?.ready) s.term.write(p.data);
	} else if (p.ev === "term.exit") {
		setState(s => ({ terms: s.terms.map(x => (x.id === p.term ? { ...x, exited: p.code } : x)) }));
		const s = slots.get(p.term);
		if (s?.ready) s.term.write(`\r\n\x1b[2m[${t("셸이 끝났습니다 (코드 {code}).", { code: p.code })}]\x1b[0m\r\n`);
	}
});

async function open(live: LiveState | undefined, shell?: string): Promise<void> {
	const s = getState();
	const saved = s.sel.path ? s.saved.find(x => x.path === s.sel.path) : undefined;
	const info = await run<TerminalInfo>("term.open", { liveId: live?.liveId, cwd: live ? undefined : saved?.cwd, shell });
	if (info) setState(x => ({ terms: [...x.terms, info], termId: info.id }));
}

function close(id: string): void {
	void call("term.close", { term: id }).catch(() => {});
	drop(id);
	setState(s => {
		const terms = s.terms.filter(x => x.id !== id);
		return { terms, termId: s.termId === id ? terms[terms.length - 1]?.id : s.termId };
	});
}

export default function TerminalTab({ live }: { live?: LiveState }) {
	const terms = useApp(s => s.terms);
	const termId = useApp(s => s.termId);
	const shells = useApp(s => s.hello?.shells ?? []);
	const theme = useApp(s => s.prefs.theme);
	const host = useRef<HTMLDivElement>(null);
	const current = terms.find(x => x.id === termId) ?? terms[terms.length - 1];
	const opening = useRef(false);

	// The first visit picks up shells still running from before a reload, or opens one in the
	// conversation's folder.
	useEffect(() => {
		if (terms.length || opening.current) return;
		opening.current = true;
		void call<{ terminals: TerminalInfo[] }>("term.list")
			.then(r => (r.terminals.length ? setState({ terms: r.terminals, termId: r.terminals[r.terminals.length - 1].id }) : open(live)))
			.catch(() => {})
			.finally(() => {
				opening.current = false;
			});
	}, [terms.length, live]);

	useEffect(() => {
		const box = host.current;
		if (!box || !current) return;
		const slot = slotFor(current.id);
		box.replaceChildren(slot.el);
		if (!slot.opened) {
			slot.opened = true;
			slot.term.open(slot.el);
		}
		const fit = () => {
			if (!box.clientWidth || !box.clientHeight) return;
			try {
				slot.fit.fit();
			} catch {
				return;
			}
			if (slot.term.cols !== slot.cols || slot.term.rows !== slot.rows) {
				slot.cols = slot.term.cols;
				slot.rows = slot.term.rows;
				void call("term.resize", { term: current.id, cols: slot.cols, rows: slot.rows }).catch(() => {});
			}
		};
		fit();
		slot.term.focus();
		const ro = new ResizeObserver(fit);
		ro.observe(box);
		return () => ro.disconnect();
	}, [current?.id]);

	useEffect(() => {
		const apply = () => {
			for (const s of slots.values()) s.term.options.theme = isDark() ? DARK : LIGHT;
		};
		apply();
		const mq = window.matchMedia("(prefers-color-scheme: dark)");
		mq.addEventListener("change", apply);
		return () => mq.removeEventListener("change", apply);
	}, [theme]);

	return (
		<div className="term">
			<div className="term-tabs">
				{terms.map(x => (
					<div key={x.id} className={`term-tab ${x.id === current?.id ? "on" : ""} ${x.exited != null ? "ended" : ""}`}>
						<button type="button" onClick={() => setState({ termId: x.id })} title={x.cwd}>
							{x.title}
						</button>
						<button type="button" className="term-x" aria-label={t("터미널 닫기")} onClick={() => close(x.id)}>
							<X size={12} />
						</button>
					</div>
				))}
				<button type="button" className="icon-btn" title={t("새 터미널")} aria-label={t("새 터미널")} onClick={() => void open(live)}>
					<Plus size={15} />
				</button>
				{shells.length > 1 && (
					<Popover
						align="right"
						width={220}
						trigger={() => (
							<button type="button" className="icon-btn" title={t("셸 고르기")} aria-label={t("셸 고르기")}>
								<ChevronDown size={14} />
							</button>
						)}
					>
						{done => (
							<div className="picker">
								{shells.map(sh => (
									<button type="button" key={sh.id} className="picker-item" onClick={() => (done(), void open(live, sh.id))}>
										<span>{sh.label}</span>
									</button>
								))}
							</div>
						)}
					</Popover>
				)}
			</div>
			<div className="term-host" ref={host} onContextMenu={e => {
				// Right click pastes, as in Windows Terminal.
				const slot = current && slots.get(current.id);
				if (!slot) return;
				e.preventDefault();
				if (slot.term.hasSelection()) {
					void navigator.clipboard.writeText(slot.term.getSelection());
					slot.term.clearSelection();
				} else void navigator.clipboard.readText().then(text => text && slot.term.paste(text)).catch(() => toast(t("클립보드를 읽을 수 없습니다."), "error"));
			}} />
		</div>
	);
}

