import { locale, t } from "./i18n";

export function tokens(n: number | undefined): string {
	if (n == null) return "–";
	if (n < 1000) return String(n);
	if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
	return `${(n / 1_000_000).toFixed(2)}M`;
}

export function cost(n: number | undefined): string {
	if (n == null) return "–";
	if (n === 0) return "$0";
	return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export function duration(ms: number | undefined): string {
	if (ms == null) return "–";
	const s = Math.round(ms / 1000);
	if (s < 60) return t("{s}초", { s });
	const m = Math.floor(s / 60);
	if (m < 60) return t("{m}분 {s}초", { m, s: s % 60 });
	return t("{h}시간 {m}분", { h: Math.floor(m / 60), m: m % 60 });
}

export function ago(at: number): string {
	const s = Math.max(0, (Date.now() - at) / 1000);
	if (s < 60) return t("방금");
	if (s < 3600) return t("{n}분 전", { n: Math.floor(s / 60) });
	if (s < 86400) return t("{n}시간 전", { n: Math.floor(s / 3600) });
	if (s < 7 * 86400) return t("{n}일 전", { n: Math.floor(s / 86400) });
	return new Date(at).toLocaleDateString(locale(), { month: "short", day: "numeric" });
}

export function until(at: number | undefined): string {
	if (!at) return "";
	const s = (at - Date.now()) / 1000;
	if (s <= 0) return t("곧 초기화");
	if (s < 3600) return t("{n}분 후 초기화", { n: Math.ceil(s / 60) });
	if (s < 86400) return t("{h}시간 {m}분 후 초기화", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
	return t("{d}일 {h}시간 후 초기화", { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600) });
}

export function baseName(p: string): string {
	return p.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || p;
}

export function shortPath(p: string, home?: string): string {
	if (home && p.toLowerCase().startsWith(home.toLowerCase())) return `~${p.slice(home.length)}`;
	return p;
}

const LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max", "persistent", "auto", "inherit"]);

/** Splits an omp model selector like "anthropic/claude-x:high" into model and thinking level. */
export function parseSelector(sel: string | undefined): { model: string; level: string } {
	if (!sel) return { model: "", level: "" };
	const i = sel.lastIndexOf(":");
	if (i > 0 && LEVELS.has(sel.slice(i + 1))) return { model: sel.slice(0, i), level: sel.slice(i + 1) };
	return { model: sel, level: "" };
}

export function joinSelector(model: string, level: string): string {
	return model && level ? `${model}:${level}` : model;
}

export function modelKey(m: any): string {
	return m ? `${m.provider}/${m.id}` : "";
}
