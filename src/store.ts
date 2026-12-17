// Client state: one external store fed by the bridge WebSocket.
import { useSyncExternalStore } from "react";
import { applyFrame } from "../shared/reduce";
import { type LangPref, setLang, t } from "./lib/i18n";
import { observe } from "./lib/notify";
import type { Hello, LiveState, Message, Push, RemoteStatus, SavedSession, LibraryArtifact, TerminalInfo } from "../shared/types";

export type View = { kind: "welcome" } | { kind: "chat" } | { kind: "activity" } | { kind: "usage" } | { kind: "artifacts" } | { kind: "plugins" } | { kind: "settings"; tab: string };
export type PanelTab = "artifacts" | "agents" | "todos" | "browser" | "terminal";

export interface SavedTranscript {
	header: any;
	title?: string;
	messages: Message[];
	model?: string;
	thinkingLevel?: string;
	omitted?: number;
}

export interface Toast {
	id: number;
	level: "info" | "error";
	text: string;
}

export const ACCENTS = [
	{ id: "ember", label: "엠버", swatch: "#d14a28" },
	{ id: "blue", label: "블루", swatch: "#2563c9" },
	{ id: "green", label: "그린", swatch: "#2f7d4f" },
	{ id: "violet", label: "바이올렛", swatch: "#6d4fd0" },
	{ id: "rose", label: "로즈", swatch: "#c8336b" },
	{ id: "slate", label: "슬레이트", swatch: "#3f4753" },
] as const;

/** Per-device preferences, kept in this browser's storage (a paired phone has its own). */
export interface Prefs {
	theme: "system" | "light" | "dark";
	accent: (typeof ACCENTS)[number]["id"];
	scale: "s" | "m" | "l";
	notify: { enabled: boolean; done: boolean; ask: boolean; error: boolean; subagent: boolean; sound: boolean };
	/** Panel sizes set by dragging their edges (px); 0 means the built-in default. */
	sidebarW: number;
	panelW: number;
	artifactW: number;
	/** Share of the width the left pane takes in split view. */
	split: number;
	/** Three or four panes as a grid of two columns, instead of one row. */
	grid: boolean;
	/** Which session sources the sidebar lists ("" = all). */
	source: string;
	/** Interface language; "auto" follows the browser. */
	lang: LangPref;
}

export type Sel = { liveId?: string; path?: string };
export const MAX_PANES = 4;

const DEFAULT_PREFS: Prefs = {
	theme: "system",
	accent: "ember",
	scale: "m",
	notify: { enabled: true, done: true, ask: true, error: true, subagent: false, sound: true },
	sidebarW: 0,
	panelW: 0,
	artifactW: 0,
	split: 0.5,
	grid: false,
	source: "",
	lang: "auto",
};

function loadPrefs(): Prefs {
	let stored: Partial<Prefs> = {};
	try {
		stored = JSON.parse(localStorage.getItem("ompui.prefs") ?? "{}") ?? {};
	} catch {
		/* corrupted: fall back to defaults */
	}
	const legacyTheme = localStorage.getItem("ompui.theme") as Prefs["theme"] | null;
	// Installations from before languages existed were Korean-only: keep them that way.
	const hadPrefs = localStorage.getItem("ompui.prefs") !== null;
	const prefs = { ...DEFAULT_PREFS, ...(hadPrefs ? { lang: "ko" as const } : {}), ...(legacyTheme ? { theme: legacyTheme } : {}), ...stored, notify: { ...DEFAULT_PREFS.notify, ...stored.notify } };
	setLang(prefs.lang);
	return prefs;
}

export interface AppState {
	conn: "connecting" | "open" | "closed" | "pairing";
	hello?: Hello;
	saved: SavedSession[];
	/** The artifact library; undefined until first loaded. */
	library?: LibraryArtifact[];
	lives: Record<string, LiveState>;
	transcripts: Record<string, SavedTranscript>;
	view: View;
	/** Conversations on screen side by side; `sel` always mirrors panes[focus]. */
	panes: Sel[];
	focus: number;
	/** Selected conversation: a running process and/or a saved session file. */
	sel: Sel;
	panel: { open: boolean; tab: PanelTab; artifactId?: string; version?: number };
	/** Shells open in the terminal panel, and the one on screen. */
	terms: TerminalInfo[];
	termId?: string;
	/** Pages open in the agent's browser. */
	browserPages: number;
	models: any[];
	remote?: RemoteStatus;
	toasts: Toast[];
	prefs: Prefs;
	/** Sessions with something new since the user last looked at them. */
	unread: Record<string, string>;
	/** Narrow screens: whether the session drawer is open. */
	nav: boolean;
}

