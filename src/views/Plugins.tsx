// The plugin directory: browse what omp's marketplaces offer, install and manage plugins.
import { ArrowLeft, ArrowRight, Check, ChevronDown, ExternalLink, Loader2, Plus, Puzzle, RefreshCw, Search, ShieldAlert, Store, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PluginCatalog, PluginEntry, PluginInstalled } from "../../shared/types";
import { t } from "../lib/i18n";
import { call, toast, useApp } from "../store";
import { Popover } from "../components/common";

const OFFICIAL = "anthropics/claude-plugins-official";
const CATEGORY: Record<string, string> = {
	development: "개발",
	productivity: "생산성",
	database: "데이터베이스",
	monitoring: "모니터링",
	security: "보안",
	design: "디자인",
	deployment: "배포",
	automation: "자동화",
	learning: "학습",
	testing: "테스트 도구",
	location: "위치",
	math: "수학",
	migration: "마이그레이션",
	other: "기타",
};
const categoryName = (c: string): string => (c in CATEGORY ? t(CATEGORY[c]) : c);
const PREVIEW = 6;

const TONES = ["#d14a28", "#3d5be0", "#2f8f5b", "#a8782a", "#8a4fd3", "#1f8a9c", "#c2417a", "#5a6472"];
function Avatar({ name, big }: { name: string; big?: boolean }) {
	let h = 0;
	for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return (
		<span className={`plug-avatar ${big ? "big" : ""}`} style={{ background: TONES[h % TONES.length] }} aria-hidden>
			{name.replace(/[^A-Za-z0-9가-힣]/g, "").slice(0, 1).toUpperCase() || "#"}
		</span>
	);
}

const titleOf = (p: PluginEntry) => p.title ?? p.name;

function Row({ p, installed, busy, onOpen, onInstall }: { p: PluginEntry; installed?: PluginInstalled; busy: boolean; onOpen: () => void; onInstall: () => void }) {
	return (
		<div className="plug-row">
			<button type="button" className="plug-main" onClick={onOpen}>
				<Avatar name={titleOf(p)} />
				<span className="plug-text">
					<b>{titleOf(p)}</b>
					{p.description && <span className="plug-desc">{p.description}</span>}
					<small>
						{p.category ? categoryName(p.category) : p.marketplace}
						{p.author ? ` · ${t("제작: {name}", { name: p.author })}` : ""}
					</small>
				</span>
			</button>
			{busy ? (
				<Loader2 size={15} className="spin plug-state" />
			) : installed ? (
				<span className={`plug-state ${installed.enabled ? "on" : ""}`} title={installed.enabled ? t("설치됨") : t("설치됨 · 꺼짐")}>
					<Check size={15} />
				</span>
			) : p.installable ? (
				<button type="button" className="icon-btn plug-add" aria-label={t("{name} 설치", { name: titleOf(p) })} title={t("설치")} onClick={onInstall}>
					<Plus size={16} />
				</button>
			) : null}
		</div>
	);
}

