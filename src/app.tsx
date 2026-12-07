import { useEffect, useState } from "react";
import { Chat } from "./components/Chat";
import { BrandMark, NavButton } from "./components/common";
import { Sidebar } from "./components/Sidebar";
import { t } from "./lib/i18n";
import { native } from "./lib/native";
import { connect, getState, markRead, openLive, setState, useApp, visibleLiveIds } from "./store";
import { Activity } from "./views/Activity";
import { Settings } from "./views/Settings";
import { Artifacts } from "./views/Artifacts";
import { Plugins } from "./views/Plugins";
import { Usage } from "./views/Usage";
import { Welcome } from "./views/Welcome";

/** Shown to a browser that has no token yet: a remote device entering the pairing code. */
function Pairing() {
	const [code, setCode] = useState("");
	const [name, setName] = useState(() => (/Android|iPhone|iPad/.test(navigator.userAgent) ? t("휴대폰") : t("브라우저")));
	const [error, setError] = useState<string>();
	const [busy, setBusy] = useState(false);
	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(undefined);
		try {
			const res = await fetch("/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: code.trim(), name: name.trim() || t("기기") }) });
			const body = await res.json();
			if (!res.ok) throw new Error(body.error ?? "페어링에 실패했습니다.");
			localStorage.setItem("ompui.deviceToken", body.token);
			connect();
		} catch (err: any) {
			// Server messages arrive in Korean; known ones are shown in the interface language.
			setError(t(String(err.message)));
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="pairing">
			<form className="modal" onSubmit={submit}>
				<h2>
					<BrandMark /> {t("OhmyPiUI 원격 접속")}
				</h2>
				<p className="muted">{t("데스크톱 앱의 설정 › 리모트에 표시된 6자리 페어링 코드를 입력하세요.")}</p>
				<div className="field">
					<label htmlFor="pair-code">{t("페어링 코드")}</label>
					{/* biome-ignore lint/a11y/noAutofocus: the only action on this screen */}
					<input id="pair-code" className="input pair-input num" inputMode="numeric" maxLength={6} autoFocus value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} />
				</div>
				<div className="field">
					<label htmlFor="pair-name">{t("이 기기 이름")}</label>
					<input id="pair-name" className="input" value={name} maxLength={40} onChange={e => setName(e.target.value)} />
				</div>
				{error && <div className="banner banner-error">{error}</div>}
				<button type="submit" className="btn btn-primary btn-block" disabled={code.length !== 6 || busy}>
					{t("연결")}
				</button>
			</form>
		</div>
	);
}

type Desktop = { titlebar?: boolean; setTitleBar?: (color: string, symbol: string) => void };
const desktop = (): Desktop | undefined => (window as unknown as { ompDesktop?: Desktop }).ompDesktop;