let state: AppState = {
	conn: "connecting",
	saved: [],
	lives: {},
	transcripts: {},
	view: { kind: "welcome" },
	panes: [{}],
	focus: 0,
	sel: {},
	panel: { open: false, tab: "artifacts" },
	terms: [],
	browserPages: 0,
	models: [],
	toasts: [],
	prefs: loadPrefs(),
	unread: {},
	nav: false,
};

const listeners = new Set<() => void>();
let scheduled = false;
function notify(): void {
	if (scheduled) return;
	scheduled = true;
	// Streaming deltas arrive far faster than the screen refreshes; coalesce per frame.
	requestAnimationFrame(() => {
		scheduled = false;
		for (const l of listeners) l();
	});
}

export function getState(): AppState {
	return state;
}
export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
	const p = typeof patch === "function" ? patch(state) : patch;
	const next = { ...state, ...p };
	// One invariant instead of many call sites: the selection is the focused pane.
	if (p.panes || p.focus !== undefined) {
		if (!next.panes.length) next.panes = [{}];
		next.focus = Math.min(Math.max(0, next.focus), next.panes.length - 1);
		next.sel = next.panes[next.focus];
	} else if (p.sel) next.panes = next.panes.map((x, i) => (i === next.focus ? next.sel : x));
	state = next;
	notify();
}
export function useApp<T>(selector: (s: AppState) => T): T {
	return useSyncExternalStore(
		cb => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
		() => selector(state),
	);
}

let toastSeq = 0;
export function toast(text: string, level: "info" | "error" = "info"): void {
	const id = ++toastSeq;
	// Messages from the bridge server arrive in Korean; known ones are shown in the interface language.
	text = t(text);
	setState(s => ({ toasts: [...s.toasts, { id, level, text }] }));
	setTimeout(() => setState(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), level === "error" ? 7000 : 3200);
}

// ── WebSocket ──────────────────────────────────────────────────────────────
let ws: WebSocket | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

function tokenFromLocation(): string | null {
	const url = new URL(location.href);
	const t = url.searchParams.get("token");
	if (t) {
		sessionStorage.setItem("ompui.token", t);
		url.searchParams.delete("token");
		history.replaceState(null, "", url.toString());
		return t;
	}
	return sessionStorage.getItem("ompui.token") ?? localStorage.getItem("ompui.deviceToken");
}

export function call<T = any>(op: string, params: Record<string, any> = {}): Promise<T> {
	return new Promise((resolve, reject) => {
		if (!ws || ws.readyState !== WebSocket.OPEN) {
			reject(new Error(t("서버에 연결되어 있지 않습니다.")));
			return;
		}
		const id = ++seq;
		pending.set(id, { resolve, reject });
		// The request id goes last so a parameter can never overwrite it.
		ws.send(JSON.stringify({ ...params, op, id }));
	});
}

/** Like call(), but failures become a toast instead of a rejection. */
export async function loadLibrary(): Promise<void> {
	try {
		setState({ library: (await call<{ items: LibraryArtifact[] }>("artifacts.list")).items });
	} catch {
		/* an older server: no library */
	}
}

export async function run<T = any>(op: string, params: Record<string, any> = {}): Promise<T | undefined> {
	try {
		return await call<T>(op, params);
	} catch (err: any) {
		toast(String(err?.message ?? err), "error");
		return undefined;
	}
}

export const rpc = (liveId: string, cmd: { type: string; [k: string]: any }) => call("live.rpc", { liveId, cmd });
export const runRpc = (liveId: string, cmd: { type: string; [k: string]: any }) => run("live.rpc", { liveId, cmd });

/** Extra listeners for pushes the store itself does not keep (terminal output). */
export const pushListeners = new Set<(p: Push) => void>();

function onPush(p: Push): void {
	for (const fn of pushListeners) fn(p);
	switch (p.ev) {
		case "live": {
			const cur = state.lives[p.liveId];
			if (!cur) return;
			const next = applyFrame({ ...cur }, p.frame);
			setState({ lives: { ...state.lives, [p.liveId]: next } });
			observe(cur, next);
			break;
		}
		case "live.added":
			setState({ lives: { ...state.lives, [p.live.liveId]: p.live } });
			break;
		case "live.removed": {
			const { [p.liveId]: _gone, ...rest } = state.lives;
			const { [p.liveId]: _read, ...unread } = state.unread;
			setState({ lives: rest, unread, panes: state.panes.map(x => (x.liveId === p.liveId ? { path: x.path } : x)) });
			break;
		}
		case "sessions.changed":
			void refreshSessions();
			break;
		case "artifacts.changed":
			void loadLibrary();
			break;
		case "remote.changed":
			setState({ remote: p.status });
			break;
		case "browser.targets":
			if (state.browserPages !== p.targets.length) setState({ browserPages: p.targets.length });
			break;
		case "update":
			if (state.hello) setState({ hello: { ...state.hello, update: p.update } });
			break;
		case "hello.changed":
			setState({ hello: p.hello });
			break;
	}
}

