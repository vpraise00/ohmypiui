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
	if (s < 60) return `${s}초`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}분 ${s % 60}초`;
	return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}

export function ago(t: number): string {
	const s = Math.max(0, (Date.now() - t) / 1000);
	if (s < 60) return "방금";
	if (s < 3600) return `${Math.floor(s / 60)}분 전`;
	if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
	if (s < 7 * 86400) return `${Math.floor(s / 86400)}일 전`;
	return new Date(t).toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
}

export function until(t: number | undefined): string {
	if (!t) return "";
	const s = (t - Date.now()) / 1000;
	if (s <= 0) return "곧 초기화";
	if (s < 3600) return `${Math.ceil(s / 60)}분 후 초기화`;
	if (s < 86400) return `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분 후 초기화`;
	return `${Math.floor(s / 86400)}일 ${Math.floor((s % 86400) / 3600)}시간 후 초기화`;
}

export function baseName(p: string): string {
	return p.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || p;
}

export function shortPath(p: string, home?: string): string {
	if (home && p.toLowerCase().startsWith(home.toLowerCase())) return `~${p.slice(home.length)}`;
	return p;
}

const LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max", "auto", "inherit"]);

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