function Detail({ p, installed, busy, act, close }: { p: PluginEntry; installed?: PluginInstalled; busy: boolean; act: (op: string, done: string) => void; close: () => void }) {
	return (
		<div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && close()}>
			<div className="modal plug-detail" role="dialog" aria-label={titleOf(p)}>
				<div className="plug-detail-head">
					<Avatar name={titleOf(p)} big />
					<div className="col grow">
						<h3>{titleOf(p)}</h3>
						<code className="mono muted">{p.id}</code>
					</div>
					<button type="button" className="icon-btn" aria-label={t("닫기")} onClick={close}>
						<X size={16} />
					</button>
				</div>
				{p.description && <p className="plug-detail-desc">{p.description}</p>}
				<dl className="plug-meta">
					{p.author && (
						<>
							<dt>{t("제작")}</dt>
							<dd>{p.author}</dd>
						</>
					)}
					{p.category && (
						<>
							<dt>{t("카테고리")}</dt>
							<dd>{categoryName(p.category)}</dd>
						</>
					)}
					<dt>{t("마켓플레이스")}</dt>
					<dd>{p.marketplace}</dd>
					{(installed?.version ?? p.version) && (
						<>
							<dt>{t("버전")}</dt>
							<dd>{installed?.version ?? p.version}</dd>
						</>
					)}
					{p.from && (
						<>
							<dt>{t("소스")}</dt>
							<dd className="mono">{p.from}</dd>
						</>
					)}
					{p.homepage && (
						<>
							<dt>{t("홈페이지")}</dt>
							<dd>
								<a href={p.homepage} target="_blank" rel="noreferrer">
									{p.homepage.replace(/^https?:\/\//, "")} <ExternalLink size={12} />
								</a>
							</dd>
						</>
					)}
				</dl>
				<div className="banner banner-warn plug-warn">
					<ShieldAlert size={15} />
					<span>{t("플러그인은 이 PC에서 에이전트와 같은 권한으로 코드를 실행하고 도구를 추가할 수 있습니다. 믿을 수 있는 제작자의 것만 설치하세요.")}</span>
				</div>
				<div className="row plug-actions">
					{busy && <Loader2 size={15} className="spin" />}
					<span className="grow" />
					{installed ? (
						<>
							<button type="button" className="btn" disabled={busy} onClick={() => act(installed.enabled ? "plugins.disable" : "plugins.enable", installed.enabled ? t("껐습니다.") : t("켰습니다."))}>
								{installed.enabled ? t("끄기") : t("켜기")}
							</button>
							<button type="button" className="btn" disabled={busy} onClick={() => act("plugins.upgrade", t("최신 버전으로 다시 설치했습니다."))}>
								<RefreshCw size={14} /> {t("업그레이드")}
							</button>
							<button type="button" className="btn btn-danger" disabled={busy} onClick={() => act("plugins.uninstall", t("제거했습니다."))}>
								<Trash2 size={14} /> {t("제거")}
							</button>
						</>
					) : p.installable ? (
						<button type="button" className="btn btn-primary" disabled={busy} onClick={() => act("plugins.install", t("설치했습니다. 새로 시작하는 세션부터 쓸 수 있습니다."))}>
							<Plus size={14} /> {t("설치")}
						</button>
					) : (
						<span className="muted">{t("omp가 아직 설치를 지원하지 않는 형식(npm)입니다.")}</span>
					)}
				</div>
			</div>
		</div>
	);
}

function AddMarketplace({ busy, onAdd, close }: { busy: boolean; onAdd: (source: string) => void; close: () => void }) {
	const [source, setSource] = useState("");
	return (
		<div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && close()}>
			<form
				className="modal modal-form"
				role="dialog"
				aria-label={t("마켓플레이스 추가")}
				onSubmit={e => {
					e.preventDefault();
					if (source.trim()) onAdd(source.trim());
				}}
			>
				<h3>{t("마켓플레이스 추가")}</h3>
				<p className="muted">{t("플러그인 목록을 가진 저장소입니다. GitHub의 owner/repo, Git 주소, marketplace.json URL, 또는 이 PC의 폴더 경로를 넣으세요.")}</p>
				<input className="input" autoFocus value={source} onChange={e => setSource(e.target.value)} placeholder={OFFICIAL} spellCheck={false} />
				<div className="row">
					{busy && <Loader2 size={15} className="spin" />}
					<span className="grow" />
					<button type="button" className="btn" onClick={close}>
						{t("취소")}
					</button>
					<button type="submit" className="btn btn-primary" disabled={busy || !source.trim()}>
						{t("추가")}
					</button>
				</div>
			</form>
		</div>
	);
}

