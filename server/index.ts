// Bridge server: static UI over HTTP, everything else over one WebSocket.
// Loopback-only unless the user turns Remote Control on.
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { type WebSocket, WebSocketServer } from "ws";
import type { AppConfig, Hello, OmpInfo, Push, RemoteStatus } from "../shared/types";
import { APP_DIR, loadConfig, rememberProject, saveConfig } from "./appconfig";
import * as cli from "./cli";
import { SessionHub } from "./hub";
import { describeOmp, type OmpCommand } from "./locate";
import { isSessionPath, listSessions, readSession } from "./store";

const VERSION = "0.1.0";
const here = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(here, "..", "dist");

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
	/** Fixed local token, for development and automated checks only. */
	token?: string;
}

interface Client {
	ws: WebSocket;
	role: "local" | "remote";
	deviceId?: string;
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
const REMOTE_OPS = new Set(["hello", "sessions.list", "sessions.read", "live.list", "live.start", "live.rpc", "live.ui", "live.stop", "fs.readText"]);

function safeEqual(a: string, b: string): boolean {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

function isLoopback(addr: string | undefined): boolean {
	return !!addr && (addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1");
}

function lanAddresses(): string[] {
	const out: string[] = [];
	for (const list of Object.values(os.networkInterfaces()))
		for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) out.push(a.address);
	return out;
}

export async function startServer(opts: ServerOptions = {}) {
	const config: AppConfig = loadConfig();
	const localToken = opts.token || randomBytes(24).toString("base64url");
	const hub = new SessionHub();
	const clients = new Set<Client>();

	let ompInfo: OmpInfo;
	let omp: OmpCommand | null;
	({ info: ompInfo, omp } = await describeOmp(config, !!opts.demo));

	const hello = (role: "local" | "remote"): Hello => ({
		role,
		omp: ompInfo,
		// Remote devices get no local paths beyond what sessions already reveal.
		config: role === "local" ? config : { recentProjects: config.recentProjects, approvalMode: config.approvalMode },
		home: os.homedir(),
		platform: process.platform,
		electron: !!opts.electron && role === "local",
		version: VERSION,
	});

	const needOmp = (): OmpCommand => {
		if (!omp) throw new Error("omp 실행 파일을 찾지 못했습니다. 설정 › 일반에서 경로를 지정하거나 데모 모드를 켜세요.");
		return omp;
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
		const urls = remoteServer && remotePort ? lanAddresses().map(a => `http://${a}:${remotePort}/`) : [];
		return {
			enabled: !!remoteServer,
			port: remotePort,
			urls,
			code: remoteServer ? pairCode : undefined,
			qr: urls[0] ? await QRCode.toDataURL(urls[0], { margin: 1, width: 220 }) : undefined,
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

	// ── HTTP ────────────────────────────────────────────────────────────────
	const handleHttp = (req: http.IncomingMessage, res: http.ServerResponse) => {
		const url = new URL(req.url ?? "/", "http://x");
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

	const handle = async (client: Client, m: any): Promise<any> => {
		switch (m.op) {
			case "hello":
				return hello(client.role);

			case "app.config.set": {
				Object.assign(config, m.patch ?? {});
				saveConfig(config);
				({ info: ompInfo, omp } = await describeOmp(config, !!opts.demo));
				broadcast(c => ({ ev: "hello.changed", hello: hello(c.role) }));
				broadcast({ ev: "sessions.changed" });
				return hello(client.role);
			}

			// ── sessions ──────────────────────────────────────────────────
			case "sessions.list":
				return { saved: listSessions(ompInfo.agentDir) };
			case "sessions.read":
				if (!isSessionPath(ompInfo.agentDir, m.path)) throw new Error("세션 폴더 밖의 파일은 열 수 없습니다.");
				return readSession(m.path);
			case "live.list":
				return { lives: visibleLives(client) };
			case "live.start": {
				const o = needOmp();
				let cwd: string = m.cwd;
				if (m.sessionPath) {
					if (!isSessionPath(ompInfo.agentDir, m.sessionPath)) throw new Error("세션 폴더 밖의 파일은 열 수 없습니다.");
					const running = hub.findBySessionFile(m.sessionPath);
					if (running) return { liveId: running.liveId };
					cwd = readSession(m.sessionPath).header.cwd || cwd;
				}
				if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error(`프로젝트 폴더가 없습니다: ${cwd ?? ""}`);
				if (client.role === "remote" && !m.sessionPath && !config.recentProjects.includes(cwd))
					throw new Error("원격 기기에서는 최근 프로젝트에서만 새 세션을 시작할 수 있습니다.");
				rememberProject(config, cwd);
				const live = hub.start(o, { cwd, sessionPath: m.sessionPath, approvalMode: config.approvalMode || undefined });
				if (m.wait !== false) await hub.whenReady(live.liveId);
				return { liveId: live.liveId };
			}
			case "live.rpc":
				if (client.role === "remote" && (m.liveId === "util" || REMOTE_BLOCKED_RPC.has(m.cmd?.type)))
					throw new Error("원격 기기에서는 사용할 수 없는 명령입니다.");
				return hub.rpc(m.liveId, m.cmd);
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
				const id = hub.util(needOmp());
				await hub.whenReady(id);
				return hub.rpc(id, m.cmd);
			}

			// ── omp configuration ─────────────────────────────────────────
			case "config.list":
				return cli.configList(needOmp());
			case "config.set":
				return cli.configSet(needOmp(), m.key, m.value);
			case "config.reset":
				return cli.configReset(needOmp(), m.key);
			case "usage.get":
				return cli.usage(needOmp());
			case "agents.list":
				return { agents: cli.listAgents(ompInfo.agentDir, config.recentProjects) };
			case "collab.list":
				return cli.collabList(needOmp()).catch(err => ({ hosts: [], error: String(err.message) }));
			case "collab.link":
				return cli.collabLink(needOmp(), String(m.hostId), !!m.view);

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
			case "remote.newCode":
				newCode();
				await remoteChanged();
				return remoteStatus();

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
				const full = path.resolve(live.cwd, m.path);
				const root = path.resolve(live.cwd) + path.sep;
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

	const close = () => {
		hub.shutdown();
		remoteServer?.close();
		server.close();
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
		const bye = () => {
			s.close();
			process.exit(0);
		};
		process.on("SIGINT", bye);
		process.on("SIGTERM", bye);
	});
}
