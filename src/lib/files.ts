// Files going into a conversation (attachments) and coming out of it (downloads, inline images).
import type { LiveState } from "../../shared/types";
import { t } from "./i18n";

const token = (): string => sessionStorage.getItem("ompui.token") ?? localStorage.getItem("ompui.deviceToken") ?? "";

/** URL of a file in a running session's project folder. Images render inline; `dl` forces a download. */
export function fileUrl(liveId: string, path: string, dl = false): string {
	const q = new URLSearchParams({ liveId, path, token: token() });
	if (dl) q.set("dl", "1");
	return `/api/file?${q}`;
}

export function downloadFile(liveId: string, path: string): void {
	const a = document.createElement("a");
	a.href = fileUrl(liveId, path, true);
	a.download = path.split(/[\\/]/).pop() ?? "file";
	document.body.appendChild(a);
	a.click();
	a.remove();
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
export const isImagePath = (p: string): boolean => IMAGE_EXT.test(p);

export interface AttachedFile {
	name: string;
	size: number;
	/** Where the agent can read it on the PC that runs omp. */
	path: string;
}

/** The desktop app knows where a dropped file lives; a browser does not. */
function localPath(file: File): string | undefined {
	try {
		return (window as unknown as { ompDesktop?: { pathFor: (f: File) => string } }).ompDesktop?.pathFor(file) || undefined;
	} catch {
		return undefined;
	}
}

/** Makes a file reachable by the agent: its own path in the desktop app, otherwise an upload to the PC. */
export async function attachFile(file: File): Promise<AttachedFile> {
	const local = localPath(file);
	if (local) return { name: file.name, size: file.size, path: local };
	const res = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "x-ompui-token": token(), "content-type": "application/octet-stream" }, body: file });
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(body.error ? t(String(body.error)) : t("파일을 올리지 못했습니다."));
	return { name: body.name ?? file.name, size: file.size, path: body.path };
}

/** A Windows path as the session's omp sees it (omp inside WSL reads drives under /mnt). */
export function sessionPath(path: string, live: LiveState | undefined): string {
	const drive = /^([A-Za-z]):[\\/](.*)$/.exec(path);
	if (!live?.env?.startsWith("wsl:") || !drive) return path;
	return `/mnt/${drive[1].toLowerCase()}/${drive[2].replace(/\\/g, "/")}`;
}

export function fileSize(n: number): string {
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
	return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