export async function refreshSessions(): Promise<void> {
	const r = await run<{ saved: SavedSession[] }>("sessions.list");
	if (r) setState({ saved: r.saved });
}

export function connect(): void {
	const token = tokenFromLocation();
	if (!token) {
		setState({ conn: "pairing" });
		return;
	}
	setState({ conn: "connecting" });
	const proto = location.protocol === "https:" ? "wss" : "ws";
	const sock = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
	ws = sock;
	let opened = false;
	sock.onopen = async () => {
		opened = true;
		try {
			const hello = await call<Hello>("hello");
			const [{ lives }, { saved }] = await Promise.all([call<{ lives: LiveState[] }>("live.list"), call<{ saved: SavedSession[] }>("sessions.list")]);
			setState({ conn: "open", hello, saved, lives: Object.fromEntries(lives.map(l => [l.liveId, l])) });
			if (hello.role === "local") void call<RemoteStatus>("remote.status").then(remote => setState({ remote }));
		} catch (err: any) {
			toast(String(err?.message ?? err), "error");
		}
	};
	sock.onmessage = e => {
		const m = JSON.parse(e.data);
		if (m.id) {
			const p = pending.get(m.id);
			if (!p) return;
			pending.delete(m.id);
			if (m.ok) p.resolve(m.data);
			else p.reject(new Error(m.error));
		} else onPush(m);
	};
	sock.onclose = () => {
		for (const p of pending.values()) p.reject(new Error(t("연결이 끊어졌습니다.")));
		pending.clear();
		if (!opened) {
			// Rejected token: a paired device was revoked or the app restarted.
			sessionStorage.removeItem("ompui.token");
			localStorage.removeItem("ompui.deviceToken");
			setState({ conn: "pairing" });
			return;
		}
		setState({ conn: "closed" });
		setTimeout(connect, 1500);
	};
}

// ── selection helpers ──────────────────────────────────────────────────────
export function liveForPath(s: AppState, path: string): LiveState | undefined {
	return Object.values(s.lives).find(l => l.kind === "session" && l.phase !== "exited" && l.sessionFile === path);
}

/** A pane's conversation: a live process if one owns it, otherwise the file on disk. */
export function paneLive(s: AppState, sel: Sel | undefined): LiveState | undefined {
	if (sel?.liveId && s.lives[sel.liveId]) return s.lives[sel.liveId];
	if (sel?.path) return liveForPath(s, sel.path);
	return undefined;
}
export const activeLive = (s: AppState): LiveState | undefined => paneLive(s, s.sel);

/** Sessions currently on screen (every pane of the chat view). */
export function visibleLiveIds(s: AppState): string[] {
	if (s.view.kind !== "chat") return [];
	return s.panes.map(p => paneLive(s, p)?.liveId).filter((x): x is string => !!x);
}

const samePane = (a: Sel, b: Sel) => (!!a.liveId && a.liveId === b.liveId) || (!!a.path && a.path === b.path);

/** Shows a conversation in the focused pane, or just focuses the pane that already has it. */
function show(sel: Sel, inSplit = false): void {
	setState(s => {
		const at = s.panes.findIndex(p => samePane(p, sel));
		if (at >= 0) return { view: { kind: "chat" }, focus: at, panes: s.panes.map((p, i) => (i === at ? sel : p)) };
		if (inSplit && s.view.kind === "chat" && (s.sel.liveId || s.sel.path)) {
			// A free place first; when all are taken, the pane after the focused one gives way.
			const other = s.panes.length < MAX_PANES ? s.panes.length : (s.focus + 1) % s.panes.length;
			const panes = [...s.panes];
			panes[other] = sel;
			return { view: { kind: "chat" }, panes, focus: other };
		}
		return { view: { kind: "chat" }, sel };
	});
}

async function loadTranscript(path: string): Promise<void> {
	if (state.transcripts[path]) return;
	const t = await run<SavedTranscript>("sessions.read", { path });
	if (t) setState(s => ({ transcripts: { ...s.transcripts, [path]: t } }));
}

export async function openSaved(path: string, inSplit = false): Promise<void> {
	show({ path, liveId: liveForPath(state, path)?.liveId }, inSplit);
	await loadTranscript(path);
}

export function openLive(liveId: string, inSplit = false): void {
	show({ liveId, path: state.lives[liveId]?.sessionFile }, inSplit);
}

