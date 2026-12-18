// Bridge server: static UI over HTTP, everything else over one WebSocket.
// Loopback-only unless the user turns Remote Control on.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { type WebSocket, WebSocketServer } from "ws";
import type { AppConfig, Hello, MobileLink, MobileStatus, OmpInfo, Push, RemoteStatus } from "../shared/types";
import { APP_DIR, loadConfig, rememberProject, saveConfig } from "./appconfig";
import * as cli from "./cli";
import { SessionHub } from "./hub";
import { ARTIFACT_TOOL, artifactToolResult } from "./artifact-tool";
import { ARTIFACT_GUIDE, ARTIFACT_TOOL_GUIDE, ArtifactLibrary, RESET_GUIDE } from "./artifacts";
import { describeOmp, MOCK_HOME, type OmpCommand } from "./locate";
import { discoverSources, fromOmpPath, type Source, sourceCommand, toOmpPath } from "./sources";
import { isSessionPath, listSessions, readSessionSafe, sessionCwd } from "./store";
import { AgentBrowser } from "./browser";
import * as plugins from "./plugins";
import { Terminals } from "./terminal";
import { Updater } from "./update";

declare const __APP_VERSION__: string;
/** Set from package.json when the server is bundled. */
const VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";
const here = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(here, "..", "dist");
/** The Android app, when it has been built (npm run build:android). */
const APK_FILE = path.resolve(here, "..", "dist-android", "ompui.apk");
const ANDROID_PACKAGE = "dev.ohmypiui.remote";
const DOWNLOAD_TTL_MS = 10 * 60_000;
// A browser may ask for the file more than once per tap (navigation, then its download manager,
// then retries), so the cap is a flood guard rather than a count of installs.
const DOWNLOAD_MAX = 40;

const MIME: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".ico": "image/x-icon",
	".json": "application/json",
	".woff2": "font/woff2",
};

export interface ServerOptions {
	demo?: boolean;
	port?: number;
	electron?: boolean;
	pickFolder?: () => Promise<string | null>;
	/** Draws attention to the desktop window (taskbar flash) for a notification. */
	attention?: () => void;
	/** Fixed local token, for development and automated checks only. */
	token?: string;
	/** Desktop shell, installed app only: runs the downloaded installer and quits. */
	installUpdate?: (file: string) => void;
	/** Version to compare releases against, for automated checks only. */
	version?: string;
}

interface Client {
	ws: WebSocket;
	role: "local" | "remote";
	deviceId?: string;
	/** Has the Browser panel open: screencast frames go only to these. */
	watch?: boolean;
}

interface Device {
	id: string;
	name: string;
	token: string;
	pairedAt: number;
	lastSeen: number;
}

/** RPC commands a paired remote device may not send. */
const REMOTE_BLOCKED_RPC = new Set(["login", "logout", "bash", "set_host_tools", "set_host_uri_schemes", "export_html", "open_session"]);
/** Bridge ops available to remote devices: conversation control only. */
const REMOTE_OPS = new Set(["hello", "sessions.list", "sessions.read", "live.list", "live.start", "live.rpc", "live.rewind", "live.ui", "live.stop", "fs.readText", "device.forget", "usage.get", "artifacts.list", "artifacts.get", "artifacts.sync", "media.urls", "browser.watch"]);

