import { Folder, FolderOpen } from "lucide-react";
import { useMemo, useState } from "react";
import { BrandMark, FolderPicker } from "../components/common";
import { baseName, shortPath } from "../lib/format";
import { t } from "../lib/i18n";
import { run, setState, startSession, useApp } from "../store";

export function Welcome() {
	const hello = useApp(s => s.hello);
	const saved = useApp(s => s.saved);
	const [picking, setPicking] = useState(false);
	// Where the new session runs: this PC, or an omp inside a WSL distro.
	const envs = useMemo(() => (hello?.sources ?? []).filter(s => s.canRun && (s.kind === "local" || s.kind === "wsl")), [hello]);
	const [envId, setEnvId] = useState("");
	// Until the user picks one here, the environment chosen in Settings.
	const primary = hello?.config.primaryEnv;
	const chosen = envId || (primary && envs.some(e => e.id === primary) ? primary : "local");
	const env = envs.find(e => e.id === chosen)?.kind === "wsl" ? chosen : undefined;

	// Recent projects: ones opened here first, then every folder that has omp sessions.
	const projects = useMemo(() => {
		// A folder inside WSL can only be opened by the omp in that distro, so it keeps its source.
		const out: { cwd: string; env?: string; envLabel?: string }[] = (hello?.config.recentProjects ?? []).map(cwd => ({ cwd }));
		const canRun = new Set((hello?.sources ?? []).filter(s => s.canRun).map(s => s.id));
		for (const s of saved) if (s.cwd && canRun.has(s.env ?? "local") && !out.some(p => p.cwd === s.cwd && p.env === s.env)) out.push({ cwd: s.cwd, env: s.env, envLabel: s.envLabel });
		return out.slice(0, 12);
	}, [hello, saved]);

	const pick = async () => {
		const r = await run<{ path: string | null; supported: boolean }>("fs.pickFolder");
		if (r?.supported) {
			if (r.path) void startSession(r.path, env);
		} else setPicking(true);
	};

	const omp = hello?.omp;
	const remote = hello?.role === "remote";
	return (
		<div className="welcome">
			<div className="welcome-inner">
				<h1>
					<BrandMark big /> {t("새 세션")}
				</h1>
				<p className="muted">{t("프로젝트 폴더를 고르면 그 폴더에서 omp 세션을 시작합니다.")}</p>

				{omp && !omp.found && (
					<div className="banner banner-warn col">
						<b>{t("omp 실행 파일을 찾지 못했습니다.")}</b>
						<span>
							{t("PowerShell에서 다음 명령으로 설치하세요:")} <code>irm https://omp.sh/install.ps1 | iex</code> {t("또는 설정 › 일반에서 경로를 지정하세요. 설치 없이 화면만 보려면 데모 모드를 켤 수 있습니다.")}
						</span>
						{!remote && (
							<div className="row">
								<button type="button" className="btn" onClick={() => setState({ view: { kind: "settings", tab: "general" } })}>
									{t("설정 열기")}
								</button>
								<button type="button" className="btn btn-primary" onClick={() => void run("app.config.set", { patch: { demo: true } })}>
									{t("데모 모드 켜기")}
								</button>
							</div>
						)}
					</div>
				)}
				{omp?.demo && <div className="banner">{t("데모 모드입니다. 응답은 내장 모의 omp가 만들며 실제 모델은 호출되지 않습니다.")}</div>}

				{!remote && envs.length > 1 && (
					<div className="env-pick">
						<small>{t("실행 환경")}</small>
						<div className="seg" role="radiogroup" aria-label={t("실행 환경")}>
							{envs.map(e => (
								<button type="button" key={e.id} role="radio" aria-checked={e.id === chosen} className={e.id === chosen ? "on" : ""} onClick={() => setEnvId(e.id)}>
									{e.kind === "local" ? t("이 PC") : e.label}
								</button>
							))}
						</div>
						{env && <small>{t("고른 폴더에서 {env} 안의 omp가 실행됩니다. Windows 폴더는 /mnt/c/… 경로로 열립니다.", { env: envs.find(e => e.id === chosen)?.label ?? "" })}</small>}
					</div>
				)}
				{!remote && (
					<button type="button" className="btn btn-primary btn-lg" disabled={!omp?.found && !env} onClick={() => void pick()}>
						<FolderOpen size={17} /> {t("폴더 선택…")}
					</button>
				)}

				{projects.length > 0 && (
					<>
						<h4>{t("최근 프로젝트")}</h4>
						<div className="project-grid">
							{projects.map(p => (
								<button type="button" key={`${p.env ?? ""}|${p.cwd}`} className="project-card" disabled={!omp?.found && !p.env} onClick={() => void startSession(p.cwd, env ?? p.env)} title={p.cwd}>
									<Folder size={16} />
									<span>
										<b>
											{baseName(p.cwd)} {p.envLabel && <em className="env-tag">{p.envLabel}</em>}
										</b>
										<small className="mono">{shortPath(p.cwd, hello?.home)}</small>
									</span>
								</button>
							))}
						</div>
					</>
				)}
			</div>
			{picking && (
				<FolderPicker
					onCancel={() => setPicking(false)}
					onPick={p => {
						setPicking(false);
						void startSession(p, env);
					}}
				/>
			)}
		</div>
	);
}