/** The session being dragged from the sidebar or a pane's title: a drop only says where. */
let dragged: Sel | undefined;
export const setDragged = (sel: Sel | undefined): void => void (dragged = sel);
export const getDragged = (): Sel | undefined => dragged;

/** Whether a dragged session can get a pane of its own beside the others (it has one already, or one is free). */
export const canInsertPane = (s: AppState, sel: Sel): boolean => s.panes.length < MAX_PANES || s.panes.some(p => samePane(p, sel));

/**
 * Puts a conversation where it was dropped: into pane `target`, or into a new pane before or after
 * it. One that is on screen already moves there instead of showing twice.
 */
export function placePane(sel: Sel, target: number, where: "replace" | "before" | "after"): void {
	const full: Sel = sel.liveId ? { liveId: sel.liveId, path: state.lives[sel.liveId]?.sessionFile } : { path: sel.path, liveId: sel.path ? liveForPath(state, sel.path)?.liveId : undefined };
	if (!full.liveId && !full.path) return;
	setState(s => {
		const panes = [...s.panes];
		const from = panes.findIndex(p => samePane(p, full));
		if (target < 0 || target >= panes.length) return {};
		if (where === "replace") {
			// Dropped on another pane while on screen: the two trade places.
			if (from >= 0 && from !== target) [panes[from], panes[target]] = [panes[target], panes[from]];
			else panes[target] = full;
			return { view: { kind: "chat" }, panes, focus: target };
		}
		let at = where === "before" ? target : target + 1;
		if (from >= 0) {
			panes.splice(from, 1);
			if (from < at) at--;
		} else if (panes.length >= MAX_PANES) return {};
		panes.splice(at, 0, full);
		return { view: { kind: "chat" }, panes, focus: at };
	});
	if (full.path) void loadTranscript(full.path);
}

export function focusPane(index: number): void {
	if (state.focus !== index && index < state.panes.length) setState({ focus: index });
}

/** Adds an empty pane beside the current one. */
export function splitPane(): void {
	if (state.panes.length >= MAX_PANES) return;
	setState(s => ({ panes: [...s.panes, {}], focus: s.panes.length }));
}

export function closePane(index: number): void {
	setState(s => {
		const panes = s.panes.filter((_, i) => i !== index);
		return { panes: panes.length ? panes : [{}], focus: Math.min(s.focus > index ? s.focus - 1 : s.focus, Math.max(0, panes.length - 1)) };
	});
}

export async function startSession(cwd: string, env?: string): Promise<string | undefined> {
	const r = await run<{ liveId: string }>("live.start", { cwd, env, wait: false });
	if (!r) return undefined;
	setState({ view: { kind: "chat" }, sel: { liveId: r.liveId } });
	return r.liveId;
}

/** Makes sure the selected conversation has a running omp process, resuming from disk if needed. */
export async function ensureLive(): Promise<string | undefined> {
	const live = activeLive(state);
	if (live && live.phase !== "exited") return live.liveId;
	const path = live?.sessionFile ?? state.sel.path;
	const cwd = live?.cwd ?? (path ? state.transcripts[path]?.header?.cwd : undefined);
	if (!path && !cwd) return undefined;
	// Not waited for here: large sessions take a while to load, and the composer polls for readiness.
	const r = await run<{ liveId: string }>("live.start", path ? { sessionPath: path, cwd, wait: false } : { cwd, wait: false });
	if (!r) return undefined;
	setState({ sel: { liveId: r.liveId, path } });
	return r.liveId;
}

export async function loadModels(force = false): Promise<any[]> {
	if (state.models.length && !force) return state.models;
	const live = activeLive(state);
	const r =
		live && live.phase === "ready" && state.hello?.role !== "local"
			? await run<{ models: any[] }>("live.rpc", { liveId: live.liveId, cmd: { type: "get_available_models" } })
			: await run<{ models: any[] }>("util.rpc", { cmd: { type: "get_available_models" } });
	if (r?.models) setState({ models: r.models });
	return r?.models ?? [];
}

export function setPrefs(patch: Partial<Prefs>): void {
	const prefs = { ...state.prefs, ...patch };
	if (Object.keys(patch).every(k => (state.prefs as any)[k] === (patch as any)[k])) return;
	localStorage.setItem("ompui.prefs", JSON.stringify(prefs));
	if (patch.lang) setLang(prefs.lang);
	localStorage.removeItem("ompui.theme");
	setState({ prefs });
}

export function markRead(liveId: string | undefined): void {
	if (!liveId || !state.unread[liveId]) return;
	const { [liveId]: _seen, ...unread } = state.unread;
	setState({ unread });
}
