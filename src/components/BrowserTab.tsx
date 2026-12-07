// The Browser panel: the pages the agent's browser has open, as it sees them, pointer included.
import { ArrowLeft, Globe, MousePointerClick, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BrowserFrame, BrowserTarget, Push } from "../../shared/types";
import { t } from "../lib/i18n";
import { call, pushListeners, run, toast, useApp } from "../store";

const SPECIAL = new Set(["Enter", "Backspace", "Tab", "Escape", "Delete", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

export function BrowserTab() {
	const local = useApp(s => s.hello?.role === "local");
	const enabled = useApp(s => s.hello?.config.browserView !== false);
	const [targets, setTargets] = useState<BrowserTarget[]>([]);
	/** The page the user chose; without a choice the panel follows whichever page changed last. */
	const [pick, setPick] = useState<string>();
	const [recent, setRecent] = useState<string>();
	const [control, setControl] = useState(false);
	const frames = useRef(new Map<string, BrowserFrame>());
	const img = useRef<HTMLImageElement>(null);
	const shownRef = useRef<string | undefined>(undefined);
	const recentRef = useRef<string | undefined>(undefined);

	const shown = (pick && targets.some(x => x.target === pick) ? pick : undefined) ?? (recent && targets.some(x => x.target === recent) ? recent : undefined) ?? targets[targets.length - 1]?.target;
	shownRef.current = shown;
	const page = targets.find(x => x.target === shown);

	useEffect(() => {
		const paint = (f: BrowserFrame) => {
			frames.current.set(f.target, f);
			if (recentRef.current !== f.target) {
				recentRef.current = f.target;
				setRecent(f.target);
			}
			if (shownRef.current === f.target && img.current) img.current.src = `data:image/jpeg;base64,${f.data}`;
		};
		const onPush = (p: Push) => {
			if (p.ev === "browser.targets") {
				setTargets(p.targets);
				for (const key of [...frames.current.keys()]) if (!p.targets.some(x => x.target === key)) frames.current.delete(key);
			} else if (p.ev === "browser.frame") paint(p.frame);
		};
		pushListeners.add(onPush);
		void call<{ targets: BrowserTarget[]; frames: BrowserFrame[] }>("browser.watch", { on: true })
			.then(r => {
				setTargets(r.targets);
				r.frames.forEach(paint);
			})
			.catch(() => {});
		return () => {
			pushListeners.delete(onPush);
			void call("browser.watch", { on: false }).catch(() => {});
		};
	}, []);

	// Switching pages shows that page's last frame at once.
	useEffect(() => {
		const f = shown ? frames.current.get(shown) : undefined;
		if (img.current && f) img.current.src = `data:image/jpeg;base64,${f.data}`;
	}, [shown]);

	const send = (ev: Record<string, unknown>) => shown && void call("browser.input", { target: shown, ...ev }).catch(() => {});
	const point = (e: { clientX: number; clientY: number }) => {
		const f = shown ? frames.current.get(shown) : undefined;
		const box = img.current?.getBoundingClientRect();
		if (!f || !box?.width) return null;
		return { x: ((e.clientX - box.left) / box.width) * f.w, y: ((e.clientY - box.top) / box.height) * f.h };
	};

	if (!page)
		return (
			<div className="browser-empty">
				<Globe size={28} />
				<b>{t("에이전트의 브라우저")}</b>
				<p>{enabled ? t("에이전트가 웹 페이지를 열면 그 화면이 여기에 보입니다. 마우스가 움직이고 클릭하는 위치도 함께 표시됩니다.") : t("꺼져 있습니다. 켜면 에이전트가 여는 웹 페이지를 여기에서 볼 수 있습니다.")}</p>
				{local && (
					<label className="browser-switch">
						<input type="checkbox" className="switch" checked={enabled} onChange={e => void run("app.config.set", { patch: { browserView: e.target.checked } }).then(r => r && toast(t("저장했습니다. 새로 시작하는 세션부터 적용됩니다.")))} />
						<span>{t("에이전트에게 앱의 브라우저 제공")}</span>
					</label>
				)}
				<small>{t("이 PC의 Chrome 또는 Edge를 창 없이 실행해서 사용합니다. 이 PC에서 새로 시작한 세션에 적용됩니다.")}</small>
			</div>
		);

	return (
		<div className="browser">
			<div className="browser-bar">
				{control && (
					<>
						<button type="button" className="icon-btn" title={t("뒤로")} aria-label={t("뒤로")} onClick={() => send({ kind: "back" })}>
							<ArrowLeft size={15} />
						</button>
						<button type="button" className="icon-btn" title={t("새로고침")} aria-label={t("새로고침")} onClick={() => send({ kind: "reload" })}>
							<RotateCw size={14} />
						</button>
					</>
				)}
				<div className="browser-url" title={page.url}>
					<b>{page.title || t("제목 없음")}</b>
					<span>{page.url}</span>
				</div>
				{local && (
					<button type="button" className={`btn btn-sm ${control ? "btn-primary" : ""}`} title={t("로그인처럼 직접 해야 하는 일이 있을 때 이 화면을 클릭하고 입력할 수 있습니다.")} onClick={() => setControl(c => !c)}>
						<MousePointerClick size={14} /> {control ? t("조작 중") : t("직접 조작")}
					</button>
				)}
			</div>
			{targets.length > 1 && (
				<div className="browser-pages">
					{targets.map(x => (
						<button type="button" key={x.target} className={x.target === shown ? "on" : ""} onClick={() => setPick(x.target)} title={x.url}>
							{x.title || x.url}
						</button>
					))}
				</div>
			)}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: the page image takes the user's mouse and keys while "direct control" is on */}
			<div
				className={`browser-view ${control ? "control" : ""}`}
				tabIndex={control ? 0 : -1}
				onClick={e => {
					const p = control && point(e);
					if (p) send({ kind: "click", ...p });
				}}
				onWheel={e => {
					const p = control && point(e);
					if (p) send({ kind: "wheel", ...p, dx: e.deltaX, dy: e.deltaY });
				}}
				onKeyDown={e => {
					if (!control || e.ctrlKey || e.metaKey || e.altKey) return;
					if (SPECIAL.has(e.key)) send({ kind: "key", key: e.key });
					else if (e.key.length === 1) send({ kind: "text", text: e.key });
					else return;
					e.preventDefault();
				}}
				onPaste={e => {
					const text = control && e.clipboardData.getData("text");
					if (text) send({ kind: "text", text });
				}}
			>
				<img ref={img} alt={page.title || page.url} draggable={false} />
			</div>
		</div>
	);
}