export function Plugins() {
	const demo = useApp(s => !!s.hello?.omp.demo);
	const [data, setData] = useState<PluginCatalog>();
	const [failed, setFailed] = useState("");
	const [q, setQ] = useState("");
	const [tab, setTab] = useState<"all" | "installed">("all");
	const [cat, setCat] = useState<string>();
	const [openId, setOpenId] = useState<string>();
	const [busy, setBusy] = useState<string>();
	const [adding, setAdding] = useState(false);

	const load = useCallback(async () => {
		try {
			setData(await call<PluginCatalog>("plugins.catalog"));
			setFailed("");
		} catch (err: any) {
			setFailed(String(err?.message ?? err));
		}
	}, []);
	useEffect(() => {
		void load();
	}, [load]);

	/** One change at a time: omp rewrites the same state files for each. */
	const change = async (key: string, op: string, params: Record<string, unknown>, done: string): Promise<boolean> => {
		if (busy) return false;
		setBusy(key);
		try {
			await call(op, params);
			toast(done);
			await load();
			return true;
		} catch (err: any) {
			toast(String(err?.message ?? err), "error");
			return false;
		} finally {
			setBusy(undefined);
		}
	};

	const installed = useMemo(() => new Map((data?.installed ?? []).map(i => [i.id, i])), [data]);
	const byId = useMemo(() => new Map((data?.plugins ?? []).map(p => [p.id, p])), [data]);
	const needle = q.trim().toLowerCase();
	const matches = useMemo(() => {
		const list = data?.plugins ?? [];
		if (!needle) return list;
		return list.filter(p => `${p.name} ${p.title ?? ""} ${p.description ?? ""} ${p.author ?? ""} ${p.category ?? ""} ${p.tags.join(" ")}`.toLowerCase().includes(needle));
	}, [data, needle]);
	const groups = useMemo(() => {
		const out = new Map<string, PluginEntry[]>();
		for (const p of matches) out.set(p.category ?? "other", [...(out.get(p.category ?? "other") ?? []), p]);
		return [...out.entries()].sort((a, b) => (a[0] === "other" ? 1 : b[0] === "other" ? -1 : b[1].length - a[1].length));
	}, [matches]);
	// Installed plugins whose marketplace was removed still need a row to manage them from.
	const mine = useMemo(
		() =>
			(data?.installed ?? []).map(i => ({
				i,
				p: byId.get(i.id) ?? ({ id: i.id, name: i.id.split("@")[0], marketplace: i.id.split("@")[1] ?? (i.kind === "npm" ? "npm" : ""), installable: false, tags: [], version: i.version } as PluginEntry),
			})),
		[data, byId],
	);

	const open = openId ? (byId.get(openId) ?? mine.find(m => m.p.id === openId)?.p) : undefined;
	const row = (p: PluginEntry) => (
		<Row key={p.id} p={p} installed={installed.get(p.id)} busy={busy === p.id} onOpen={() => setOpenId(p.id)} onInstall={() => void change(p.id, "plugins.install", { plugin: p.id }, t("설치했습니다. 새로 시작하는 세션부터 쓸 수 있습니다."))} />
	);
	const section = (title: string, list: PluginEntry[], more?: () => void) => (
		<section className="plug-section" key={title}>
			<div className="plug-section-head">
				<h3>{title}</h3>
				{more && (
					<button type="button" className="plug-more" onClick={more}>
						{t("모두 보기")} <ArrowRight size={14} />
					</button>
				)}
			</div>
			<div className="plug-grid">{list.map(row)}</div>
		</section>
	);

	const empty = data && !data.marketplaces.length;
	return (
		<div className="page plugins">
			<div className="page-head">
				<h2>
					<Puzzle size={18} /> {t("플러그인")}
				</h2>
			</div>
			{demo && <div className="banner">{t("데모 모드에서는 플러그인을 설치하거나 바꿀 수 없습니다.")}</div>}
			{failed && <div className="banner banner-error">{failed}</div>}
			{data?.error && <div className="banner banner-warn">{data.error}</div>}
			{!data && !failed && <div className="empty-note">{t("불러오는 중…")}</div>}

			{data && (
				<div className="plug-bar">
					<label className="search grow">
						<Search size={14} />
						<input value={q} onChange={e => (setQ(e.target.value), setCat(undefined))} placeholder={t("검색")} />
					</label>
					<div className="seg">
						<button type="button" className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>
							{t("전체")}
						</button>
						<button type="button" className={tab === "installed" ? "on" : ""} onClick={() => setTab("installed")}>
							{t("설치됨")}
							{data.installed.length ? ` ${data.installed.length}` : ""}
						</button>
					</div>
					<Popover
						align="right"
						width={320}
						trigger={() => (
							<button type="button" className="btn btn-primary">
								{t("추가")} <ChevronDown size={14} />
							</button>
						)}
					>
						{close => (
							<div className="plug-menu">
								<button type="button" className="picker-item" onClick={() => (close(), setAdding(true))}>
									<span>
										<Store size={14} /> {t("마켓플레이스 추가…")}
									</span>
								</button>
								<button type="button" className="picker-item" disabled={!data.marketplaces.length || !!busy} onClick={() => (close(), void change("update", "plugins.marketplace.update", {}, t("카탈로그를 새로 받았습니다.")))}>
									<span>
										<RefreshCw size={14} /> {t("카탈로그 새로 받기")}
									</span>
								</button>
								{!!data.marketplaces.length && <div className="picker-group">{t("마켓플레이스")}</div>}
								{data.marketplaces.map(m => (
									<div key={m.name} className="plug-market">
										<span className="col">
											<b>{m.name}</b>
											<small className="muted">
												{m.source}
												{m.error ? ` · ${t("카탈로그를 읽지 못함")}` : ` · ${t("플러그인 {n}개", { n: m.count })}`}
											</small>
										</span>
										<button
											type="button"
											className="icon-btn"
											aria-label={t("{name} 제거", { name: m.name })}
											title={t("마켓플레이스 제거 (설치한 플러그인은 그대로 남습니다)")}
											disabled={!!busy}
											onClick={() => (close(), void change("market", "plugins.marketplace.remove", { name: m.name }, t("마켓플레이스를 제거했습니다.")))}
										>
											<Trash2 size={14} />
										</button>
									</div>
								))}
							</div>
						)}
					</Popover>
				</div>
			)}

			{empty && tab === "all" && (
				<div className="plug-empty">
					<Store size={28} />
					<h3>{t("아직 마켓플레이스가 없습니다")}</h3>
					<p className="muted">{t("omp는 Claude Code와 같은 형식의 플러그인 마켓플레이스를 씁니다. 하나를 추가하면 그 안의 플러그인을 여기서 고르고 설치할 수 있습니다.")}</p>
					<div className="row">
						<button type="button" className="btn btn-primary" disabled={!!busy || demo} onClick={() => void change("market", "plugins.marketplace.add", { source: OFFICIAL }, t("마켓플레이스를 추가했습니다."))}>
							{busy === "market" ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} {t("Anthropic 공식 마켓플레이스 추가")}
						</button>
						<button type="button" className="btn" disabled={!!busy || demo} onClick={() => setAdding(true)}>
							{t("다른 주소 넣기…")}
						</button>
					</div>
					<small className="muted mono">{OFFICIAL}</small>
				</div>
			)}

			{data && tab === "installed" && (
				<section className="plug-section">
					<div className="plug-grid">{mine.filter(m => !needle || m.p.id.toLowerCase().includes(needle) || (m.p.description ?? "").toLowerCase().includes(needle)).map(m => row(m.p))}</div>
					{!mine.length && <div className="empty-note">{t("설치한 플러그인이 없습니다.")}</div>}
				</section>
			)}

			{data && tab === "all" && !empty && (
				<>
					{cat ? (
						<>
							<button type="button" className="plug-back" onClick={() => setCat(undefined)}>
								<ArrowLeft size={15} /> {t("플러그인")}
							</button>
							{section(categoryName(cat), groups.find(g => g[0] === cat)?.[1] ?? [])}
						</>
					) : (
						<>
							{!needle && !!mine.length && section(t("내 플러그인"), mine.map(m => m.p))}
							{groups.map(([c, list]) => section(`${categoryName(c)} ${list.length}`, needle ? list : list.slice(0, PREVIEW), !needle && list.length > PREVIEW ? () => setCat(c) : undefined))}
							{!matches.length && <div className="empty-note">{t("일치하는 플러그인이 없습니다.")}</div>}
						</>
					)}
				</>
			)}

			{open && (
				<Detail
					p={open}
					installed={installed.get(open.id)}
					busy={busy === open.id}
					close={() => setOpenId(undefined)}
					act={(op, done) => void change(open.id, op, { plugin: open.id }, done).then(ok => ok && op === "plugins.uninstall" && setOpenId(undefined))}
				/>
			)}
			{adding && <AddMarketplace busy={busy === "market"} close={() => setAdding(false)} onAdd={source => void change("market", "plugins.marketplace.add", { source }, t("마켓플레이스를 추가했습니다.")).then(ok => ok && setAdding(false))} />}
		</div>
	);
}