/** #rgb / #rrggbb as the browser computed it, for the native window buttons. */
function hex(v: string, fallback: string): string {
	const s = v.trim();
	if (/^#[0-9a-f]{6}$/i.test(s)) return s;
	if (/^#[0-9a-f]{3}$/i.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
	return fallback;
}

/** The desktop window's own top strip (shown only where the shell hides the system title bar). */
function TitleBar({ label }: { label?: string }) {
	return (
		<div className="titlebar">
			<span className="titlebar-brand">
				<BrandMark /> OhmyPiUI
			</span>
			{label && <span className="titlebar-label">{label}</span>}
		</div>
	);
}

export function App() {
	const conn = useApp(s => s.conn);
	const hello = useApp(s => s.hello);
	const view = useApp(s => s.view);
	const prefs = useApp(s => s.prefs);
	const toasts = useApp(s => s.toasts);
	const nav = useApp(s => s.nav);
	const unreadCount = useApp(s => Object.keys(s.unread).length);
	const viewing = useApp(s => visibleLiveIds(s).join(","));
	const liveTitle = useApp(s => (s.sel.liveId ? s.lives[s.sel.liveId]?.title : undefined));

	useEffect(() => {
		connect();
	}, []);

	useEffect(() => {
		const mq = matchMedia("(prefers-color-scheme: dark)");
		const apply = () => {
			const root = document.documentElement;
			const dark = prefs.theme === "system" ? mq.matches : prefs.theme === "dark";
			root.dataset.theme = dark ? "dark" : "light";
			root.dataset.accent = prefs.accent;
			root.style.setProperty("--zoom", prefs.scale === "s" ? "0.93" : prefs.scale === "l" ? "1.1" : "1");
			// Browser chrome and the Android status bar follow the page background.
			const bg = getComputedStyle(root).getPropertyValue("--surface").trim() || (dark ? "#242320" : "#ffffff");
			document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
			native()?.setBars(dark, bg);
			if (desktop()?.titlebar) {
				root.dataset.shell = "desktop";
				const css = getComputedStyle(root);
				desktop()?.setTitleBar?.(hex(css.getPropertyValue("--bg"), dark ? "#1b1a18" : "#f6f5f2"), hex(css.getPropertyValue("--text"), dark ? "#ecebe6" : "#1f1e1c"));
			}
		};
		apply();
		// The Android shell hands over its key a moment after load; colour its bars then too.
		const late = setTimeout(apply, 800);
		mq.addEventListener("change", apply);
		return () => {
			clearTimeout(late);
			mq.removeEventListener("change", apply);
		};
	}, [prefs.theme, prefs.accent, prefs.scale]);

	// Panel widths the user dragged; unset means the stylesheet default.
	useEffect(() => {
		const root = document.documentElement.style;
		for (const [name, v] of [["--sidebar-w", prefs.sidebarW], ["--panel-w", prefs.panelW], ["--artifact-w", prefs.artifactW]] as const) {
			if (v) root.setProperty(name, `${v}px`);
			else root.removeProperty(name);
		}
	}, [prefs.sidebarW, prefs.panelW, prefs.artifactW]);

	// Unread markers clear when the conversation is actually on screen.
	useEffect(() => {
		const seen = () => {
			if (!document.hidden && document.hasFocus()) for (const id of viewing.split(",")) markRead(id || undefined);
		};
		seen();
		window.addEventListener("focus", seen);
		document.addEventListener("visibilitychange", seen);
		return () => {
			window.removeEventListener("focus", seen);
			document.removeEventListener("visibilitychange", seen);
		};
	}, [viewing, unreadCount]);

	useEffect(() => {
		document.title = unreadCount ? `(${unreadCount}) OhmyPiUI` : "OhmyPiUI";
	}, [unreadCount]);

	// Hooks for the Android shell: opening a session from a notification, and the back key.
	useEffect(() => {
		const w = window as any;
		w.__ompOpen = (liveId: string) => getState().lives[liveId] && openLive(liveId);
		w.__ompBack = () => {
			const s = getState();
			if (s.nav) setState({ nav: false });
			else if (s.panel.open) setState({ panel: { ...s.panel, open: false } });
			else if (s.view.kind !== "chat" && s.view.kind !== "welcome") setState({ view: s.sel.liveId || s.sel.path ? { kind: "chat" } : { kind: "welcome" } });
			else if (window.matchMedia("(max-width: 640px)").matches) setState({ nav: true });
			else return false;
			return true;
		};
	}, []);

	// Picking anything in the drawer closes it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reacts to navigation only
	useEffect(() => {
		if (getState().nav) setState({ nav: false });
	}, [view, viewing]);

	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey)) return;
			if (e.key === "n") {
				e.preventDefault();
				setState({ view: { kind: "welcome" }, sel: {} });
			} else if (e.key === "k") {
				e.preventDefault();
				document.getElementById("session-search")?.focus();
			} else if (e.key === ",") {
				e.preventDefault();
				setState({ view: { kind: "settings", tab: "general" } });
			}
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, []);

	// Text is looked up while rendering, so a language change redraws everything from scratch.
	if (conn === "pairing") return <Pairing key={prefs.lang} />;
	if (!hello)
		return (
			<>
				<TitleBar />
				<div className="splash">{conn === "closed" ? t("서버에 다시 연결하는 중…") : t("연결 중…")}</div>
			</>
		);
	const barLabel = view.kind === "settings" ? t("설정") : view.kind === "activity" ? t("활동") : view.kind === "usage" ? t("사용량") : view.kind === "artifacts" ? t("아티팩트") : view.kind === "plugins" ? t("플러그인") : view.kind === "chat" ? liveTitle : undefined;

	return (
		<div key={prefs.lang} className={`app ${nav ? "nav-open" : ""}`}>
			<TitleBar label={barLabel} />
			<Sidebar />
			<button type="button" className="scrim" aria-label={t("메뉴 닫기")} onClick={() => setState({ nav: false })} />
			<main className="main">
				{view.kind !== "chat" && (
					<div className="mobile-bar">
						<NavButton />
						<span>{view.kind === "settings" ? t("설정") : view.kind === "activity" ? t("활동") : view.kind === "usage" ? t("사용량") : view.kind === "artifacts" ? t("아티팩트") : view.kind === "plugins" ? t("플러그인") : "OhmyPiUI"}</span>
					</div>
				)}
				{conn === "closed" && <div className="banner banner-warn top-banner">{t("서버와 연결이 끊어졌습니다. 다시 연결하는 중…")}</div>}
				{view.kind === "welcome" && <Welcome />}
				{view.kind === "chat" && <Chat />}
				{view.kind === "activity" && <Activity />}
				{view.kind === "usage" && <Usage />}
				{view.kind === "artifacts" && <Artifacts />}
				{view.kind === "plugins" && <Plugins />}
				{view.kind === "settings" && <Settings tab={view.tab} />}
			</main>
			<div className="toasts" aria-live="polite">
				{toasts.map(x => (
					<div key={x.id} className={`toast toast-${x.level}`}>
						{x.text}
					</div>
				))}
			</div>
		</div>
	);
}
