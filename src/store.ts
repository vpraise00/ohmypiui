// Client state: one external store fed by the bridge WebSocket.
import { useSyncExternalStore } from "react";
import { applyFrame } from "../shared/reduce";
import { observe } from "./lib/notify";
import type { Hello, LiveState, Message, Push, RemoteStatus, SavedSession } from "../shared/types";

export type View = { kind: "welcome" } | { kind: "chat" } | { kind: "activity" } | { kind: "settings"; tab: string };
export type PanelTab = "artifacts" | "agents" | "todos";

export interface SavedTranscript {
	header: any;
	title?: string;
	messages: Message[];
	model?: string;
	thinkingLevel?: string;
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
}

const DEFAULT_PREFS: Prefs = {
	theme: "system",
	accent: "ember",
	scale: "m",
	notify: { enabled: true, done: true, ask: true, error: true, subagent: false, sound: true },
};

function loadPrefs(): Prefs {
	let stored: Partial<Prefs> = {};
	try {
		stored = JSON.parse(localStorage.getItem("ompui.prefs") ?? "{}") ?? {};
	} catch {
		/* corrupted: fall back to defaults */
	}
	const legacyTheme = localStorage.getItem("ompui.theme") as Prefs["theme"] | null;
	return { ...DEFAULT_PREFS, ...(legacyTheme ? { theme: legacyTheme } : {}), ...stored, notify: { ...DEFAULT_PREFS.notify, ...stored.notify } };
}

export interface AppState {
	conn: "connecting" | "open" | "closed" | "pairing";
	hello?: Hello;
	saved: SavedSession[];
	lives: Record<string, LiveState>;
	transcripts: Record<string, SavedTranscript>;
	view: View;
	/** Selected conversation: a running process and/or a saved session file. */
	sel: { liveId?: string; path?: string };
	panel: { open: boolean; tab: PanelTab; artifactId?: string; version?: number };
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
	sel: {},
	panel: { open: false, tab: "artifacts" },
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
	state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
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
			reject(new Error("서버에 연결되어 있지 않습니다."));
			return;
		}
		const id = ++seq;
		pending.set(id, { resolve, reject });
		// The request id goes last so a parameter can never overwrite it.
		ws.send(JSON.stringify({ ...params, op, id }));
	});
}

/** Like call(), but failures become a toast instead of a rejection. */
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

function onPush(p: Push): void {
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
			setState({ lives: rest, unread, sel: state.sel.liveId === p.liveId ? { path: state.sel.path } : state.sel });
			break;
		}
		case "sessions.changed":
			void refreshSessions();
			break;
		case "remote.changed":
			setState({ remote: p.status });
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
		for (const p of pending.values()) p.reject(new Error("연결이 끊어졌습니다."));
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

/** The conversation on screen: a live process if one owns it, otherwise the file on disk. */
export function activeLive(s: AppState): LiveState | undefined {
	if (s.sel.liveId && s.lives[s.sel.liveId]) return s.lives[s.sel.liveId];
	if (s.sel.path) return liveForPath(s, s.sel.path);
	return undefined;
}

export async function openSaved(path: string): Promise<void> {
	setState(s => ({ view: { kind: "chat" }, sel: { path, liveId: liveForPath(s, path)?.liveId } }));
	if (!state.transcripts[path]) {
		const t = await run<SavedTranscript>("sessions.read", { path });
		if (t) setState(s => ({ transcripts: { ...s.transcripts, [path]: t } }));
	}
}

export function openLive(liveId: string): void {
	setState(s => ({ view: { kind: "chat" }, sel: { liveId, path: s.lives[liveId]?.sessionFile } }));
}

export async function startSession(cwd: string): Promise<string | undefined> {
	const r = await run<{ liveId: string }>("live.start", { cwd, wait: false });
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
	const r = await run<{ liveId: string }>("live.start", path ? { sessionPath: path, cwd } : { cwd });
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
	localStorage.setItem("ompui.prefs", JSON.stringify(prefs));
	localStorage.removeItem("ompui.theme");
	setState({ prefs });
}

export function markRead(liveId: string | undefined): void {
	if (!liveId || !state.unread[liveId]) return;
	const { [liveId]: _seen, ...unread } = state.unread;
	setState({ unread });
}
