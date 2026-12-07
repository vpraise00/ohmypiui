// The agent's browser, on screen. omp can drive a browser it did not start (its `browser.cdpUrl`
// setting), so the app offers one: a headless Chrome or Edge of this PC, started the first time a
// session asks for it. Every page it shows is streamed to the Browser panel through the DevTools
// screencast, and a small script in each page draws the pointer and its clicks, which is how the
// agent's mouse becomes visible.
import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { WebSocket } from "ws";
import type { BrowserFrame, BrowserTarget } from "../shared/types";

/** Drawn inside every page: the pointer where the last mouse event was, and a ring on each press. */
const POINTER_SCRIPT = `(() => {
	if (window.top !== window || window.__ompuiPointer) return;
	window.__ompuiPointer = true;
	let host, dot;
	const mount = () => {
		if (host && host.isConnected) return true;
		if (!document.documentElement) return false;
		host = document.createElement("div");
		host.setAttribute("aria-hidden", "true");
		host.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
		const root = host.attachShadow({ mode: "closed" });
		dot = document.createElement("div");
		dot.style.cssText = "position:fixed;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(255,106,61,.35);border:2px solid #ff6a3d;box-shadow:0 0 0 1px rgba(255,255,255,.9),0 1px 6px rgba(0,0,0,.35);opacity:0;transition:transform .12s ease-out,opacity .2s;will-change:transform;";
		root.appendChild(dot);
		document.documentElement.appendChild(host);
		return true;
	};
	const at = e => {
		if (!mount()) return;
		dot.style.opacity = "1";
		dot.style.transform = "translate(" + e.clientX + "px," + e.clientY + "px)";
	};
	const press = e => {
		at(e);
		const ring = document.createElement("div");
		ring.style.cssText = "position:fixed;left:" + e.clientX + "px;top:" + e.clientY + "px;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:3px solid #ff6a3d;";
		dot.parentNode.appendChild(ring);
		const a = ring.animate([{ transform: "scale(1)", opacity: 0.9 }, { transform: "scale(4.2)", opacity: 0 }], { duration: 650, easing: "ease-out" });
		a.onfinish = a.oncancel = () => ring.remove();
	};
	addEventListener("mousemove", at, true);
	addEventListener("mousedown", press, true);
})();`;

const KEYS: Record<string, [string, number]> = {
	Enter: ["Enter", 13],
	Backspace: ["Backspace", 8],
	Tab: ["Tab", 9],
	Escape: ["Escape", 27],
	Delete: ["Delete", 46],
	ArrowLeft: ["ArrowLeft", 37],
	ArrowUp: ["ArrowUp", 38],
	ArrowRight: ["ArrowRight", 39],
	ArrowDown: ["ArrowDown", 40],
	Home: ["Home", 36],
	End: ["End", 35],
	PageUp: ["PageUp", 33],
	PageDown: ["PageDown", 34],
};