/** Files attached from a browser are kept here; the agent is given their path. */
const UPLOAD_DIR = path.join(APP_DIR, "uploads");
const UPLOAD_MAX = 100 * 1024 * 1024;
/** Types shown inline in the conversation; everything else is only ever downloaded. */
const INLINE_IMAGE: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".avif": "image/avif" };
/** What an artifact may embed from the project folder. */
const MEDIA_TYPES: Record<string, string> = { ...INLINE_IMAGE, ".svg": "image/svg+xml", ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".ogv": "video/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".flac": "audio/flac", ".vtt": "text/vtt" };

function within(root: string, full: string): boolean {
	const a = path.resolve(root) + path.sep;
	const b = path.resolve(full);
	return process.platform === "win32" ? b.toLowerCase().startsWith(a.toLowerCase()) : b.startsWith(a);
}

function safeEqual(a: string, b: string): boolean {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

function isLoopback(addr: string | undefined): boolean {
	return !!addr && (addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1");
}

/** Tailscale gives every device an address in 100.64.0.0/10 that stays the same on any network. */
const isTailscale = (address: string): boolean => {
	const [a, b] = address.split(".").map(Number);
	return a === 100 && b >= 64 && b <= 127;
};

/** This PC's addresses: the home network first, virtual switches (WSL, Hyper-V) after it, Tailscale last. */
function netAddresses(): { address: string; kind: "lan" | "tailscale" }[] {
	const out: { address: string; kind: "lan" | "tailscale"; rank: number }[] = [];
	for (const [name, list] of Object.entries(os.networkInterfaces()))
		for (const a of list ?? []) {
			if (a.family !== "IPv4" || a.internal) continue;
			const ts = isTailscale(a.address);
			out.push({ address: a.address, kind: ts ? "tailscale" : "lan", rank: ts ? 2 : /^vEthernet|^docker|^br-|^veth|virtual/i.test(name) ? 1 : 0 });
		}
	return out.sort((x, y) => x.rank - y.rank).map(({ address, kind }) => ({ address, kind }));
}
const lanAddresses = (): string[] => netAddresses().filter(a => a.kind === "lan").map(a => a.address);

export async function startServer(opts: ServerOptions = {}) {
	const config: AppConfig = loadConfig();
	// Demo sessions are made up, so their artifacts stay out of the real library.
	const library = new ArtifactLibrary(path.join(opts.demo || config.demo ? MOCK_HOME : APP_DIR, "artifacts"));
	const localToken = opts.token || randomBytes(24).toString("base64url");
	const hub = new SessionHub();
	const terminals = new Terminals();
	const agentBrowser = new AgentBrowser(path.join(APP_DIR, "agent-browser"));
	const browserOn = () => !!agentBrowser.exe && config.browserView !== false && !opts.demo && !config.demo;
	const clients = new Set<Client>();
	const updater = new Updater(opts.version || VERSION, path.join(APP_DIR, "updates"), !!opts.installUpdate || !!opts.version);

	let ompInfo: OmpInfo;
	let omp: OmpCommand | null;
	({ info: ompInfo, omp } = await describeOmp(config, !!opts.demo));

	// Session sources: this PC first; WSL distros and the rest are found in the background
	// because probing a stopped distro has to boot it.
	let sources: Source[] = [{ id: "local", kind: "local", label: "이 PC", agentDir: ompInfo.agentDir, canRun: true }];
	let sourceScan = 0;
	const refreshSources = async (): Promise<void> => {
		const scan = ++sourceScan;
		sources = [{ id: "local", kind: "local", label: "이 PC", agentDir: ompInfo.agentDir, canRun: true }, ...sources.filter(s => s.id !== "local")];
		const found = await discoverSources(config, ompInfo).catch(() => null);
		if (!found || scan !== sourceScan) return;
		sources = found;
		broadcast(c => ({ ev: "hello.changed", hello: hello(c.role) }));
		broadcast({ ev: "sessions.changed" });
	};
	const sourceOfPath = (file: unknown): Source | undefined => (typeof file === "string" ? sources.find(s => isSessionPath(s.agentDir, file)) : undefined);
	const publicSources = () => sources.map(({ id, kind, label, agentDir, canRun, note }) => ({ id, kind, label, agentDir, canRun, note }));

	const hello = (role: "local" | "remote"): Hello => ({
		role,
		omp: ompInfo,
		// Remote devices get no local paths beyond what sessions already reveal.
		config: role === "local" ? config : { recentProjects: config.recentProjects, approvalMode: config.approvalMode },
		home: os.homedir(),
		platform: process.platform,
		electron: !!opts.electron && role === "local",
		version: VERSION,
		sources: publicSources(),
		shells: role === "local" && terminals.available ? terminals.shells(sources) : [],
		browser: !!agentBrowser.exe,
		update: role === "local" ? updater.get() : undefined,
	});

	const needOmp = (): OmpCommand => {
		if (!omp) throw new Error("omp 실행 파일을 찾지 못했습니다. 설정 › 일반에서 경로를 지정하거나 데모 모드를 켜세요.");
		return omp;
	};

	/**
	 * The omp the settings screens talk to. Normally this PC's; when the user's CLI lives in a WSL
	 * distro and they chose it, that one, so that logins and settings are the CLI's own.
	 */
	let firstScan: Promise<void> = Promise.resolve();
	const main = async (): Promise<{ omp: OmpCommand; agentDir: string }> => {
		const id = config.primaryEnv;
		if (!id || id === "local" || opts.demo) return { omp: needOmp(), agentDir: ompInfo.agentDir };
		// Distros are found in the background at startup: wait rather than answer from the wrong store.
		if (!sources.some(x => x.id === id)) await Promise.race([firstScan, new Promise(r => setTimeout(r, 25_000))]);
		const src = sources.find(x => x.id === id);
		const o = src?.canRun ? sourceCommand(src, omp) : null;
		if (!src || !o) throw new Error("기본 omp 환경을 찾을 수 없습니다. 설정 › 일반에서 다시 고르세요.");
		return { omp: o, agentDir: src.agentDir };
	};

	const broadcast = (push: Push | ((c: Client) => Push), filter?: (c: Client) => boolean) => {
		for (const c of clients) {
			if (filter && !filter(c)) continue;
			if (c.ws.readyState !== c.ws.OPEN) continue;
			c.ws.send(JSON.stringify(typeof push === "function" ? push(c) : push));
		}
	};

	hub.on("frame", (liveId: string, frame: any) =>
		broadcast({ ev: "live", liveId, frame }, c => liveId !== "util" || c.role === "local"),
	);
	hub.on("added", live => broadcast({ ev: "live.added", live }, c => live.kind !== "util" || c.role === "local"));
	hub.on("removed", (liveId: string) => broadcast({ ev: "live.removed", liveId }));
	agentBrowser.on("targets", () => broadcast({ ev: "browser.targets", targets: agentBrowser.targets() }));
	agentBrowser.on("frame", frame => broadcast({ ev: "browser.frame", frame }, c => !!c.watch));
	terminals.on("data", (id: string, data: string) => broadcast({ ev: "term.data", term: id, data }, c => c.role === "local"));
	terminals.on("exit", (id: string, code: number) => broadcast({ ev: "term.exit", term: id, code }, c => c.role === "local"));
	let sessionsTimer: NodeJS.Timeout | undefined;
	hub.on("sessions.changed", () => {
		clearTimeout(sessionsTimer);
		sessionsTimer = setTimeout(() => broadcast({ ev: "sessions.changed" }), 400);
	});

	// ── Remote Control ──────────────────────────────────────────────────────
	const devicesFile = path.join(APP_DIR, "devices.json");
	let devices: Device[] = [];
	try {
		devices = JSON.parse(fs.readFileSync(devicesFile, "utf8"));
	} catch {
		/* none paired yet */
	}
	const saveDevices = () => {
		fs.mkdirSync(APP_DIR, { recursive: true });
		fs.writeFileSync(devicesFile, JSON.stringify(devices, null, "\t"), { mode: 0o600 });
	};
	let remoteServer: http.Server | null = null;
	let remotePort: number | undefined;
	let pairCode = "";
	let pairFailures = 0;
	const newCode = () => {
		pairCode = String(randomInt(0, 1_000_000)).padStart(6, "0");
		pairFailures = 0;
	};

	const remoteStatus = async (): Promise<RemoteStatus> => {
		const found = remoteServer && remotePort ? netAddresses().map(a => ({ url: `http://${a.address}:${remotePort}/`, kind: a.kind })) : [];
		const urls = found.map(a => a.url);
		const addresses = await Promise.all(found.map(async a => ({ ...a, qr: await QRCode.toDataURL(a.url, { margin: 1, width: 220 }) })));
		return {
			enabled: !!remoteServer,
			port: remotePort,
			urls,
			addresses,
			code: remoteServer ? pairCode : undefined,
			qr: addresses[0]?.qr,
			devices: devices.map(d => ({
				id: d.id,
				name: d.name,
				pairedAt: d.pairedAt,
				lastSeen: d.lastSeen,
				online: [...clients].some(c => c.deviceId === d.id),
			})),
		};
	};
	const remoteChanged = async () => {
		const status = await remoteStatus();
		broadcast({ ev: "remote.changed", status }, c => c.role === "local");
	};

	// ── Phone app download ──────────────────────────────────────────────────
	// The QR code carries one random, short-lived token that unlocks the download page and
	// the APK, and nothing else: no pairing code, no device token. Pairing stays a separate
	// step with the 6-digit code.
	let apkCache: { mtime: number; size: number; sha256: string } | null = null;
	const apkInfo = () => {
		try {
			const st = fs.statSync(APK_FILE);
			if (!apkCache || apkCache.mtime !== st.mtimeMs)
				apkCache = { mtime: st.mtimeMs, size: st.size, sha256: createHash("sha256").update(fs.readFileSync(APK_FILE)).digest("hex") };
			return apkCache;
		} catch {
			apkCache = null;
			return null;
		}
	};
	let download: { token: string; expires: number; left: number; misses: number } | null = null;
	const mobileStatus = (): MobileStatus => {
		const apk = apkInfo();
		return { available: !!apk, size: apk?.size, sha256: apk?.sha256, builtAt: apk?.mtime, remoteEnabled: !!remoteServer };
	};
	const downloadFor = (token: string) => {
		if (!download) return null;
		if (Date.now() > download.expires) {
			download = null;
			return null;
		}
		if (!safeEqual(token, download.token)) {
			// Guessing guard: a handful of wrong tokens ends the current link.
			if (++download.misses >= 10) download = null;
			return null;
		}
		return download;
	};
	const esc = (v: string) => v.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
	const downloadPage = (token: string, host: string): string => {
		const apk = apkInfo();
		const base = `http://${host}/`;
		const open = `intent://connect?u=${encodeURIComponent(base)}#Intent;scheme=ompui;package=${ANDROID_PACKAGE};end`;
		const mb = apk ? (apk.size / 1024 / 1024).toFixed(1) : "";
		const hash = apk ? (apk.sha256.match(/.{1,8}/g) ?? []).join(" ") : "";
		const install = apk
			? `<div class="card"><b>1. 앱 설치</b><p class="muted">Android 10 이상 · ${mb} MB · 버전 ${VERSION}</p><a class="btn" href="/m/${esc(token)}/ompui.apk" download="ompui.apk">APK 내려받기</a>
<p class="muted" style="margin-top:12px">내려받은 파일을 열어 설치합니다. 처음에는 설정 화면이 열립니다. 거기서 <b>“이 출처 허용”</b>을 켜고 뒤로 가면 설치가 이어집니다.</p>
<p class="muted">스위치가 꺼진 채 눌리지 않으면(갤럭시): 설정 › 보안 및 개인정보 보호 › <b>보안 위험 자동 차단</b>을 잠시 끄고 다시 시도하세요. 설치 후 다시 켜도 됩니다.</p>
<p class="muted">브라우저가 “안전하지 않은 다운로드”라고 막으면 ‘계속’ 또는 ‘유지’를 누르세요. 같은 Wi-Fi 안에서 PC가 직접 보내는 파일입니다.</p>
<p class="muted">파일 지문(SHA-256) — PC 화면에 표시된 값과 같은지 확인하세요.</p><div class="hash">${hash}</div></div>
<div class="card"><b>2. PC에 연결</b><p class="muted">설치가 끝나면 아래 버튼으로 앱을 열고, PC 화면의 6자리 페어링 코드를 입력합니다.</p><a class="btn" href="${esc(open)}">앱에서 열기</a></div>`
			: `<div class="card"><b>앱 파일이 아직 없습니다</b><p class="muted">PC에서 <code>npm run build:android</code>로 앱을 빌드하면 이 화면에서 내려받을 수 있습니다. 그 전에는 브라우저로 접속해 같은 화면을 쓸 수 있습니다.</p></div>`;
		return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="referrer" content="no-referrer"><title>OhmyPiUI 앱 받기</title><style>
:root{color-scheme:light dark}body{margin:0;font:16px/1.55 system-ui,sans-serif;background:#f6f5f2;color:#1f1e1c}
@media(prefers-color-scheme:dark){body{background:#1b1a18;color:#ecebe6}.card{background:#242320!important;border-color:#37352f!important}.hash{background:#1f1e1c!important}a.b2{color:#ecebe6!important;border-color:#4a4740!important}}
main{max-width:520px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) 20px 40px}h1{font-size:22px;margin:0 0 4px;display:flex;align-items:center}
.mark{display:inline-grid;place-items:center;width:34px;height:34px;border-radius:9px;background:#d14a28;color:#fff;font-weight:700;margin-right:10px}
.card{background:#fff;border:1px solid #e0ddd5;border-radius:14px;padding:18px;margin-top:16px}.muted{opacity:.72;font-size:14px;margin:6px 0 0}
a.btn{display:block;text-align:center;padding:14px;border-radius:11px;background:#d14a28;color:#fff;text-decoration:none;font-weight:650;margin-top:12px}a.b2{background:none;color:#1f1e1c;border:1px solid #cbc7bd}
.hash{font:12.5px/1.6 ui-monospace,monospace;word-break:break-all;background:#f3f1ec;border-radius:8px;padding:10px;margin-top:8px}</style></head><body><main>
<h1><span class="mark">π</span>OhmyPiUI 리모트</h1><p class="muted">PC에서 실행 중인 omp 세션을 휴대폰에서 보고 이어서 작업합니다.</p>
${install}
<div class="card"><b>설치 없이 쓰기</b><p class="muted">이 브라우저에서 바로 접속합니다. 페어링 코드가 필요합니다.</p><a class="btn b2" href="/">브라우저로 열기</a></div>
<p class="muted" style="margin-top:18px">이 주소는 10분 뒤 만료됩니다. 같은 Wi-Fi에 있을 때만 열립니다.</p></main></body></html>`;
	};
	const serveDownload = (url: URL, req: http.IncomingMessage, res: http.ServerResponse): boolean => {
		if (!url.pathname.startsWith("/m/")) return false;
		const m = /^\/m\/([A-Za-z0-9_-]{16,64})(\/ompui\.apk)?$/.exec(url.pathname);
		res.setHeader("cache-control", "no-store");
		res.setHeader("referrer-policy", "no-referrer");
		res.setHeader("x-content-type-options", "nosniff");
		res.setHeader("x-frame-options", "DENY");
		const link = m && req.method === "GET" ? downloadFor(m[1]) : null;
		if (!m || !link) {
			res.statusCode = 404;
			res.setHeader("content-type", "text/plain; charset=utf-8");
			res.end("링크가 만료되었거나 올바르지 않습니다. PC의 설정 › 리모트에서 QR 코드를 다시 만드세요.");
			return true;
		}
		if (!m[2]) {
			res.setHeader("content-type", "text/html; charset=utf-8");
			res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
			res.end(downloadPage(m[1], req.headers.host ?? ""));
			return true;
		}
		const apk = apkInfo();
		if (!apk || link.left <= 0) {
			res.statusCode = apk ? 429 : 404;
			res.setHeader("content-type", "text/plain; charset=utf-8");
			res.end(apk ? "이 링크의 내려받기 횟수를 모두 썼습니다. QR 코드를 다시 만드세요." : "앱 파일이 없습니다.");
			return true;
		}
		link.left--;
		res.setHeader("content-type", "application/vnd.android.package-archive");
		res.setHeader("content-length", String(apk.size));
		res.setHeader("content-disposition", 'attachment; filename="ompui.apk"');
		fs.createReadStream(APK_FILE).pipe(res);
		return true;
	};

	/** Same rule as the WebSocket: the local token from loopback, or a paired device's token. */
	const roleOf = (req: http.IncomingMessage, url: URL): "local" | "remote" | null => {
		const token = String(req.headers["x-ompui-token"] ?? url.searchParams.get("token") ?? "");
		if (!token) return null;
		if (isLoopback(req.socket.remoteAddress) && safeEqual(token, localToken)) return "local";
		return remoteServer && devices.some(d => safeEqual(d.token, token)) ? "remote" : null;
	};

	/** A file of a running session: inside its project folder, or one of this app's uploads. */
	const sessionFile = (liveId: string, rel: string): string => {
		const live = hub.get(liveId);
		if (!live) throw new Error("세션을 찾을 수 없습니다.");
		const src = sources.find(s => s.id === live.env);
		const base = fromOmpPath(src, live.cwd);
		const full = path.resolve(base, rel.startsWith("/") ? fromOmpPath(src, rel) : rel);
		if (!within(base, full) && !within(UPLOAD_DIR, full)) throw new Error("프로젝트 폴더 밖의 파일입니다.");
		return full;
	};

	// ── media for artifacts ──
	// An artifact runs in a sandboxed frame that must never see this app's token. Pictures, video
	// and audio it shows are reached through links that each open exactly one file: the link is
	// that file's path signed with a key that only lives as long as this server.
	const mediaKey = randomBytes(32);
	const mediaSign = (full: string) => createHmac("sha256", mediaKey).update(full).digest("base64url");
	const mediaLink = (full: string) => `/media/${mediaSign(full)}/${Buffer.from(full, "utf8").toString("base64url")}/${encodeURIComponent(path.basename(full))}`;
	/** Where relative paths of an artifact start: its session's folder, or the one recorded in the library. */
	const mediaRoot = (m: { liveId?: unknown; key?: unknown }): { base: string; src?: Source } => {
		if (typeof m.liveId === "string" && hub.get(m.liveId)) {
			const live = hub.get(m.liveId)!;
			const src = sources.find(s => s.id === live.env);
			return { base: fromOmpPath(src, live.cwd), src };
		}
		const item = library.get(String(m.key ?? "")).item;
		if (!item.cwd) throw new Error("이 아티팩트의 프로젝트 폴더를 알 수 없습니다.");
		const src = sources.find(s => s.id === item.env);
		return { base: fromOmpPath(src, item.cwd), src };
	};
	const mediaUrls = (m: any): Record<string, { url: string; file: string; type: string } | null> => {
		const { base, src } = mediaRoot(m);
		const from = typeof m.base === "string" && m.base ? path.resolve(base, m.base.startsWith("/") ? fromOmpPath(src, m.base) : m.base) : base;
		const out: Record<string, { url: string; file: string; type: string } | null> = {};
		for (const p of (Array.isArray(m.paths) ? m.paths : []).slice(0, 200)) {
			if (typeof p !== "string" || !p) continue;
			out[p] = null;
			try {
				const clean = decodeURI(p.replace(/^file:\/\/\/?/i, "").split(/[?#]/)[0]);
				const full = path.resolve(from, clean.startsWith("/") ? fromOmpPath(src, clean) : clean);
				const type = MEDIA_TYPES[path.extname(full).toLowerCase()];
				// Only media, and only from the project folder or this app's uploads.
				if (!type || (!within(base, full) && !within(UPLOAD_DIR, full)) || !fs.statSync(full).isFile()) continue;
				out[p] = { url: mediaLink(full), file: full, type };
			} catch {
				/* missing or unreadable: left as it is */
			}
		}
		return out;
	};
	const serveMedia = (url: URL, req: http.IncomingMessage, res: http.ServerResponse): boolean => {
		const m = /^\/media\/([A-Za-z0-9_-]{43})\/([A-Za-z0-9_-]+)\//.exec(url.pathname);
		if (!url.pathname.startsWith("/media/")) return false;
		res.setHeader("x-content-type-options", "nosniff");
		res.setHeader("content-security-policy", "default-src 'none'; sandbox");
		try {
			if (!m) throw new Error("bad link");
			const full = Buffer.from(m[2], "base64url").toString("utf8");
			if (!safeEqual(mediaSign(full), m[1])) throw new Error("bad link");
			const type = MEDIA_TYPES[path.extname(full).toLowerCase()];
			const st = fs.statSync(full);
			if (!type || !st.isFile()) throw new Error("not media");
			res.setHeader("content-type", type);
			res.setHeader("accept-ranges", "bytes");
			res.setHeader("cache-control", "private, max-age=300");
			// Video seeks by asking for byte ranges.
			const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
			let start = 0;
			let end = st.size - 1;
			if (range && (range[1] || range[2])) {
				if (range[1]) {
					start = Number(range[1]);
					if (range[2]) end = Math.min(end, Number(range[2]));
				} else start = Math.max(0, st.size - Number(range[2]));
				if (start > end || start >= st.size) {
					res.statusCode = 416;
					res.setHeader("content-range", `bytes */${st.size}`);
					res.end();
					return true;
				}
				res.statusCode = 206;
				res.setHeader("content-range", `bytes ${start}-${end}/${st.size}`);
			}
			res.setHeader("content-length", end - start + 1);
			if (st.size === 0) res.end();
			else fs.createReadStream(full, { start, end }).on("error", () => res.destroy()).pipe(res);
		} catch {
			res.statusCode = 404;
			res.end();
		}
		return true;
	};

	const serveApi = (url: URL, req: http.IncomingMessage, res: http.ServerResponse): boolean => {
		if (!url.pathname.startsWith("/api/")) return false;
		res.setHeader("x-content-type-options", "nosniff");
		res.setHeader("cache-control", "no-store");
		const fail = (code: number, message: string) => {
			res.statusCode = code;
			res.setHeader("content-type", "application/json");
			res.end(JSON.stringify({ error: message }));
		};
		if (!roleOf(req, url)) {
			fail(401, "인증이 필요합니다.");
			return true;
		}
		if (req.method === "GET" && url.pathname === "/api/file") {
			try {
				const full = sessionFile(url.searchParams.get("liveId") ?? "", url.searchParams.get("path") ?? "");
				const st = fs.statSync(full);
				if (!st.isFile()) throw new Error("파일이 아닙니다.");
				const inline = url.searchParams.get("dl") ? undefined : INLINE_IMAGE[path.extname(full).toLowerCase()];
				res.setHeader("content-type", inline ?? "application/octet-stream");
				res.setHeader("content-length", st.size);
				// Anything that is not a plain image is forced to download, so a file the agent wrote
				// can never run as a page of this origin.
				if (!inline) res.setHeader("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(full))}`);
				res.setHeader("content-security-policy", "default-src 'none'; sandbox");
				fs.createReadStream(full).on("error", () => res.destroy()).pipe(res);
			} catch (err: any) {
				fail(err?.code === "ENOENT" ? 404 : 400, err?.code === "ENOENT" ? "파일이 없습니다." : String(err?.message ?? err));
			}
			return true;
		}
		if (req.method === "POST" && url.pathname === "/api/upload") {
			// The name is only a label: strip any path and odd characters, and store under a random folder.
			const name = path.basename(String(url.searchParams.get("name") ?? "file")).replace(/[^\p{L}\p{N}._ ()-]/gu, "_").slice(0, 120) || "file";
			if (Number(req.headers["content-length"] ?? 0) > UPLOAD_MAX) {
				fail(413, "파일이 너무 큽니다 (100MB 초과).");
				return true;
			}
			const dir = path.join(UPLOAD_DIR, randomBytes(6).toString("hex"));
			fs.mkdirSync(dir, { recursive: true });
			const full = path.join(dir, name);
			const out = fs.createWriteStream(full);
			let size = 0;
			let failed = false;
			req.on("data", (d: Buffer) => {
				size += d.length;
				if (size > UPLOAD_MAX && !failed) {
					failed = true;
					out.destroy();
					fs.rmSync(dir, { recursive: true, force: true });
					fail(413, "파일이 너무 큽니다 (100MB 초과).");
					req.destroy();
				}
			});
			req.pipe(out);
			out.on("finish", () => {
				if (failed) return;
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify({ path: full, name, size }));
			});
			out.on("error", () => !failed && fail(500, "파일을 저장하지 못했습니다."));
			return true;
		}
		fail(404, "알 수 없는 요청입니다.");
		return true;
	};

	// ── HTTP ────────────────────────────────────────────────────────────────
	const handleHttp = (req: http.IncomingMessage, res: http.ServerResponse) => {
		const url = new URL(req.url ?? "/", "http://x");
		if (serveDownload(url, req, res)) return;
		if (serveApi(url, req, res)) return;
		if (req.method === "POST" && url.pathname === "/pair") {
			let body = "";
			req.on("data", d => {
				body += d;
				if (body.length > 4096) req.destroy();
			});
			req.on("end", () => {
				res.setHeader("content-type", "application/json");
				let parsed: any = {};
				try {
					parsed = JSON.parse(body);
				} catch {
					/* treated as a wrong code */
				}
				if (!remoteServer || !pairCode || !safeEqual(String(parsed.code ?? ""), pairCode)) {
					if (remoteServer && ++pairFailures >= 5) {
						newCode(); // brute-force guard: five misses rotate the code
						void remoteChanged();
					}
					res.statusCode = 403;
					res.end(JSON.stringify({ error: "페어링 코드가 올바르지 않습니다." }));
					return;
				}
				const device: Device = {
					id: randomBytes(6).toString("hex"),
					name: String(parsed.name ?? "기기").slice(0, 60),
					token: randomBytes(24).toString("base64url"),
					pairedAt: Date.now(),
					lastSeen: Date.now(),
				};
				devices.push(device);
				saveDevices();
				newCode();
				void remoteChanged();
				res.end(JSON.stringify({ token: device.token }));
			});
			return;
		}
		if (req.method !== "GET") {
			res.statusCode = 405;
			res.end();
			return;
		}
		if (serveMedia(url, req, res)) return;
		const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
		let file = path.join(UI_DIR, rel || "index.html");
		if (!file.startsWith(UI_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(UI_DIR, "index.html");
		fs.readFile(file, (err, data) => {
			if (err) {
				res.statusCode = 404;
				res.end("UI가 빌드되지 않았습니다. npm run build 를 실행하세요.");
				return;
			}
			res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
			res.setHeader("cache-control", "no-store");
			res.setHeader("x-content-type-options", "nosniff");
			res.end(data);
		});
	};

	// ── WebSocket ───────────────────────────────────────────────────────────
	const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
	const handleUpgrade = (req: http.IncomingMessage, socket: any, head: Buffer) => {
		const url = new URL(req.url ?? "/", "http://x");
		const token = url.searchParams.get("token") ?? "";
		let role: "local" | "remote" | null = null;
		let device: Device | undefined;
		if (token && isLoopback(req.socket.remoteAddress) && safeEqual(token, localToken)) role = "local";
		else if (token && remoteServer) {
			device = devices.find(d => safeEqual(d.token, token));
			if (device) role = "remote";
		}
		if (url.pathname !== "/ws" || !role) {
			socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
			socket.destroy();
			return;
		}
		wss.handleUpgrade(req, socket, head, ws => {
			const client: Client = { ws, role: role!, deviceId: device?.id };
			clients.add(client);
			if (device) {
				device.lastSeen = Date.now();
				saveDevices();
				void remoteChanged();
			}
			ws.on("message", raw => void onMessage(client, String(raw)));
			ws.on("close", () => {
				clients.delete(client);
				if (client.deviceId) void remoteChanged();
			});
		});
	};

	const onMessage = async (client: Client, raw: string) => {
		let msg: any;
		try {
			msg = JSON.parse(raw);
		} catch {
			return;
		}
		const reply = (body: object) => client.ws.readyState === client.ws.OPEN && client.ws.send(JSON.stringify({ id: msg.id, ...body }));
		try {
			if (client.role === "remote" && !REMOTE_OPS.has(msg.op)) throw new Error("원격 기기에서는 사용할 수 없는 기능입니다.");
			reply({ ok: true, data: await handle(client, msg) });
		} catch (err: any) {
			reply({ ok: false, error: String(err?.message ?? err) });
		}
	};

	const visibleLives = (c: Client) => hub.list().filter(l => l.kind !== "util" || c.role === "local");

	// ── usage-limit policy ──────────────────────────────────────────────────
	// omp spends a saved reset on its own when the matching setting is "yes" and asks first when it
	// is "unset"; "no" never spends. With confirmation required, any "yes" is turned back into
	// "unset", so every spend goes through the approval card. Waiting for a usage reset is omp's
	// retry.waitForUsageReset. Both are read by a session when it starts.
	const RESET_KEYS = ["codexResets.autoRedeem5h", "codexResets.autoRedeemWeekly", "claudeResets.autoRedeem5h", "claudeResets.autoRedeemWeekly", "claudeResets.autoRedeemFable"];
	const policyChecked = new Map<string, number>();
	const applyUsagePolicy = async (o: OmpCommand | null, force = false): Promise<void> => {
		if (!o || opts.demo || config.demo) return;
		const id = JSON.stringify(o);
		if (!force && Date.now() - (policyChecked.get(id) ?? 0) < 10 * 60_000) return;
		policyChecked.set(id, Date.now());
		try {
			const values = await cli.configValues(o);
			if (config.resetConfirm !== false) for (const key of RESET_KEYS) if (values[key]?.value === "yes") await cli.configSet(o, key, "unset");
			const wait = config.autoContinue !== false;
			if (values["retry.waitForUsageReset"] && values["retry.waitForUsageReset"].value !== wait) await cli.configSet(o, "retry.waitForUsageReset", String(wait));
		} catch {
			policyChecked.delete(id);
		}
	};
	// The artifact tool is offered wherever artifacts are on; the demo omp has no host tools.
	const artifactTool = (o: OmpCommand) => (o.demo || config.artifactGuide === false ? undefined : { definitions: [ARTIFACT_TOOL], run: (_name: string, args: any) => artifactToolResult(args) });
	const sessionGuide = (tool = false): string | undefined => [config.artifactGuide === false ? "" : tool ? ARTIFACT_TOOL_GUIDE : ARTIFACT_GUIDE, config.resetConfirm === false ? "" : RESET_GUIDE].filter(Boolean).join("\n\n") || undefined;

	const handle = async (client: Client, m: any): Promise<any> => {
		switch (m.op) {
			case "hello":
				if (client.role === "local") updater.refresh();
				return hello(client.role);

			case "app.config.set": {
				Object.assign(config, m.patch ?? {});
				saveConfig(config);
				// The helper omp that answers the settings screens belongs to the environment just left.
				if (m.patch && "primaryEnv" in m.patch) hub.remove("util");
				({ info: ompInfo, omp } = await describeOmp(config, !!opts.demo));
				broadcast(c => ({ ev: "hello.changed", hello: hello(c.role) }));
				broadcast({ ev: "sessions.changed" });
				void refreshSources();
				if (m.patch && ("resetConfirm" in m.patch || "autoContinue" in m.patch)) await applyUsagePolicy(omp, true);
				return hello(client.role);
			}
			// ── artifact library ──────────────────────────────────────────
			case "artifacts.list":
				return { items: library.list() };
			case "artifacts.get":
				return library.get(String(m.key));
			case "media.urls":
				return { urls: mediaUrls(m) };
			case "artifacts.sync": {
				const session = String(m.session ?? "");
				if (!session || !Array.isArray(m.items)) throw new Error("잘못된 요청입니다.");
				if (library.sync({ id: session, title: m.title ? String(m.title) : undefined, cwd: m.cwd ? String(m.cwd) : undefined, env: m.env ? String(m.env) : undefined }, m.items)) broadcast({ ev: "artifacts.changed" });
				return { ok: true };
			}
			case "artifacts.update": {
				const item = library.update(String(m.key), { title: m.title, pinned: m.pinned });
				broadcast({ ev: "artifacts.changed" });
				return { item };
			}
			case "artifacts.delete":
				library.remove(String(m.key));
				broadcast({ ev: "artifacts.changed" });
				return { ok: true };
			case "sources.refresh":
				await refreshSources();
				return { sources: publicSources() };

			// ── sessions ──────────────────────────────────────────────────
			case "sessions.list":
				return { saved: listSessions(sources) };
			case "sessions.read":
				if (!sourceOfPath(m.path)) throw new Error("세션 폴더 밖의 파일은 열 수 없습니다.");
				return readSessionSafe(m.path);
			case "live.list":
				return { lives: visibleLives(client) };
			case "live.start": {
				let cwd: string = m.cwd;
				// Where the session lives decides which omp runs it: this PC's, or the one inside WSL.
				let src: Source | undefined;
				if (m.sessionPath) {
					src = sourceOfPath(m.sessionPath);
					if (!src) throw new Error("세션 폴더 밖의 파일은 열 수 없습니다.");
					const running = hub.findBySessionFile(m.sessionPath);
					if (running) return { liveId: running.liveId };
					cwd = sessionCwd(m.sessionPath) || cwd;
				} else if (m.env) {
					src = sources.find(s => s.id === m.env);
					if (!src) throw new Error("세션 소스를 찾을 수 없습니다.");
					// A folder picked on Windows, for a session that runs inside WSL: say it the distro's way.
					if (src.kind === "wsl" && typeof cwd === "string") {
						const drive = /^([A-Za-z]):[\\/]?(.*)$/.exec(cwd);
						if (src.uncRoot && cwd.toLowerCase().startsWith(src.uncRoot.toLowerCase())) cwd = toOmpPath(src, cwd);
						else if (/^\\\\wsl(\$|\.localhost)\\/i.test(cwd)) throw new Error("다른 WSL 배포판의 폴더입니다.");
						else if (drive) cwd = `/mnt/${drive[1].toLowerCase()}/${drive[2].replace(/\\/g, "/")}`.replace(/\/$/, "");
					}
				}
				const foreign = src && src.id !== "local" ? src : undefined;
				const o = foreign ? sourceCommand(foreign, omp) : needOmp();
				if (!o) throw new Error(foreign?.kind === "wsl" ? `${foreign.label}에 omp가 설치되어 있지 않아 이 세션을 이어갈 수 없습니다.` : "omp 실행 파일을 찾지 못했습니다.");
				// For WSL the folder is a Linux path; check it through the distro's file share.
				const cwdHere = cwd ? fromOmpPath(foreign, cwd) : cwd;
				// A WSL folder that cannot be checked from Windows is left for omp itself to report.
				const unverifiable = foreign?.kind === "wsl" && !!cwd?.startsWith("/") && !fs.existsSync(cwdHere);
				if (!cwd || (!unverifiable && (!fs.existsSync(cwdHere) || !fs.statSync(cwdHere).isDirectory()))) throw new Error(`프로젝트 폴더가 없습니다: ${cwd ?? ""}`);
				const known = config.recentProjects.includes(cwd) || (!!foreign && listSessions([foreign]).some(s => s.cwd === cwd));
				if (client.role === "remote" && !m.sessionPath && !known) throw new Error("원격 기기에서는 최근 프로젝트에서만 새 세션을 시작할 수 있습니다.");
				if (!foreign || foreign.kind !== "wsl") rememberProject(config, cwd);
				const wslSrc = foreign?.kind === "wsl" ? foreign : undefined;
				// Settled before the session reads its settings; a slow or failing check does not block it for long.
				await Promise.race([applyUsagePolicy(o), new Promise(r => setTimeout(r, 8000))]);
				const tool = artifactTool(o);
				// Sessions on this PC are pointed at the app's browser, which starts when one first opens a page.
				const overlay = !foreign && !o.demo && browserOn() ? await agentBrowser.overlayFile().catch(() => null) : null;
				const run = overlay ? { ...o, env: { ...o.env, PI_CONFIG_FILES: [o.env.PI_CONFIG_FILES, overlay].filter(Boolean).join(path.delimiter) } } : o;
				const live = hub.start(run, {
					cwd,
					sessionPath: m.sessionPath,
					approvalMode: config.approvalMode || undefined,
					guide: sessionGuide(!!tool),
					hostTools: tool,
					env: foreign?.id,
					envLabel: foreign?.label,
					paths: wslSrc ? { toOmp: p => toOmpPath(wslSrc, p), fromOmp: p => fromOmpPath(wslSrc, p) } : undefined,
				});
				if (m.wait !== false) await hub.whenReady(live.liveId);
				return { liveId: live.liveId };
			}
			case "live.rpc":
				if (client.role === "remote" && (m.liveId === "util" || REMOTE_BLOCKED_RPC.has(m.cmd?.type)))
					throw new Error("원격 기기에서는 사용할 수 없는 명령입니다.");
				return hub.rpc(m.liveId, m.cmd);
			case "live.rewind":
				if (client.role === "remote" && m.liveId === "util") throw new Error("원격 기기에서는 사용할 수 없는 기능입니다.");
				return hub.rewind(m.liveId, m.fromEnd, m.text);
			case "live.ui":
				if (client.role === "remote" && m.liveId === "util") throw new Error("원격 기기에서는 사용할 수 없는 기능입니다.");
				hub.uiResponse(m.liveId, m.response);
				return {};
			case "live.stop":
				hub.stop(m.liveId);
				return {};
			case "live.remove":
				hub.remove(m.liveId);
				return {};
			case "util.rpc": {
				const id = hub.util((await main()).omp);
				await hub.whenReady(id);
				return hub.rpc(id, m.cmd);
			}

			// ── omp configuration ─────────────────────────────────────────
			case "config.list":
				return cli.configList((await main()).omp);
			case "config.set":
				return cli.configSet((await main()).omp, m.key, m.value);
			case "config.reset":
				return cli.configReset((await main()).omp, m.key);
			case "usage.get":
				return cli.usage((await main()).omp);
			case "accounts.repair":
				return cli.repairAccountPolicies((await main()).omp);
			case "agents.list":
				return { agents: cli.listAgents((await main()).agentDir, config.recentProjects) };
			case "agents.read":
				return cli.readAgent((await main()).agentDir, config.recentProjects, m.path);
			case "agents.save":
				return { path: cli.saveAgent((await main()).agentDir, config.recentProjects, m.agent ?? {}) };
			case "agents.delete":
				cli.deleteAgent((await main()).agentDir, config.recentProjects, m.path);
				return {};
			case "collab.list":
				return cli.collabList((await main()).omp).catch(err => ({ hosts: [], error: String(err.message) }));
			case "collab.link":
				return cli.collabLink((await main()).omp, String(m.hostId), !!m.view);
			case "omp.updateCheck":
				return cli.updateCheck(needOmp());
			case "ext.list": {
				const o = (await main()).omp;
				const [plugins, skills] = await Promise.all([
					cli.pluginList(o).catch(err => ({ error: String(err.message) })),
					cli.skillList(o).catch(err => ({ error: String(err.message) })),
				]);
				return { plugins, skills, local: cli.localSkills((await main()).agentDir), mcp: cli.mcpRead((await main()).agentDir) };
			}
			case "mcp.save":
				cli.mcpWrite((await main()).agentDir, m.servers, Array.isArray(m.disabled) ? m.disabled : []);
				return cli.mcpRead((await main()).agentDir);
			case "app.attention":
				opts.attention?.();
				return {};

			// ── phone app ─────────────────────────────────────────────────
			case "mobile.status":
				return mobileStatus();
			case "mobile.link": {
				const host = lanAddresses()[0];
				if (!remoteServer || !remotePort || !host) throw new Error("먼저 ‘원격 접속 허용’을 켜세요. 휴대폰이 이 PC에 닿을 수 있어야 내려받을 수 있습니다.");
				download = { token: randomBytes(18).toString("base64url"), expires: Date.now() + DOWNLOAD_TTL_MS, left: DOWNLOAD_MAX, misses: 0 };
				const link = `http://${host}:${remotePort}/m/${download.token}`;
				const out: MobileLink = { ...mobileStatus(), url: link, expiresAt: download.expires, qr: await QRCode.toDataURL(link, { margin: 1, width: 260, errorCorrectionLevel: "M" }) };
				return out;
			}
			case "mobile.cancel":
				download = null;
				return {};

			// ── remote control ────────────────────────────────────────────
			case "remote.status":
				return remoteStatus();
			case "remote.enable": {
				if (!remoteServer) {
					const server = http.createServer(handleHttp);
					server.on("upgrade", handleUpgrade);
					const want = Number(m.port ?? config.remotePort ?? 0) || 0;
					await new Promise<void>((resolve, reject) => {
						server.once("error", reject);
						server.listen(want, "0.0.0.0", () => resolve());
					});
					remoteServer = server;
					remotePort = (server.address() as any).port;
					config.remotePort = remotePort;
					saveConfig(config);
					newCode();
				}
				await remoteChanged();
				return remoteStatus();
			}
			case "remote.disable": {
				for (const c of clients) if (c.role === "remote") c.ws.close(4403, "remote disabled");
				remoteServer?.close();
				remoteServer?.closeAllConnections?.();
				remoteServer = null;
				remotePort = undefined;
				download = null;
				await remoteChanged();
				return remoteStatus();
			}
			case "remote.revoke": {
				devices = devices.filter(d => d.id !== m.deviceId);
				saveDevices();
				for (const c of clients) if (c.deviceId === m.deviceId) c.ws.close(4403, "revoked");
				await remoteChanged();
				return remoteStatus();
			}
			case "device.forget": {
				// A paired device giving up its own access; its token stops working at once.
				if (!client.deviceId) return {};
				devices = devices.filter(d => d.id !== client.deviceId);
				saveDevices();
				void remoteChanged();
				setTimeout(() => client.ws.close(4403, "forgotten"), 50);
				return {};
			}
			case "remote.newCode":
				newCode();
				await remoteChanged();
				return remoteStatus();

			// ── plugins (this PC's window only: installing one runs code here) ──
			case "plugins.catalog":
				return plugins.catalog((await main()).omp, path.dirname((await main()).agentDir));
			case "plugins.marketplace.add":
			case "plugins.marketplace.remove":
			case "plugins.marketplace.update":
			case "plugins.install":
			case "plugins.uninstall":
			case "plugins.upgrade":
			case "plugins.enable":
			case "plugins.disable": {
				const o = (await main()).omp;
				if (o.demo) throw new Error("데모 모드에서는 플러그인을 설치하거나 바꿀 수 없습니다.");
				const message =
					m.op === "plugins.marketplace.add"
						? await plugins.marketplaceAdd(o, m.source)
						: m.op === "plugins.marketplace.remove"
							? await plugins.marketplaceRemove(o, m.name)
							: m.op === "plugins.marketplace.update"
								? await plugins.marketplaceUpdate(o, m.name)
								: m.op === "plugins.install"
									? await plugins.install(o, m.plugin)
									: m.op === "plugins.uninstall"
										? await plugins.uninstall(o, m.plugin)
										: m.op === "plugins.upgrade"
											? await plugins.upgrade(o, m.plugin)
											: await plugins.setEnabled(o, m.plugin, m.op === "plugins.enable");
				return { message };
			}

			// ── app updates (this PC's window only) ────────────────────────
			case "update.check":
				return { update: await updater.check() };
			case "update.download":
				// Runs on after the reply; progress arrives as "update" pushes.
				void updater.download().catch(() => undefined);
				return { update: updater.get() };
			case "update.install": {
				const file = updater.installer();
				if (!opts.installUpdate) throw new Error("이 환경에서는 설치 프로그램을 실행할 수 없습니다.");
				opts.installUpdate(file);
				return {};
			}

			// ── the agent's browser ───────────────────────────────────────
			case "browser.watch":
				client.watch = !!m.on;
				return { targets: agentBrowser.targets(), frames: m.on ? agentBrowser.frames() : [] };
			case "browser.input":
				agentBrowser.input(String(m.target), m);
				return {};

			// ── terminal (this PC's window only: none of these is in REMOTE_OPS) ──
			case "term.list":
				return { terminals: terminals.list() };
			case "term.open": {
				const live = m.liveId ? hub.get(String(m.liveId)) : undefined;
				const src = live ? sources.find(s => s.id === live.env) : undefined;
				return terminals.open({
					shell: m.shell ? String(m.shell) : undefined,
					cwd: live ? live.cwd : m.cwd ? String(m.cwd) : undefined,
					inDistro: src?.kind === "wsl" ? src : undefined,
					sources,
					cols: Number(m.cols) || undefined,
					rows: Number(m.rows) || undefined,
				});
			}
			case "term.attach":
				return terminals.attach(String(m.term));
			case "term.write":
				terminals.write(String(m.term), String(m.data ?? ""));
				return {};
			case "term.resize":
				terminals.resize(String(m.term), Number(m.cols), Number(m.rows));
				return {};
			case "term.close":
				terminals.close(String(m.term));
				return {};

			// ── filesystem helpers ────────────────────────────────────────
			case "fs.pickFolder":
				return { path: opts.pickFolder ? await opts.pickFolder() : null, supported: !!opts.pickFolder };
			case "fs.dirs": {
				const dir = path.resolve(m.path || os.homedir());
				const entries = fs
					.readdirSync(dir, { withFileTypes: true })
					.filter(e => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("$"))
					.map(e => e.name)
					.sort((a, b) => a.localeCompare(b));
				const parent = path.dirname(dir);
				return { path: dir, parent: parent === dir ? null : parent, entries };
			}
			case "fs.readText": {
				// Artifact previews of files the agent wrote: confined to the session's project folder.
				const live = hub.get(m.liveId);
				if (!live) throw new Error("세션을 찾을 수 없습니다.");
				const base = fromOmpPath(sources.find(s => s.id === live.env), live.cwd);
				const full = path.resolve(base, String(m.path).startsWith("/") ? fromOmpPath(sources.find(s => s.id === live.env), m.path) : m.path);
				const root = path.resolve(base) + path.sep;
				const inside = process.platform === "win32" ? full.toLowerCase().startsWith(root.toLowerCase()) : full.startsWith(root);
				if (!inside) throw new Error("프로젝트 폴더 밖의 파일입니다.");
				const st = fs.statSync(full);
				if (st.size > 2 * 1024 * 1024) throw new Error("파일이 너무 큽니다 (2MB 초과).");
				return { path: full, text: fs.readFileSync(full, "utf8"), modified: st.mtimeMs };
			}
			default:
				throw new Error(`알 수 없는 요청: ${m.op}`);
		}
	};

	firstScan = refreshSources();
	void applyUsagePolicy(omp);

	// ── listen (loopback) ───────────────────────────────────────────────────
	const server = http.createServer(handleHttp);
	server.on("upgrade", handleUpgrade);
	const port = opts.port ?? (Number(process.env.OMPUI_PORT) || 0);
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => resolve());
	});
	const actual = (server.address() as any).port as number;
	const url = `http://127.0.0.1:${actual}/?token=${localToken}`;

	updater.on("change", update => broadcast({ ev: "update", update }, c => c.role === "local"));
	if (!opts.demo && !config.demo && config.updateCheck !== false) updater.watch();

	const close = async () => {
		updater.stop();
		remoteServer?.close();
		server.close();
		terminals.shutdown();
		await hub.shutdown();
		agentBrowser.shutdown();
	};
	return { url, port: actual, token: localToken, close, omp: ompInfo };
}

// Run directly: `node dist-server/index.mjs [--demo]`
const direct = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct && !process.versions.electron) {
	const demo = process.argv.includes("--demo") || process.env.OMPUI_DEMO === "1";
	const arg = (name: string) => {
		const i = process.argv.indexOf(name);
		return i >= 0 ? process.argv[i + 1] : undefined;
	};
	startServer({ demo, port: Number(arg("--port")) || undefined, token: arg("--token") || process.env.OMPUI_TOKEN }).then(s => {
		console.log(`OhmyPiUI bridge ${VERSION}`);
		console.log(`omp: ${s.omp.found ? `${s.omp.path} ${s.omp.version ?? ""}` : "찾지 못함 (데모 모드: --demo)"}`);
		console.log(`열기: ${s.url}`);
		const bye = () => void s.close().finally(() => process.exit(0));
		process.on("SIGINT", bye);
		process.on("SIGTERM", bye);
	});
}
