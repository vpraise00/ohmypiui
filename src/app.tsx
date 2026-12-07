import { useEffect, useState } from "react";
import { Chat } from "./components/Chat";
import { Sidebar } from "./components/Sidebar";
import { connect, setState, useApp } from "./store";
import { Activity } from "./views/Activity";
import { Settings } from "./views/Settings";
import { Welcome } from "./views/Welcome";

/** Shown to a browser that has no token yet: a remote device entering the pairing code. */
function Pairing() {
	const [code, setCode] = useState("");
	const [name, setName] = useState(() => (/Android|iPhone|iPad/.test(navigator.userAgent) ? "휴대폰" : "브라우저"));
	const [error, setError] = useState<string>();
	const [busy, setBusy] = useState(false);
	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(undefined);
		try {
			const res = await fetch("/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: code.trim(), name: name.trim() || "기기" }) });
			const body = await res.json();
			if (!res.ok) throw new Error(body.error ?? "페어링에 실패했습니다.");
			localStorage.setItem("ompui.deviceToken", body.token);
			connect();
		} catch (err: any) {
			setError(String(err.message));
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="pairing">
			<form className="modal" onSubmit={submit}>
				<h2>
					<span className="brand-mark">π</span> OhmyPiUI 원격 접속
				</h2>
				<p className="muted">데스크톱 앱의 설정 › 리모트에 표시된 6자리 페어링 코드를 입력하세요.</p>
				<div className="field">
					<label htmlFor="pair-code">페어링 코드</label>
					{/* biome-ignore lint/a11y/noAutofocus: the only action on this screen */}
					<input id="pair-code" className="input pair-input num" inputMode="numeric" maxLength={6} autoFocus value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} />
				</div>
				<div className="field">
					<label htmlFor="pair-name">이 기기 이름</label>
					<input id="pair-name" className="input" value={name} maxLength={40} onChange={e => setName(e.target.value)} />
				</div>
				{error && <div className="banner banner-error">{error}</div>}
				<button type="submit" className="btn btn-primary btn-block" disabled={code.length !== 6 || busy}>
					연결
				</button>
			</form>
		</div>
	);
}

export function App() {
	const conn = useApp(s => s.conn);
	const hello = useApp(s => s.hello);
	const view = useApp(s => s.view);
	const theme = useApp(s => s.theme);
	const toasts = useApp(s => s.toasts);

	useEffect(() => {
		connect();
	}, []);

	useEffect(() => {
		const mq = matchMedia("(prefers-color-scheme: dark)");
		const apply = () => {
			document.documentElement.dataset.theme = theme === "system" ? (mq.matches ? "dark" : "light") : theme;
		};
		apply();
		mq.addEventListener("change", apply);
		return () => mq.removeEventListener("change", apply);
	}, [theme]);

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

	if (conn === "pairing") return <Pairing />;
	if (!hello) return <div className="splash">{conn === "closed" ? "서버에 다시 연결하는 중…" : "연결 중…"}</div>;

	return (
		<div className="app">
			<Sidebar />
			<main className="main">
				{conn === "closed" && <div className="banner banner-warn top-banner">서버와 연결이 끊어졌습니다. 다시 연결하는 중…</div>}
				{view.kind === "welcome" && <Welcome />}
				{view.kind === "chat" && <Chat />}
				{view.kind === "activity" && <Activity />}
				{view.kind === "settings" && hello.role === "local" && <Settings tab={view.tab} />}
			</main>
			<div className="toasts" aria-live="polite">
				{toasts.map(t => (
					<div key={t.id} className={`toast toast-${t.level}`}>
						{t.text}
					</div>
				))}
			</div>
		</div>
	);
}
