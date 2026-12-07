// The artifact library: everything standalone the agent made, across sessions.
import { FileCode2, FileText, Globe, Image as ImageIcon, MessageSquare, Pencil, Pin, PinOff, Search, Shapes, Trash2, Workflow } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { LibraryArtifact, LibraryVersion } from "../../shared/types";
import { ArtifactViewer } from "../components/RightPanel";
import { type Artifact, type ArtifactKind, kindLabel } from "../lib/artifacts";
import { fileSize } from "../lib/files";
import { ago, baseName } from "../lib/format";
import { t } from "../lib/i18n";
import { call, loadLibrary, openSaved, run, toast, useApp } from "../store";

const ICON: Record<ArtifactKind, typeof Globe> = { html: Globe, svg: ImageIcon, mermaid: Workflow, markdown: FileText, code: FileCode2 };
const KINDS: ArtifactKind[] = ["html", "svg", "mermaid", "markdown", "code"];
const nameOf = (a: LibraryArtifact) => a.customTitle || a.title;

function Detail({ item, onBack }: { item: LibraryArtifact; onBack: () => void }) {
	const local = useApp(s => s.hello?.role === "local");
	const sessionExists = useApp(s => s.saved.some(x => x.path === item.session));
	const [versions, setVersions] = useState<LibraryVersion[]>();
	const [version, setVersion] = useState<number>();
	const [error, setError] = useState<string>();

	// biome-ignore lint/correctness/useExhaustiveDependencies: the stamp changes when the content does
	useEffect(() => {
		let alive = true;
		void call<{ versions: LibraryVersion[] }>("artifacts.get", { key: item.key })
			.then(r => alive && (setVersions(r.versions), setError(undefined)))
			.catch(err => alive && setError(t(String(err.message))));
		return () => {
			alive = false;
		};
	}, [item.key, item.stamp]);

	if (error) return <div className="banner banner-error">{error}</div>;
	if (!versions) return <div className="empty-note">{t("불러오는 중…")}</div>;
	if (!versions.length) return <div className="banner banner-warn">{t("이 아티팩트의 내용을 찾을 수 없습니다.")}</div>;
	const artifact: Artifact = { id: item.artifactId, title: nameOf(item), kind: item.kind, lang: item.lang, path: item.path, versions: versions.map(v => ({ content: v.content, at: v.at, source: "message" })) };
	const rename = () => {
		const next = window.prompt(t("아티팩트 이름"), nameOf(item));
		if (next != null) void run("artifacts.update", { key: item.key, title: next.trim() === item.title ? "" : next });
	};
	const remove = () => {
		if (!window.confirm(t("‘{name}’을(를) 보관함에서 삭제할까요? 대화와 프로젝트의 파일은 그대로 남습니다.", { name: nameOf(item) }))) return;
		void run("artifacts.delete", { key: item.key }).then(r => r && (toast(t("삭제했습니다.")), onBack()));
	};
	return (
		<ArtifactViewer
			artifact={artifact}
			libraryKey={item.key}
			version={Math.min(version ?? versions.length - 1, versions.length - 1)}
			onBack={onBack}
			onVersion={setVersion}
			actions={
				<>
					{sessionExists && (
						<button type="button" className="btn btn-sm" onClick={() => void openSaved(item.session)}>
							<MessageSquare size={14} /> {t("대화 열기")}
						</button>
					)}
					{local && (
						<>
							<button type="button" className="icon-btn" title={item.pinned ? t("고정 해제") : t("고정")} onClick={() => void run("artifacts.update", { key: item.key, pinned: !item.pinned })}>
								{item.pinned ? <PinOff size={14} /> : <Pin size={14} />}
							</button>
							<button type="button" className="icon-btn" title={t("이름 바꾸기")} onClick={rename}>
								<Pencil size={14} />
							</button>
							<button type="button" className="icon-btn" title={t("삭제")} onClick={remove}>
								<Trash2 size={14} />
							</button>
						</>
					)}
				</>
			}
		/>
	);
}