export function findBrowser(): string | null {
	const env = process.env;
	const win = (root: string | undefined, rel: string) => (root ? path.join(root, rel) : "");
	const list =
		process.platform === "win32"
			? [
					win(env.ProgramFiles, "Google\\Chrome\\Application\\chrome.exe"),
					win(env["ProgramFiles(x86)"], "Google\\Chrome\\Application\\chrome.exe"),
					win(env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe"),
					win(env["ProgramFiles(x86)"], "Microsoft\\Edge\\Application\\msedge.exe"),
					win(env.ProgramFiles, "Microsoft\\Edge\\Application\\msedge.exe"),
				]
			: process.platform === "darwin"
				? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
				: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
	return list.find(p => p && fs.existsSync(p)) ?? null;
}

const freePort = (): Promise<number> =>
	new Promise((resolve, reject) => {
		const s = net.createServer();
		s.once("error", reject);
		s.listen(0, "127.0.0.1", () => {
			const port = (s.address() as net.AddressInfo).port;
			s.close(() => resolve(port));
		});
	});

const getJson = (url: string): Promise<any> =>
	new Promise((resolve, reject) => {
		const req = http.get(url, res => {
			let body = "";
			res.setEncoding("utf8");
			res.on("data", d => (body += d));
			res.on("end", () => {
				try {
					resolve(JSON.parse(body));
				} catch (err) {
					reject(err);
				}
			});
		});
		req.on("error", reject);
		req.setTimeout(2000, () => req.destroy(new Error("timeout")));
	});

interface Page {
	target: string;
	session: string;
	url: string;
	title: string;
	frame?: BrowserFrame;
	/** Screencast frames are forwarded at a bounded rate; the newest one always gets through. */
	timer?: ReturnType<typeof setTimeout>;
	sentAt: number;
}

export class AgentBrowser extends EventEmitter {
	readonly exe = findBrowser();
	private gate: http.Server | null = null;
	private gatePort = 0;
	private chrome: { proc: ChildProcess | null; port: number; ws: WebSocket } | null = null;
	private starting: Promise<void> | null = null;
	private seq = 0;
	private pages = new Map<string, Page>();
	private closed = false;

	/** `dir` holds the browser's profile and the settings file sessions are pointed at. */
	constructor(private dir: string) {
		super();
	}

	/**
	 * The address sessions are given. Nothing runs behind it yet: the first request for the
	 * DevTools endpoint starts the browser, so sessions that never browse cost nothing.
	 */
	async listen(): Promise<string | null> {
		if (!this.exe) return null;
		if (this.gate) return `http://127.0.0.1:${this.gatePort}`;
		const gate = http.createServer((req, res) => {
			void this.ensure()
				.then(() => {
					const up = http.get({ host: "127.0.0.1", port: this.chrome?.port, path: req.url, headers: { host: `127.0.0.1:${this.chrome?.port}` } }, r => {
						res.writeHead(r.statusCode ?? 502, r.headers);
						r.pipe(res);
					});
					up.on("error", () => res.writeHead(502).end());
				})
				.catch(err => res.writeHead(503, { "content-type": "text/plain" }).end(String(err?.message ?? err)));
		});
		await new Promise<void>((resolve, reject) => {
			gate.once("error", reject);
			gate.listen(0, "127.0.0.1", () => resolve());
		});
		this.gate = gate;
		this.gatePort = (gate.address() as net.AddressInfo).port;
		return `http://127.0.0.1:${this.gatePort}`;
	}

	/** A settings overlay for omp (PI_CONFIG_FILES) that names this browser. */
	async overlayFile(): Promise<string | null> {
		const url = await this.listen();
		if (!url) return null;
		fs.mkdirSync(this.dir, { recursive: true });
		const file = path.join(this.dir, "omp-browser.yml");
		const text = `# Written by OhmyPiUI: sessions started from the app use the app's browser.\nbrowser:\n  cdpUrl: "${url}"\n`;
		if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) fs.writeFileSync(file, text);
		return file;
	}

	get running(): boolean {
		return !!this.chrome;
	}

	private ensure(): Promise<void> {
		if (this.chrome) return Promise.resolve();
		this.starting ??= this.start().finally(() => {
			this.starting = null;
		});
		return this.starting;
	}

	private async start(): Promise<void> {
		if (!this.exe || this.closed) throw new Error("no browser");
		const profile = path.join(this.dir, "profile");
		fs.mkdirSync(profile, { recursive: true });
		// A browser left running by an app that did not exit cleanly still owns the profile, and a
		// second one would only hand over to it: use that one.
		let port = 0;
		let version: any;
		try {
			port = Number(fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]) || 0;
			version = port ? await getJson(`http://127.0.0.1:${port}/json/version`) : null;
		} catch {
			version = null;
		}
		let proc: ChildProcess | null = null;
		if (!version?.webSocketDebuggerUrl) {
			version = null;
			port = await freePort();
			proc = this.launch(port, profile);
		}
		for (let i = 0; i < 60 && !version; i++) {
			if (proc?.exitCode != null) throw new Error("the browser exited at start");
			await new Promise(r => setTimeout(r, 250));
			version = await getJson(`http://127.0.0.1:${port}/json/version`).catch(() => null);
		}
		if (!version?.webSocketDebuggerUrl) {
			proc?.kill();
			throw new Error("the browser did not open its DevTools endpoint");
		}
		const ws = new WebSocket(version.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
		await new Promise<void>((resolve, reject) => {
			ws.once("open", () => resolve());
			ws.once("error", reject);
		});
		this.chrome = { proc, port, ws };
		const gone = () => {
			if (this.chrome?.ws !== ws) return;
			this.chrome = null;
			for (const p of this.pages.values()) if (p.timer) clearTimeout(p.timer);
			this.pages.clear();
			this.emit("targets");
		};
		proc?.once("exit", gone);
		ws.once("close", gone);
		ws.on("error", () => {});
		ws.on("message", raw => this.onMessage(JSON.parse(String(raw))));
		this.send("Target.setDiscoverTargets", { discover: true });
		this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
	}

	private launch(port: number, profile: string): ChildProcess {
		return spawn(
			this.exe as string,
			[
				"--headless=new",
				`--remote-debugging-port=${port}`,
				`--user-data-dir=${profile}`,
				"--no-first-run",
				"--no-default-browser-check",
				"--window-size=1280,800",
				"--disable-features=Translate,MediaRouter",
				"--hide-crash-restore-bubble",
				"about:blank",
			],
			{ stdio: "ignore", windowsHide: true },
		);
	}

	private send(method: string, params: object = {}, session?: string): void {
		const ws = this.chrome?.ws;
		if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ id: ++this.seq, method, params, ...(session ? { sessionId: session } : {}) }));
	}

	private onMessage(m: any): void {
		const p = m.params;
		switch (m.method) {
			case "Target.attachedToTarget": {
				const info = p.targetInfo;
				if (info?.type !== "page") return;
				this.pages.set(info.targetId, { target: info.targetId, session: p.sessionId, url: info.url ?? "", title: info.title ?? "", sentAt: 0 });
				this.send("Page.enable", {}, p.sessionId);
				this.send("Page.addScriptToEvaluateOnNewDocument", { source: POINTER_SCRIPT }, p.sessionId);
				this.send("Runtime.evaluate", { expression: POINTER_SCRIPT }, p.sessionId);
				this.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1600, maxHeight: 1600, everyNthFrame: 1 }, p.sessionId);
				this.emit("targets");
				break;
			}
			case "Target.targetInfoChanged": {
				const page = this.pages.get(p.targetInfo?.targetId);
				if (!page) return;
				if (page.url === p.targetInfo.url && page.title === p.targetInfo.title) return;
				page.url = p.targetInfo.url ?? "";
				page.title = p.targetInfo.title ?? "";
				this.emit("targets");
				break;
			}
			case "Target.targetDestroyed":
			case "Target.detachedFromTarget": {
				const page = p.targetId ? this.pages.get(p.targetId) : [...this.pages.values()].find(x => x.session === p.sessionId);
				if (!page) return;
				if (page.timer) clearTimeout(page.timer);
				this.pages.delete(page.target);
				this.emit("targets");
				break;
			}
			case "Page.screencastFrame": {
				this.send("Page.screencastFrameAck", { sessionId: p.sessionId }, m.sessionId);
				const page = [...this.pages.values()].find(x => x.session === m.sessionId);
				if (!page) return;
				page.frame = { target: page.target, data: p.data, w: Math.round(p.metadata?.deviceWidth ?? 0), h: Math.round(p.metadata?.deviceHeight ?? 0) };
				const wait = 90 - (Date.now() - page.sentAt);
				if (wait <= 0) this.flush(page);
				else page.timer ??= setTimeout(() => this.flush(page), wait);
				break;
			}
		}
	}

	private flush(page: Page): void {
		if (page.timer) clearTimeout(page.timer);
		page.timer = undefined;
		page.sentAt = Date.now();
		if (page.frame) this.emit("frame", page.frame);
	}

	/** Pages worth showing: the blank tab the browser starts with is not one. */
	targets(): BrowserTarget[] {
		return [...this.pages.values()].filter(p => p.url && p.url !== "about:blank").map(p => ({ target: p.target, url: p.url, title: p.title }));
	}
	frames(): BrowserFrame[] {
		const shown = new Set(this.targets().map(t => t.target));
		return [...this.pages.values()].filter(p => p.frame && shown.has(p.target)).map(p => p.frame as BrowserFrame);
	}

	/** The user's own mouse and keyboard on a page, for the sign-in or the consent box the agent cannot pass. */
	input(target: string, ev: { kind: string; x?: number; y?: number; dx?: number; dy?: number; text?: string; key?: string }): void {
		const page = this.pages.get(target);
		if (!page) throw new Error("페이지를 찾을 수 없습니다.");
		const s = page.session;
		const x = Math.round(Number(ev.x) || 0);
		const y = Math.round(Number(ev.y) || 0);
		if (ev.kind === "click") {
			this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, s);
			this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, s);
			this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, s);
		} else if (ev.kind === "move") this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, s);
		else if (ev.kind === "wheel") this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: Number(ev.dx) || 0, deltaY: Number(ev.dy) || 0 }, s);
		else if (ev.kind === "text" && ev.text) this.send("Input.insertText", { text: String(ev.text).slice(0, 2000) }, s);
		else if (ev.kind === "key" && ev.key && KEYS[ev.key]) {
			const [code, vk] = KEYS[ev.key];
			const base = { key: ev.key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
			this.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base, ...(ev.key === "Enter" ? { text: "\r" } : {}) }, s);
			if (ev.key === "Enter") this.send("Input.dispatchKeyEvent", { type: "char", ...base, text: "\r" }, s);
			this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, s);
		} else if (ev.kind === "back") this.send("Runtime.evaluate", { expression: "history.back()" }, s);
		else if (ev.kind === "reload") this.send("Page.reload", {}, s);
	}

	shutdown(): void {
		this.closed = true;
		this.gate?.close();
		const c = this.chrome;
		this.chrome = null;
		if (!c) return;
		try {
			c.ws.send(JSON.stringify({ id: ++this.seq, method: "Browser.close" }));
		} catch {
			/* socket already closed */
		}
		setTimeout(() => c.proc && c.proc.exitCode == null && c.proc.kill(), 1500).unref();
	}
}
