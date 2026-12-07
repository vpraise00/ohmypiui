// App updates: looks at the project's latest GitHub release, downloads its installer and
// hands it to the desktop shell. Nothing is downloaded until the user asks for it.
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import type { UpdateState } from "../shared/types";

const REPO = "vpraise00/ohmypiui";
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
/** Installers are taken from this project's releases only. */
const ASSET_PREFIX = `https://github.com/${REPO}/releases/download/`;
const CHECK_EVERY = 3600_000;
/** A window that opens or comes back looks again when the last look is older than this. */
const STALE_AFTER = 10 * 60_000;
const MAX_SIZE = 1024 * 1024 * 1024;

const parse = (v: string): number[] | null => {
	const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
	return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
export function newer(candidate: string, current: string): boolean {
	const a = parse(candidate);
	const b = parse(current);
	if (!a || !b) return false;
	for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
	return false;
}

export class Updater extends EventEmitter {
	private state: UpdateState;
	private asset: { url: string; size: number; sha256?: string } | null = null;
	private timer: NodeJS.Timeout | null = null;
	private first: NodeJS.Timeout | null = null;
	private busy = false;
	private lastTry?: number;
	private abort: AbortController | null = null;

	/** `canInstall`: this is the installed Windows app, so the installer can replace it. */
	constructor(private current: string, private dir: string, private canInstall: boolean) {
		super();
		this.state = { status: "none", current, canInstall };
	}

	get(): UpdateState {
		return this.state;
	}
	private set(patch: Partial<UpdateState>): void {
		this.state = { ...this.state, ...patch };
		this.emit("change", this.state);
	}

	/** Checks shortly after start and then a few times a day. */
	watch(): void {
		this.first = setTimeout(() => void this.check().catch(() => undefined), 15_000);
		this.timer = setInterval(() => void this.check().catch(() => undefined), CHECK_EVERY);
		this.first.unref?.();
		this.timer.unref?.();
		this.sweep();
	}
	stop(): void {
		if (this.first) clearTimeout(this.first);
		if (this.timer) clearInterval(this.timer);
		this.abort?.abort();
	}

	/** Looks again unless it just did. Errors (offline, rate limit) are for the next try. */
	refresh(): void {
		if (this.timer && Date.now() - (this.lastTry ?? 0) > STALE_AFTER) void this.check().catch(() => undefined);
	}

	/** Installers of versions this app already is, or is past, are no longer needed. */
	private sweep(): void {
		try {
			for (const f of fs.readdirSync(this.dir)) {
				const v = /^OhmyPiUI-Setup-(\d+\.\d+\.\d+)\.exe(\.part)?$/.exec(f);
				if (!v || f.endsWith(".part") || !newer(v[1], this.current)) fs.rmSync(path.join(this.dir, f), { force: true });
			}
		} catch {
			/* no folder yet */
		}
	}

	async check(): Promise<UpdateState> {
		if (this.busy || this.state.status === "downloading") return this.state;
		this.busy = true;
		this.lastTry = Date.now();
		try {
			const res = await fetch(API, { headers: { Accept: "application/vnd.github+json", "User-Agent": "OhmyPiUI" }, signal: AbortSignal.timeout(15_000) });
			if (!res.ok) throw new Error(`GitHub ${res.status}`);
			const rel = (await res.json()) as any;
			const version = String(rel.tag_name ?? "").replace(/^v/, "");
			if (!newer(version, this.current)) {
				if (this.state.status !== "none" || this.state.checkedAt === undefined) this.set({ status: "none", version: undefined, error: undefined, checkedAt: Date.now() });
				else this.state = { ...this.state, checkedAt: Date.now() };
				return this.state;
			}
			const name = `OhmyPiUI-Setup-${version}.exe`;
			const a = (rel.assets ?? []).find((x: any) => x?.name === name);
			const url = String(a?.browser_download_url ?? "");
			this.asset = a && url.startsWith(ASSET_PREFIX) && a.size > 0 && a.size < MAX_SIZE ? { url, size: a.size, sha256: /^sha256:([0-9a-f]{64})$/.exec(String(a.digest ?? ""))?.[1] } : null;
			const page = typeof rel.html_url === "string" && rel.html_url.startsWith(`https://github.com/${REPO}/`) ? rel.html_url : `https://github.com/${REPO}/releases/latest`;
			// The same version found again keeps what was already downloaded.
			if (this.state.version === version && (this.state.status === "ready" || this.state.status === "available")) return this.state;
			const file = path.join(this.dir, name);
			const have = this.asset && fs.existsSync(file) && fs.statSync(file).size === this.asset.size;
			this.set({ status: have ? "ready" : "available", version, page, size: this.asset?.size, received: undefined, error: undefined, canInstall: this.canInstall && !!this.asset, checkedAt: Date.now() });
			return this.state;
		} finally {
			this.busy = false;
		}
	}

	async download(): Promise<void> {
		if (this.state.status === "downloading" || this.state.status === "ready") return;
		const asset = this.asset;
		const version = this.state.version;
		if (!asset || !version || !this.state.canInstall) throw new Error("이 환경에서는 앱 안에서 업데이트할 수 없습니다. 릴리스 페이지에서 내려받으세요.");
		fs.mkdirSync(this.dir, { recursive: true });
		const file = path.join(this.dir, `OhmyPiUI-Setup-${version}.exe`);
		const part = `${file}.part`;
		this.abort = new AbortController();
		this.set({ status: "downloading", received: 0, error: undefined });
		try {
			const res = await fetch(asset.url, { headers: { "User-Agent": "OhmyPiUI" }, signal: this.abort.signal });
			if (!res.ok || !res.body) throw new Error(`다운로드 실패 (${res.status})`);
			const out = fs.createWriteStream(part);
			const hash = createHash("sha256");
			let received = 0;
			let shown = 0;
			try {
				for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
					received += chunk.length;
					if (received > asset.size) throw new Error("받은 파일이 릴리스에 적힌 크기보다 큽니다.");
					hash.update(chunk);
					if (!out.write(chunk)) await new Promise<void>(r => out.once("drain", () => r()));
					if (Date.now() - shown > 250) {
						shown = Date.now();
						this.set({ received });
					}
				}
			} finally {
				await new Promise<void>(r => out.end(() => r()));
			}
			if (received !== asset.size) throw new Error("받은 파일의 크기가 릴리스와 다릅니다.");
			if (asset.sha256 && hash.digest("hex") !== asset.sha256) throw new Error("받은 파일이 릴리스의 체크섬과 다릅니다.");
			fs.renameSync(part, file);
			this.set({ status: "ready", received });
		} catch (err: any) {
			fs.rmSync(part, { force: true });
			this.set({ status: "available", received: undefined, error: String(err?.message ?? err) });
			throw err;
		} finally {
			this.abort = null;
		}
	}

	/** The downloaded installer, once it is complete. */
	installer(): string {
		if (this.state.status !== "ready" || !this.state.version) throw new Error("먼저 업데이트를 내려받아야 합니다.");
		const file = path.join(this.dir, `OhmyPiUI-Setup-${this.state.version}.exe`);
		if (!fs.existsSync(file)) {
			this.set({ status: "available", received: undefined });
			throw new Error("내려받은 설치 파일이 없습니다. 다시 내려받으세요.");
		}
		return file;
	}
}