export function Artifacts() {
	const library = useApp(s => s.library);
	const local = useApp(s => s.hello?.role === "local");
	const guide = useApp(s => s.hello?.config.artifactGuide !== false);
	const [q, setQ] = useState("");
	const [kind, setKind] = useState<ArtifactKind | "all">("all");
	const [openKey, setOpenKey] = useState<string>();

	useEffect(() => {
		void loadLibrary();
	}, []);

	const counts = useMemo(() => {
		const c: Record<string, number> = {};
		for (const a of library ?? []) c[a.kind] = (c[a.kind] ?? 0) + 1;
		return c;
	}, [library]);
	const shown = useMemo(() => {
		const needle = q.trim().toLowerCase();
		return (library ?? []).filter(a => (kind === "all" || a.kind === kind) && (!needle || `${nameOf(a)} ${a.path ?? ""} ${a.sessionTitle ?? ""} ${a.cwd ?? ""}`.toLowerCase().includes(needle)));
	}, [library, q, kind]);

	const open = library?.find(a => a.key === openKey);
	if (open)
		return (
			<div className="page library-detail">
				<Detail item={open} onBack={() => setOpenKey(undefined)} />
			</div>
		);

	return (
		<div className="page">
			<div className="page-head">
				<h2>
					<Shapes size={19} /> {t("아티팩트")}
				</h2>
				<label className="search library-search">
					<Search size={14} />
					<input value={q} onChange={e => setQ(e.target.value)} placeholder={t("이름, 파일, 세션으로 검색")} />
				</label>
			</div>
			<p className="muted">{t("세션에서 만든 페이지·이미지·다이어그램·문서가 여기에 모입니다. 코드 파일은 대화의 아티팩트 패널에서 ‘보관함에 저장’을 누른 것만 들어옵니다.")}</p>
			{local && (
				<label className="library-guide">
					<input type="checkbox" className="switch" checked={guide} onChange={e => void run("app.config.set", { patch: { artifactGuide: e.target.checked } }).then(r => r && toast(t("저장했습니다. 새로 시작하는 세션부터 적용됩니다.")))} />
					<span>
						<b>{t("에이전트에게 아티팩트 작성 방법 알려 주기")}</b>
						<small>{t("독립된 결과물은 파일이나 하나의 코드 블록으로 만들고, 고칠 때는 같은 파일을 갱신하도록 omp의 시스템 프롬프트에 지침을 덧붙입니다.")}</small>
					</span>
				</label>
			)}
			<div className="fchips">
				<button type="button" className={`fchip ${kind === "all" ? "on" : ""}`} onClick={() => setKind("all")}>
					{t("전체")} {library?.length ?? 0}
				</button>
				{KINDS.filter(k => counts[k]).map(k => (
					<button type="button" key={k} className={`fchip ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>
						{kindLabel(k)} {counts[k]}
					</button>
				))}
			</div>
			{!library ? (
				<div className="empty-note">{t("불러오는 중…")}</div>
			) : !shown.length ? (
				<div className="empty-note">
					{library.length ? t("조건에 맞는 아티팩트가 없습니다.") : t("아직 아티팩트가 없습니다.")}
					{!library.length && (
						<>
							<br />
							{t("세션에서 “대시보드 페이지 만들어 줘”, “구조를 다이어그램으로 그려 줘”처럼 요청해 보세요.")}
						</>
					)}
				</div>
			) : (
				<div className="library-grid">
					{shown.map(a => {
						const Icon = ICON[a.kind];
						return (
							<button type="button" key={a.key} className="library-card" onClick={() => setOpenKey(a.key)}>
								<span className={`library-icon kind-${a.kind}`}>
									<Icon size={20} />
								</span>
								<span className="library-meta">
									<b>
										{nameOf(a)}
										{a.pinned && <Pin size={12} />}
									</b>
									<small>
										{kindLabel(a.kind)}
										{a.versions > 1 ? ` · ${t("버전 {n}개", { n: a.versions })}` : ""} · {fileSize(a.size)}
									</small>
									<small>
										{a.sessionTitle || (a.cwd ? baseName(a.cwd) : t("제목 없음"))} · {ago(a.updatedAt)}
									</small>
								</span>
							</button>
						);
					})}
				</div>
			)}
		</div>
	);
}
