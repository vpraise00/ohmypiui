// Settings tabs that are about this device or about omp's add-ons:
// appearance, notifications, extensions (MCP · plugins · skills), the phone app, and
// the "this device" tab a paired remote device sees.
import { BellRing, Download, Pencil, Plus, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { MobileLink, MobileStatus } from "../../shared/types";
import { ago } from "../lib/format";
import { fileSize } from "../lib/files";
import { type LangPref, LANGS, t } from "../lib/i18n";
import { native } from "../lib/native";
import { fire, type NotifySupport, notifySupport, requestNotifyPermission } from "../lib/notify";
import { ACCENTS, call, type Prefs, run, setPrefs, toast, useApp } from "../store";

export function Section({ title, hint, children, actions }: { title: string; hint?: string; children: React.ReactNode; actions?: React.ReactNode }) {
	return (
		<section className="card">
			<div className="card-head">
				<div>
					<h3>{title}</h3>
					{hint && <p className="muted">{hint}</p>}
				</div>
				{actions}
			</div>
			{children}
		</section>
	);
}

function Switch({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
	return (
		<label className="switch-row">
			<span>
				<b>{label}</b>
				{hint && <small>{hint}</small>}
			</span>
			<input type="checkbox" className="switch" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
		</label>
	);
}

// ── 화면 ───────────────────────────────────────────────────────────────────
// Labels in these tables are Korean source text; they go through t() where they are rendered.
const MODES: { id: Prefs["theme"]; label: string }[] = [
	{ id: "system", label: "시스템" },
	{ id: "light", label: "라이트" },
	{ id: "dark", label: "다크" },
];
const SCALES: { id: Prefs["scale"]; label: string }[] = [
	{ id: "s", label: "작게" },
	{ id: "m", label: "보통" },
	{ id: "l", label: "크게" },
];

export function Appearance() {
	const prefs = useApp(s => s.prefs);
	const local = useApp(s => s.hello?.role === "local");
	return (
		<>
		<Section title={t("언어")} hint={t("화면에 쓰는 언어입니다. omp가 답하는 언어나 omp 설정 설명은 바뀌지 않습니다.")}>
			<div className="field">
				<label htmlFor="ui-lang">{t("언어")}</label>
				<select id="ui-lang" className="input" value={prefs.lang} onChange={e => setPrefs({ lang: e.target.value as LangPref })}>
					<option value="auto">{t("자동 (브라우저 언어)")}</option>
					{LANGS.map(l => (
						<option key={l.id} value={l.id}>
							{l.label}
						</option>
					))}
				</select>
			</div>
		</Section>
		<Section title={t("테마")} hint={t("이 기기에만 저장됩니다. PC와 휴대폰을 서로 다르게 둘 수 있습니다.")}>
			<div className="field">
				<label>{t("모드")}</label>
				<div className="seg">
					{MODES.map(m => (
						<button type="button" key={m.id} className={prefs.theme === m.id ? "on" : ""} onClick={() => setPrefs({ theme: m.id })}>
							{t(m.label)}
						</button>
					))}
				</div>
				<small className="muted">{t("시스템: 운영체제의 라이트/다크 설정을 따릅니다.")}</small>
			</div>
			<div className="field">
				<label>{t("강조 색")}</label>
				<div className="swatches">
					{ACCENTS.map(a => (
						<button type="button" key={a.id} className={`swatch ${prefs.accent === a.id ? "on" : ""}`} style={{ "--sw": a.swatch } as React.CSSProperties} aria-pressed={prefs.accent === a.id} onClick={() => setPrefs({ accent: a.id })}>
							<i />
							{t(a.label)}
						</button>
					))}
				</div>
			</div>
			<div className="field">
				<label>{t("글자 크기")}</label>
				<div className="seg">
					{SCALES.map(s => (
						<button type="button" key={s.id} className={prefs.scale === s.id ? "on" : ""} onClick={() => setPrefs({ scale: s.id })}>
							{t(s.label)}
						</button>
					))}
				</div>
			</div>
			<div className="field">
				<label>{t("미리보기")}</label>
				<div className="theme-preview">
					<button type="button" className="btn btn-primary">
						{t("기본 버튼")}
					</button>
					<button type="button" className="btn">
						{t("보조 버튼")}
					</button>
					<span className="badge" style={{ marginLeft: 0 }}>
						3
					</span>
					{/* biome-ignore lint/a11y/useValidAnchor: colour sample only */}
					<a href="#" onClick={e => e.preventDefault()}>
						{t("링크 색")}
					</a>
					<span className="unread" />
				</div>
			</div>
			{local && <p className="muted foot">{t("omp 터미널 화면(TUI)의 테마는 별개입니다. omp 설정 › 화면에서 theme.dark · theme.light 로 바꿉니다.")}</p>}
		</Section>
		</>
	);
}

// ── 알림 ───────────────────────────────────────────────────────────────────
// Korean source text; rendered through t().
const SUPPORT_TEXT: Record<NotifySupport, string> = {
	native: "앱 알림 사용 가능",
	granted: "시스템 알림 사용 가능",
	default: "아직 권한을 허용하지 않았습니다",
	denied: "이 기기에서 알림이 차단되어 있습니다. 브라우저(또는 앱) 설정에서 허용으로 바꿔야 합니다.",
	unsupported: "이 브라우저 연결(HTTP)에서는 시스템 알림을 쓸 수 없습니다. 화면 안 알림과 소리는 동작하며, 휴대폰 앱을 설치하면 시스템 알림을 받을 수 있습니다.",
};

export function Notifications() {
	const prefs = useApp(s => s.prefs);
	const local = useApp(s => s.hello?.role === "local");
	const n = prefs.notify;
	const [support, setSupport] = useState<NotifySupport>(() => notifySupport());
	const [keepAlive, setKeepAlive] = useState(() => native()?.getKeepAlive() ?? false);
	const app = native();
	useEffect(() => {
		// Permission dialogs live outside the page; re-read when the user comes back.
		const refresh = () => setSupport(notifySupport());
		window.addEventListener("focus", refresh);
		const timer = setInterval(refresh, 2000);
		return () => {
			window.removeEventListener("focus", refresh);
			clearInterval(timer);
		};
	}, []);
	const set = (patch: Partial<Prefs["notify"]>) => setPrefs({ notify: { ...n, ...patch } });
	return (
		<>
			<Section title={t("알림")} hint={t("omp가 응답을 마쳤거나 내 확인을 기다릴 때 알려 줍니다. 그 대화를 보고 있는 동안에는 울리지 않습니다.")}>
				<Switch label={t("알림 사용")} checked={n.enabled} onChange={v => set({ enabled: v })} />
				<div className="kv">
					<span>{t("시스템 알림")}</span>
					<span>
						{t(SUPPORT_TEXT[support])}
						{support === "default" && (
							<button type="button" className="btn btn-sm" onClick={() => void requestNotifyPermission().then(setSupport)}>
								{t("권한 허용")}
							</button>
						)}
					</span>
				</div>
				<h4>{t("알릴 일")}</h4>
				<Switch label={t("응답 완료")} hint={t("omp가 한 차례 작업을 끝냈을 때")} checked={n.done} disabled={!n.enabled} onChange={v => set({ done: v })} />
				<Switch label={t("확인 필요")} hint={t("도구 실행 승인이나 질문에 답해야 할 때")} checked={n.ask} disabled={!n.enabled} onChange={v => set({ ask: v })} />
				<Switch label={t("오류")} hint={t("모델 호출이 실패했거나 omp 프로세스가 비정상 종료했을 때")} checked={n.error} disabled={!n.enabled} onChange={v => set({ error: v })} />
				<Switch label={t("서브에이전트 완료")} hint={t("서브에이전트 하나가 끝날 때마다 (많이 울릴 수 있습니다)")} checked={n.subagent} disabled={!n.enabled} onChange={v => set({ subagent: v })} />
				<h4>{t("방식")}</h4>
				<Switch label={t("소리")} hint={t("짧은 알림음을 함께 냅니다.")} checked={n.sound} disabled={!n.enabled} onChange={v => set({ sound: v })} />
				<div className="row">
					<button type="button" className="btn" onClick={() => fire("done", "", t("테스트"), t("알림이 이렇게 표시됩니다."), true)}>
						<BellRing size={14} /> {t("테스트 알림")}
					</button>
				</div>
				<p className="muted foot">{t("앱을 보고 있지만 다른 화면에 있을 때는 화면 안 알림으로, 창이 가려져 있거나 다른 앱을 쓰는 중에는 시스템 알림으로 표시합니다. 읽지 않은 세션에는 목록에 점이 붙습니다.")}</p>
			</Section>
			{app && (
				<Section title={t("백그라운드 연결 유지")} hint={t("앱을 화면에서 내려도 PC와의 연결을 유지해 알림을 계속 받습니다.")}>
					<Switch
						label={t("연결 유지")}
						hint={t("켜면 상단에 ‘연결됨’ 알림이 계속 표시되고 배터리를 조금 더 씁니다. 끄면 앱을 내린 뒤 얼마 지나 연결이 끊길 수 있습니다.")}
						checked={keepAlive}
						onChange={v => {
							app.setKeepAlive(v);
							setKeepAlive(v);
						}}
					/>
				</Section>
			)}
			{local && <p className="muted foot">{t("omp가 터미널에서 직접 보내는 알림(completion.notify · ask.notify · error.notify · pty.notify)은 omp 설정 › 상호작용에 있습니다.")}</p>}
		</>
	);
}

// ── 이 기기 (원격 기기용) ──────────────────────────────────────────────────
export function Device() {
	const hello = useApp(s => s.hello);
	const app = native();
	const forget = async () => {
		await call("device.forget").catch(() => {});
		localStorage.removeItem("ompui.deviceToken");
		if (app) app.disconnect();
		else location.reload();
	};
	return (
		<Section title={t("이 기기")} hint={t("이 기기는 PC의 OhmyPiUI에 원격으로 연결되어 있습니다.")}>
			<div className="kv">
				<span>{t("연결된 PC")}</span>
				<span className="mono">{location.host}</span>
				<span>omp</span>
				<span className="mono">{hello?.omp.version ?? "–"}</span>
				<span>{t("앱")}</span>
				<span>{app ? t("Android 앱 {version}", { version: app.version() }) : t("브라우저")}</span>
			</div>
			<p className="muted foot">{t("원격 기기에서는 대화 보기·메시지 전송·승인·중지를 할 수 있습니다. 계정과 omp 설정은 PC에서만 바꿀 수 있습니다.")}</p>
			<div className="row">
				<button type="button" className="btn btn-danger" onClick={() => void forget()}>
					{t("이 기기 연결 해제")}
				</button>
			</div>
		</Section>
	);
}

// ── 휴대폰 앱 다운로드 ─────────────────────────────────────────────────────
const mmss = (ms: number) => {
	const s = Math.max(0, Math.round(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function PhoneApp({ remoteEnabled, code }: { remoteEnabled: boolean; code?: string }) {
	const [status, setStatus] = useState<MobileStatus>();
	const [link, setLink] = useState<MobileLink>();
	const [left, setLeft] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-read when the listener is switched
	useEffect(() => {
		void run<MobileStatus>("mobile.status").then(r => r && setStatus(r));
	}, [remoteEnabled]);
	const make = async () => {
		const r = await run<MobileLink>("mobile.link");
		if (r) {
			setLink(r);
			setLeft(r.expiresAt - Date.now());
		}
	};
	const close = useCallback(() => {
		setLink(undefined);
		// The link dies with the dialog, not only when its timer runs out.
		void call("mobile.cancel").catch(() => {});
	}, []);
	useEffect(() => {
		if (!link) return;
		const timer = setInterval(() => {
			const ms = link.expiresAt - Date.now();
			setLeft(ms);
			if (ms <= 0) close();
		}, 1000);
		return () => clearInterval(timer);
	}, [link, close]);
	useEffect(() => {
		if (link && !remoteEnabled) close();
	}, [link, remoteEnabled, close]);

	const fingerprint = (hash?: string) => (hash?.match(/.{1,8}/g) ?? []).join(" ");
	return (
		<Section title={t("휴대폰 앱")} hint={t("Android 앱을 설치하면 알림을 받고, 접는 화면을 포함한 큰 화면에서도 맞춤 레이아웃으로 쓸 수 있습니다.")}>
			<div className="kv">
				<span>{t("앱 파일")}</span>
				<span>
					{status?.available
						? t("준비됨 · {size} · {when} 빌드", { size: fileSize(status.size ?? 0), when: ago(status.builtAt ?? 0) })
						: t("아직 빌드되지 않음 (npm run build:android)")}
				</span>
			</div>
			<div className="row">
				<button type="button" className="btn btn-primary" disabled={!remoteEnabled} onClick={() => void make()}>
					<Smartphone size={15} /> {t("휴대폰 앱 다운로드")}
				</button>
				{!remoteEnabled && <small className="muted">{t("먼저 위에서 ‘원격 접속 허용’을 켜세요.")}</small>}
			</div>
			{link && (
				// biome-ignore lint/a11y/noStaticElementInteractions: backdrop click closes the dialog
				<div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && close()}>
					<div className="modal" role="dialog" aria-label={t("휴대폰 앱 다운로드")}>
						<div className="row between">
							<h2>{t("휴대폰 앱 다운로드")}</h2>
							<span className="badge badge-muted num" title={t("남은 시간")}>
								{mmss(left)}
							</span>
						</div>
						{!link.available && <div className="banner banner-warn">{t("앱 파일이 아직 빌드되지 않았습니다. QR을 열면 브라우저로 접속하는 방법이 안내됩니다. 앱을 받으려면 PC에서 npm run build:android 를 먼저 실행하세요.")}</div>}
						<div className="qr-box">
							<img src={link.qr} alt={t("휴대폰 앱 다운로드 QR 코드")} width={200} height={200} />
							<ol className="checks grow" style={{ minWidth: 180 }}>
								<li>{t("휴대폰을 이 PC와 같은 Wi-Fi에 연결합니다.")}</li>
								<li>{t("카메라로 QR 코드를 비춰 열린 페이지에서 APK를 내려받아 설치합니다.")}</li>
								<li>
									{t("같은 페이지의 ‘앱에서 열기’를 누르고 페어링 코드를 입력합니다:")} <b className="mono num">{code ?? t("(설정 › 리모트)")}</b>
								</li>
							</ol>
						</div>
						<div className="banner banner-row-note">
							<span>
								<b>{t("QR을 열었더니 Chrome의 ‘애플리케이션 정보’ 화면이 나오면")}</b>
								<br />
								{t("최신 Android는 브라우저가 같은 Wi-Fi 안의 기기(이 PC)에 접속하려면 권한을 요구합니다. 그 화면에서 권한 › 근처 기기(또는 로컬 네트워크)를 ‘허용’으로 바꾼 뒤 QR을 다시 스캔하세요. 삼성 인터넷 등 다른 브라우저로 열어도 같은 권한이 필요합니다.")}
							</span>
						</div>
						{link.available && (
							<div className="field">
								<label>{t("파일 지문 (SHA-256)")}</label>
								<div className="fingerprint">{fingerprint(link.sha256)}</div>
								<small className="muted">{t("휴대폰의 다운로드 페이지에 같은 값이 보이는지 확인하세요. 다르면 설치하지 마세요.")}</small>
							</div>
						)}
						<ul className="checks">
							<li>{t("이 QR에는 다운로드 전용 주소만 들어 있습니다. 페어링 코드나 접속 권한은 담기지 않습니다.")}</li>
							<li>{t("주소는 10분 뒤, 또는 이 창을 닫는 즉시 무효가 됩니다.")}</li>
							<li>{t("연결은 암호화되지 않은 HTTP이므로 집·사무실처럼 믿을 수 있는 Wi-Fi에서만 사용하세요.")}</li>
						</ul>
						<div className="row end">
							<button type="button" className="btn" onClick={() => void make()}>
								<RefreshCw size={14} /> {t("새 QR 만들기")}
							</button>
							<button type="button" className="btn btn-primary" onClick={close}>
								{t("닫기")}
							</button>
						</div>
					</div>
				</div>
			)}
		</Section>
	);
}

// ── 확장: MCP 서버 · 플러그인 · 스킬 ───────────────────────────────────────
interface ExtData {
	plugins: { npm?: any[]; marketplace?: any[]; error?: string };
	skills: { skills?: any[]; error?: string };
	local: { name: string; kind: "skill" | "command"; path: string; description?: string }[];
	mcp: { path: string; servers: Record<string, any>; disabled: string[] };
}

const MCP_TEMPLATE = `{
	"type": "stdio",
	"command": "npx",
	"args": ["-y", "some-mcp-server"]
}`;

function McpServers({ mcp, onSaved }: { mcp: ExtData["mcp"]; onSaved: (m: ExtData["mcp"]) => void }) {
	const [editing, setEditing] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [draft, setDraft] = useState("");
	const save = async (servers: Record<string, any>, disabled: string[]) => {
		const r = await run<ExtData["mcp"]>("mcp.save", { servers, disabled });
		if (r) {
			onSaved(r);
			toast(t("저장했습니다. 새로 시작하는 세션부터 적용됩니다."));
		}
		return !!r;
	};
	const commit = async () => {
		let def: any;
		try {
			def = JSON.parse(draft);
		} catch {
			toast(t("JSON 형식이 올바르지 않습니다."), "error");
			return;
		}
		const key = editing === "" ? name.trim() : editing!;
		if (!key) {
			toast(t("서버 이름을 입력하세요."), "error");
			return;
		}
		if (await save({ ...mcp.servers, [key]: def }, mcp.disabled)) setEditing(null);
	};
	const names = Object.keys(mcp.servers);
	return (
		<Section
			title={t("MCP 서버")}
			hint={t("omp가 도구로 쓰는 외부 서버입니다. 사용자 전역 설정 파일에 저장됩니다.")}
			actions={
				<button type="button" className="btn" onClick={() => (setEditing(""), setName(""), setDraft(MCP_TEMPLATE))}>
					<Plus size={14} /> {t("추가")}
				</button>
			}
		>
			<small className="mono muted">{mcp.path}</small>
			{names.map(n => {
				const def = mcp.servers[n];
				const on = !mcp.disabled.includes(n) && def.enabled !== false;
				return (
					<div key={n} className="ext-row">
						<span className="col">
							<b>{n}</b>
							<small className="mono">{def.url ?? [def.command, ...(def.args ?? [])].join(" ")}</small>
						</span>
						<span className="row">
							<input
								type="checkbox"
								className="switch"
								checked={on}
								title={on ? t("사용 중") : t("꺼짐")}
								onChange={e => void save(mcp.servers, e.target.checked ? mcp.disabled.filter(x => x !== n) : [...new Set([...mcp.disabled, n])])}
							/>
							<button type="button" className="icon-btn" title={t("편집")} onClick={() => (setEditing(n), setDraft(JSON.stringify(def, null, "\t")))}>
								<Pencil size={14} />
							</button>
							<button
								type="button"
								className="icon-btn"
								title={t("삭제")}
								onClick={() => {
									if (!confirm(t("MCP 서버 ‘{name}’을(를) 삭제할까요?", { name: n }))) return;
									const { [n]: _gone, ...rest } = mcp.servers;
									void save(rest, mcp.disabled.filter(x => x !== n));
								}}
							>
								<Trash2 size={14} />
							</button>
						</span>
					</div>
				);
			})}
			{!names.length && editing === null && <div className="empty-note">{t("등록된 MCP 서버가 없습니다.")}</div>}
			{editing !== null && (
				<div className="field">
					<label>{editing === "" ? t("새 서버") : t("{name} 편집", { name: editing })}</label>
					{editing === "" && <input className="input" placeholder={t("서버 이름 (예: github)")} value={name} onChange={e => setName(e.target.value)} />}
					<textarea className="input mono" style={{ height: "auto", padding: 8 }} rows={8} spellCheck={false} value={draft} onChange={e => setDraft(e.target.value)} />
					<small className="muted">{t('stdio 서버는 command·args·env, 원격 서버는 type("http" 또는 "sse")과 url을 씁니다. 비밀 값은 env에 직접 쓰지 말고 omp secrets 로 관리하는 것을 권장합니다.')}</small>
					<div className="row end">
						<button type="button" className="btn" onClick={() => setEditing(null)}>
							{t("취소")}
						</button>
						<button type="button" className="btn btn-primary" onClick={() => void commit()}>
							{t("저장")}
						</button>
					</div>
				</div>
			)}
			<p className="muted foot">{t("프로젝트 폴더의 .omp/mcp.json, .claude, .codex 등에서 발견되는 서버는 여기 표시되지 않으며 omp가 세션을 시작할 때 함께 읽습니다.")}</p>
		</Section>
	);
}

export function Extensions() {
	const [data, setData] = useState<ExtData>();
	const load = useCallback(() => void run<ExtData>("ext.list").then(r => r && setData(r)), []);
	useEffect(() => {
		load();
	}, [load]);
	if (!data) return <div className="empty-note">{t("불러오는 중…")}</div>;
	const plugins = [...(data.plugins.npm ?? []).map(p => ({ ...p, from: "npm" })), ...(data.plugins.marketplace ?? []).map(p => ({ ...p, from: t("마켓플레이스") }))];
	const skills = data.skills.skills ?? [];
	const label = (x: any) => (typeof x === "string" ? x : (x.name ?? x.id ?? x.spec ?? JSON.stringify(x)));
	return (
		<>
			<McpServers mcp={data.mcp} onSaved={mcp => setData({ ...data, mcp })} />
			<Section
				title={t("플러그인")}
				hint={t("omp 확장 패키지입니다. 찾아보기와 설치·제거는 사이드바의 플러그인 화면에서 합니다.")}
				actions={
					<button type="button" className="btn" onClick={load}>
						<RefreshCw size={14} /> {t("새로 고침")}
					</button>
				}
			>
				{data.plugins.error && <div className="banner banner-warn">{data.plugins.error}</div>}
				{plugins.map(p => (
					<div key={`${p.from}:${label(p)}`} className="ext-row">
						<span className="col">
							<b>{label(p)}</b>
							<small>
								{p.from}
								{p.version ? ` · ${p.version}` : ""}
								{p.enabled === false ? ` · ${t("꺼짐")}` : ""}
							</small>
						</span>
					</div>
				))}
				{!plugins.length && !data.plugins.error && <div className="empty-note">{t("설치된 플러그인이 없습니다.")}</div>}
				<p className="muted foot">
					<Download size={12} /> {t("설치:")} <code>omp plugin install &lt;{t("패키지")}&gt;</code> · {t("제거:")} <code>omp plugin uninstall &lt;{t("이름")}&gt;</code>
				</p>
			</Section>
			<Section title={t("스킬 · 명령")} hint={t("레지스트리에서 설치한 스킬과, 상태 폴더에 직접 둔 스킬·슬래시 명령입니다.")}>
				{data.skills.error && <div className="banner banner-warn">{data.skills.error}</div>}
				{skills.map(s => (
					<div key={`r:${label(s)}`} className="ext-row">
						<span className="col">
							<b>{label(s)}</b>
							<small>
								{t("레지스트리")}
								{s.version ? ` · ${s.version}` : ""}
								{s.description ? ` · ${s.description}` : ""}
							</small>
						</span>
					</div>
				))}
				{data.local.map(s => (
					<div key={s.path} className="ext-row">
						<span className="col">
							<b>{s.name}</b>
							<small>
								{s.kind === "skill" ? t("로컬 스킬") : t("슬래시 명령")}
								{s.description ? ` · ${s.description}` : ""}
							</small>
						</span>
					</div>
				))}
				{!skills.length && !data.local.length && !data.skills.error && <div className="empty-note">{t("설치된 스킬이 없습니다.")}</div>}
				<p className="muted foot">
					<Download size={12} /> {t("설치:")} <code>omp skill install -g &lt;{t("이름")}&gt;</code> · {t("검색:")} <code>omp skill search &lt;{t("단어")}&gt;</code>
				</p>
			</Section>
		</>
	);
}
