// Notifications: turns changes in a session's state into alerts.
//
// Three outlets, picked by where the user is looking:
//   - looking at that conversation   → nothing
//   - in the app, elsewhere          → an in-app toast and an unread dot
//   - app hidden or unfocused        → a system notification (and a taskbar flash on desktop)
import { messageText } from "../../shared/reduce";
import type { LiveState } from "../../shared/types";
import { call, getState, openLive, setState, toast, visibleLiveIds } from "../store";
import { t } from "./i18n";
import { native } from "./native";

export type NotifyKind = "done" | "ask" | "error" | "subagent";

export type NotifySupport = "native" | "granted" | "default" | "denied" | "unsupported";

/** Whether system notifications can be shown from this device. */
export function notifySupport(): NotifySupport {
	const n = native();
	if (n) return n.canNotify() ? "native" : "default";
	if (!("Notification" in window) || !window.isSecureContext) return "unsupported";
	return Notification.permission;
}

export async function requestNotifyPermission(): Promise<NotifySupport> {
	const n = native();
	if (n) {
		n.requestNotifications();
		// The system dialog is asynchronous; the settings screen re-reads the state on focus.
		return notifySupport();
	}
	if (!("Notification" in window) || !window.isSecureContext) return "unsupported";
	await Notification.requestPermission();
	return notifySupport();
}

let audio: AudioContext | undefined;
const TONES: Record<NotifyKind, number[]> = { done: [523, 784], ask: [660, 880], error: [330, 247], subagent: [587] };

export function beep(kind: NotifyKind): void {
	try {
		audio ??= new AudioContext();
		const ctx = audio;
		TONES[kind].forEach((freq, i) => {
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			const at = ctx.currentTime + i * 0.14;
			osc.type = "sine";
			osc.frequency.value = freq;
			gain.gain.setValueAtTime(0.0001, at);
			gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
			gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
			osc.connect(gain).connect(ctx.destination);
			osc.start(at);
			osc.stop(at + 0.24);
		});
	} catch {
		/* no audio device, or blocked until the first click */
	}
}

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const LABEL: Record<NotifyKind, string> = { done: "응답 완료", ask: "확인 필요", error: "오류", subagent: "서브에이전트" };

/** Shows one alert. `force` skips the "is the user already looking" check (the test button). */
export function fire(kind: NotifyKind, liveId: string, title: string, body: string, force = false): void {
	const s = getState();
	const p = s.prefs.notify;
	const away = document.hidden || !document.hasFocus();
	const viewing = !away && visibleLiveIds(s).includes(liveId);
	if (!force) {
		if (!viewing && liveId) setState(st => ({ unread: { ...st.unread, [liveId]: kind } }));
		if (!p.enabled || !p[kind] || viewing) return;
	}
	if (p.sound) beep(kind);
	const heading = `${t(LABEL[kind])} · ${title}`;
	if (!away && !force) {
		toast(`${heading}\n${body}`, kind === "error" ? "error" : "info");
		return;
	}
	const n = native();
	if (n) n.notify(heading, body, liveId);
	else if ("Notification" in window && window.isSecureContext && Notification.permission === "granted") {
		const note = new Notification(heading, { body, tag: `${liveId}:${kind}`, silent: true });
		note.onclick = () => {
			window.focus();
			if (liveId) openLive(liveId);
			note.close();
		};
	} else if (force) toast(`${heading}\n${body}`);
	if (s.hello?.electron) void call("app.attention").catch(() => {});
}

/** Compares a session before and after one frame and raises whatever became true. */
export function observe(before: LiveState, after: LiveState): void {
	if (after.kind !== "session") return;
	const title = after.title ?? baseName(after.cwd);
	const id = after.liveId;

	if (after.uiRequests.length > before.uiRequests.length) {
		const req = after.uiRequests[after.uiRequests.length - 1];
		fire("ask", id, title, clip(String(req.title ?? req.message ?? t("입력을 기다리고 있습니다."))));
	}
	if (before.busy && !after.busy) {
		const last = [...after.messages].reverse().find(m => m.role === "assistant");
		if (last?.errorMessage) fire("error", id, title, clip(String(last.errorMessage)));
		else if (last?.stopReason !== "aborted") fire("done", id, title, clip(last ? messageText(last).trim().replace(/\s+/g, " ") : "") || t("응답이 끝났습니다."));
	}
	if (before.phase !== "exited" && after.phase === "exited" && after.exitCode) fire("error", id, title, t("omp 프로세스가 종료되었습니다 (코드 {code}).", { code: after.exitCode }));
	for (const a of Object.values(after.subagents)) {
		const was = before.subagents[a.id]?.status;
		if ((was === "running" || was === "pending") && (a.status === "completed" || a.status === "failed"))
			fire("subagent", id, title, `${a.agent}${a.description ? ` · ${clip(a.description, 80)}` : ""} — ${a.status === "completed" ? t("완료") : t("실패")}`);
	}
}
