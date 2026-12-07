// Local pictures, video and audio inside HTML artifacts.
// The page names project files by path (<img src="plots/loss.png">). Its sandboxed frame cannot
// read them, and must not be given this app's token, so every path is swapped for a link that
// opens just that file (see "media for artifacts" in server/index.ts).
import { call } from "../store";

export interface MediaSource {
	liveId?: string;
	/** library entry, when no session is running */
	key?: string;
	/** folder of the artifact's own file, for relative paths */
	base?: string;
}

interface MediaInfo {
	url: string;
	file: string;
	type: string;
}

const TAG = /<(img|video|audio|source|track|image)\b[^>]*>/gi;
const ATTR = /\b(src|poster|href|xlink:href)\s*=\s*("([^"]*)"|'([^']*)')/gi;
const REMOTE = /^(data:|blob:|https?:|\/\/|#|about:|javascript:|ompui:|\/media\/)/i;

function localPaths(html: string): string[] {
	const found = new Set<string>();
	for (const tag of html.match(TAG) ?? []) {
		for (const m of tag.matchAll(ATTR)) {
			const v = (m[3] ?? m[4] ?? "").trim();
			if (v && !REMOTE.test(v)) found.add(v);
		}
	}
	return [...found];
}

function swap(html: string, map: Record<string, string>): string {
	return html.replace(TAG, tag =>
		tag.replace(ATTR, (all, name: string, _q: string, a?: string, b?: string) => {
			const to = map[(a ?? b ?? "").trim()];
			return to ? `${name}="${to.replace(/"/g, "&quot;")}"` : all;
		}),
	);
}

const hasLocal = (html: string) => localPaths(html).length > 0;

async function lookup(html: string, src: MediaSource): Promise<Record<string, MediaInfo | null>> {
	const paths = localPaths(html);
	if (!paths.length || (!src.liveId && !src.key)) return {};
	try {
		return (await call<{ urls: Record<string, MediaInfo | null> }>("media.urls", { ...src, paths })).urls;
	} catch {
		return {};
	}
}

/** For the preview: local paths become links served by this app. */
export async function resolveMedia(html: string, src: MediaSource): Promise<string> {
	if (!hasLocal(html)) return html;
	const urls = await lookup(html, src);
	const map: Record<string, string> = {};
	for (const [p, info] of Object.entries(urls)) if (info) map[p] = new URL(info.url, location.origin).href;
	return swap(html, map);
}

const INLINE_MAX = 6 * 1024 * 1024;

/** For a downloaded copy: pictures travel inside the file; video and audio point at the file on this PC. */
export async function embedMedia(html: string, src: MediaSource): Promise<string> {
	if (!hasLocal(html)) return html;
	const urls = await lookup(html, src);
	const map: Record<string, string> = {};
	await Promise.all(
		Object.entries(urls).map(async ([p, info]) => {
			if (!info) return;
			if (info.type.startsWith("image/")) {
				try {
					const blob = await (await fetch(info.url)).blob();
					if (blob.size <= INLINE_MAX) {
						map[p] = await new Promise<string>((resolve, reject) => {
							const r = new FileReader();
							r.onload = () => resolve(String(r.result));
							r.onerror = () => reject(r.error);
							r.readAsDataURL(blob);
						});
						return;
					}
				} catch {
					/* fall through to the file link */
				}
			}
			map[p] = `file:///${info.file.replace(/\\/g, "/").replace(/^\/+/, "")}`;
		}),
	);
	return swap(html, map);
}

export { hasLocal as hasLocalMedia };
