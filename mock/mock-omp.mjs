#!/usr/bin/env node
// Mock omp for demo mode and UI verification. Speaks the subset of omp's RPC
// protocol (docs/rpc.md) and JSON CLI that OhmyPiUI uses. No model is called:
// replies are scripted. State lives under OMPUI_MOCK_HOME, never in ~/.omp.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = process.env.OMPUI_MOCK_HOME || path.join(os.homedir(), ".ompui", "demo");
const AGENT = path.join(HOME, "agent");
// OMPUI_DEMO_LANG=en gives the demo English content (used for the website screenshots).
const EN = process.env.OMPUI_DEMO_LANG === "en";
const L = (ko, en) => (EN ? en : ko);
const SESSIONS = path.join(AGENT, "sessions");
const CONFIG_FILE = path.join(HOME, "mock-config.json");
const argv = process.argv.slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── catalog ────────────────────────────────────────────────────────────────
const model = (provider, id, name, ctx, efforts, cost) => ({
	id, name, provider, api: "mock", baseUrl: "", reasoning: efforts.length > 0, input: ["text", "image"],
	cost: { input: cost[0], output: cost[1], cacheRead: cost[0] / 10, cacheWrite: cost[0] * 1.25 },
	contextWindow: ctx, maxTokens: 64000, thinking: { mode: "effort", efforts },
});
const E = ["minimal", "low", "medium", "high", "xhigh"];
const MODELS = [
	model("anthropic", "claude-opus-5-5", "Claude Opus 5.5", 400000, [...E, "max"], [15, 75]),
	model("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5", 400000, E, [3, 15]),
	model("anthropic", "claude-haiku-5-5", "Claude Haiku 5.5", 200000, E.slice(0, 4), [1, 5]),
	model("openai-codex", "gpt-5.4", "GPT-5.4", 400000, E, [2.5, 20]),
	model("openai-codex", "gpt-5.4-mini", "GPT-5.4 mini", 400000, E.slice(0, 4), [0.4, 3.2]),
	model("google", "gemini-3-pro", "Gemini 3 Pro", 1000000, E.slice(1, 4), [2, 12]),
	model("google", "gemini-3-flash", "Gemini 3 Flash", 1000000, E.slice(0, 3), [0.3, 2.5]),
	model("openrouter", "deepseek/deepseek-v4", "DeepSeek V4", 128000, [], [0.3, 1.2]),
];

const SETTINGS = {
	modelRoles: ["record", "역할별 모델 지정 (role → provider/model[:thinking])", { default: "anthropic/claude-sonnet-5-5:high", smol: "anthropic/claude-haiku-5-5:low", slow: "anthropic/claude-opus-5-5:xhigh", plan: "openai-codex/gpt-5.4:high" }],
	modelRoleStorage: ["enum (global|project)", "모델 역할을 저장할 위치", "global"],
	cycleOrder: ["array", "모델 전환 단축키의 역할 순서", ["smol", "default", "slow"]],
	defaultThinkingLevel: ["enum (minimal|low|medium|high|xhigh|max|auto)", "새 세션의 기본 추론 강도", "high"],
	hideThinkingBlock: ["boolean", "사고 블록 숨기기", false],
	temperature: ["number", "샘플링 온도 (-1 = 제공자 기본값)", -1],
	textVerbosity: ["enum (low|medium|high)", "응답 길이 성향", "low"],
	personality: ["enum (default|friendly|pragmatic|none)", "응답 말투", "default"],
	"usage.refreshInterval": ["enum (30s|1m|5m|off)", "사용량 새로 고침 주기", "5m"],
	"auth.accountPolicies": ["array", "계정별 우선순위·예약 비율", [{ provider: "anthropic", account: { email: "work@example.com" }, priority: 10, reservePct: 10 }]],
	"auth.encrypt": ["boolean", "자격 증명 저장소 암호화", false],
	"tier.openai": ["enum (none|auto|default|flex|scale|priority|ultrafast)", "OpenAI 서비스 티어", "none"],
	"tier.anthropic": ["enum (none|priority)", "Anthropic 서비스 티어", "none"],
	"tier.subagent": ["enum (inherit|none|auto|default|flex|scale|priority|ultrafast)", "서브에이전트 서비스 티어", "inherit"],
	"retry.enabled": ["boolean", "오류 시 자동 재시도", true],
	"retry.maxRetries": ["number", "최대 재시도 횟수", 10],
	"retry.modelFallback": ["boolean", "재시도 실패 시 대체 모델 사용", true],
	"retry.fallbackOn": ["enum (any|usage-limit|except-usage-limit)", "대체 모델로 넘어가는 조건", "any"],
	"retry.usageAwareFallback": ["boolean", "사용량 한도를 고려한 대체", false],
	"retry.usageReservePct": ["number", "계정별 기본 예약 비율 (%)", 10],
	"retry.usageReservePolicy": ["enum (confirm|auto|fail-closed)", "예약분 사용 정책", "confirm"],
	"advisor.enabled": ["boolean", "어드바이저 리뷰 사용", false],
	"advisor.reviewMode": ["enum (turn|tool|off)", "어드바이저 리뷰 시점", "turn"],
	"tools.approvalMode": ["enum (always-ask|always-ask-cached|write|yolo)", "도구 실행 승인 방식", "yolo"],
	"theme.dark": ["string", "다크 테마 이름", "titanium"],
	"theme.light": ["string", "라이트 테마 이름", "light"],
	symbolPreset: ["enum (unicode|nerd|ascii)", "기호 세트", "unicode"],
	"compaction.enabled": ["boolean", "자동 컨텍스트 압축", true],
	"compaction.thresholdPercent": ["number", "압축 시작 임계값 % (-1 = 자동)", -1],
	"contextPromotion.enabled": ["boolean", "큰 컨텍스트 모델로 자동 승격", false],
	"secrets.enabled": ["enum (auto|on|off)", "비밀 값 마스킹", "auto"],
	"plan.enabled": ["boolean", "플랜 모드 사용", true],
	"task.maxConcurrency": ["number", "동시에 실행할 서브에이전트 수", 32],
	"task.maxRecursionDepth": ["number", "서브에이전트 중첩 깊이", 1],
	"task.enableEffort": ["boolean", "작업별 effort 힌트 허용", false],
	"task.maxEffort": ["enum (minimal|low|medium|high|xhigh|max)", "서브에이전트 effort 상한", "max"],
	"task.perCallModel": ["enum (off|eval|on)", "호출별 모델 지정 허용", "off"],
	"task.disabledAgents": ["array", "사용하지 않을 에이전트", []],
	"task.agentModelOverrides": ["record", "에이전트별 모델 재정의", { scout: "google/gemini-3-flash:low" }],
	"task.isolation.enabled": ["boolean", "서브에이전트를 워크트리에서 격리 실행", false],
	"prewalk.enabled": ["boolean", "프리워크(가벼운 모델로 사전 탐색)", false],
	"prewalk.into": ["string", "프리워크 대상 모델", "@smol"],
	"collab.autoStart": ["enum (off|view|control)", "세션 시작 시 Collab 자동 호스팅", "off"],
	"collab.relayUrl": ["string", "Collab 릴레이 주소", "wss://my.omp.sh"],
	"collab.displayName": ["string", "Collab 표시 이름", ""],
};

function loadConfig() {
	try {
		return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
	} catch {
		return {};
	}
}
function saveConfig(c) {
	fs.mkdirSync(HOME, { recursive: true });
	fs.writeFileSync(CONFIG_FILE, JSON.stringify(c, null, "\t"));
}
const configValue = (c, k) => (k in c ? c[k] : SETTINGS[k]?.[2]);

// ── session files (same layout as omp v3) ──────────────────────────────────
function encodeCwd(cwd) {
	const home = os.homedir();
	const full = path.resolve(cwd);
	if (full.toLowerCase().startsWith(home.toLowerCase())) {
		const rel = full.slice(home.length).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-");
		return rel ? `-${rel}` : "-";
	}
	return `--${full.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}
function titleSlot(title) {
	const base = { type: "title", v: 1, title, source: "auto", updatedAt: new Date().toISOString(), pad: "" };
	const need = 255 - Buffer.byteLength(JSON.stringify(base));
	base.pad = " ".repeat(Math.max(0, need));
	return JSON.stringify(base);
}
class SessionFile {
	constructor(cwd, existing) {
		this.cwd = cwd;
		this.lastId = null;
		if (existing) {
			this.file = existing;
			const lines = fs.readFileSync(existing, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
			const header = lines.find(l => l.type === "session");
			this.id = header?.id ?? randomUUID();
			this.cwd = header?.cwd ?? cwd;
			this.title = lines.find(l => l.type === "title")?.title || undefined;
			this.messages = lines.filter(l => l.type === "message").map(l => l.message);
			this.lastId = lines.filter(l => l.id).at(-1)?.id ?? null;
			this.started = true;
		} else {
			this.id = randomUUID();
			this.messages = [];
			this.started = false;
		}
	}
	ensure(firstText) {
		if (this.started) return;
		const iso = new Date().toISOString();
		const dir = path.join(SESSIONS, encodeCwd(this.cwd));
		fs.mkdirSync(dir, { recursive: true });
		this.file = path.join(dir, `${iso.replace(/[:.]/g, "-")}_${this.id}.jsonl`);
		this.title = this.title ?? firstText.split("\n")[0].slice(0, 60);
		fs.writeFileSync(this.file, `${titleSlot(this.title)}\n${JSON.stringify({ type: "session", version: 3, id: this.id, timestamp: iso, cwd: this.cwd })}\n`);
		this.started = true;
	}
	append(message) {
		this.messages.push(message);
		if (!this.file) return;
		const id = randomUUID().slice(0, 8);
		fs.appendFileSync(this.file, `${JSON.stringify({ type: "message", id, parentId: this.lastId, timestamp: new Date().toISOString(), message })}\n`);
		this.lastId = id;
	}
	rename(title) {
		this.title = title;
		if (!this.file) return;
		const text = fs.readFileSync(this.file, "utf8");
		const nl = text.indexOf("\n");
		fs.writeFileSync(this.file, `${titleSlot(title)}\n${text.slice(nl + 1)}`);
	}
}

function seed() {
	if (fs.existsSync(SESSIONS)) return;
	const usage = (i, o) => ({ input: i, output: o, cacheRead: 0, cacheWrite: 0, totalTokens: i + o, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: (i * 3 + o * 15) / 1e6 } });
	const mk = (cwd, title, pairs, ageMs) => {
		const s = new SessionFile(cwd);
		s.title = title;
		s.ensure(pairs[0][0]);
		for (const [q, a] of pairs) {
			s.append({ role: "user", content: q, timestamp: Date.now() - ageMs });
			s.append({ role: "assistant", content: [{ type: "text", text: a }], api: "mock", provider: "anthropic", model: "claude-sonnet-5-5", usage: usage(2400, 380), stopReason: "stop", timestamp: Date.now() - ageMs + 4000 });
		}
		const t = new Date(Date.now() - ageMs);
		fs.utimesSync(s.file, t, t);
	};
	// Demo projects live inside the mock home so resuming them never touches real folders.
	const proj = path.join(HOME, "projects");
	for (const d of ["web-shop", "infra-scripts"]) fs.mkdirSync(path.join(proj, d), { recursive: true });
	if (EN) {
		mk(path.join(proj, "web-shop"), "Fix cart total bug", [
			["The cart total is wrong after a discount coupon is applied. Find the cause.", "`applyCoupon` in `cart/total.ts` applied the discount **after** tax.\n\n```ts\n// before\nconst total = withTax(subtotal) - coupon.amount;\n// after\nconst total = withTax(subtotal - coupon.amount);\n```\n\nI swapped the order and added two regression tests to `total.test.ts`."],
			["Did you run the tests?", "Yes. All 14 pass with `bun test cart`."],
		], 3 * 3600_000);
		mk(path.join(proj, "web-shop"), "Payment module refactor plan", [
			["Plan how to split the payment module by provider.", "## Plan\n\n1. Define a `PaymentProvider` interface\n2. Split into `stripe/` and `paypal/` adapters\n3. Keep only routing in `payment.ts`\n\n| Step | File | Risk |\n|---|---|---|\n| 1 | `payment/types.ts` | Low |\n| 2 | `payment/stripe.ts` | Medium |\n| 3 | `payment/index.ts` | Low |"],
		], 26 * 3600_000);
		mk(path.join(proj, "infra-scripts"), "Add rollback to deploy script", [
			["Add a rollback on failure to deploy.sh.", "A `trap` now catches the failure and points the symlink back at the previous release.\n\n```bash\ntrap 'ln -sfn \"$PREV\" current && systemctl restart app' ERR\n```"],
		], 4 * 86400_000);
		return;
	}
	mk(path.join(proj, "web-shop"), "장바구니 합계 버그 수정", [
		["장바구니 합계가 할인 쿠폰 적용 후에 틀리게 나와. 원인 찾아줘.", "`cart/total.ts`의 `applyCoupon`이 세금 계산 **뒤에** 할인을 적용하고 있었습니다.\n\n```ts\n// before\nconst total = withTax(subtotal) - coupon.amount;\n// after\nconst total = withTax(subtotal - coupon.amount);\n```\n\n순서를 바꾸고 `total.test.ts`에 회귀 테스트 2개를 추가했습니다."],
		["테스트 돌려봤어?", "네, `bun test cart`로 14개 모두 통과했습니다."],
	], 3 * 3600_000);
	mk(path.join(proj, "web-shop"), "결제 모듈 리팩터링 계획", [
		["결제 모듈을 provider별로 분리하는 계획을 세워줘.", "## 계획\n\n1. `PaymentProvider` 인터페이스 정의\n2. `stripe/`, `toss/` 어댑터로 분리\n3. 기존 `payment.ts`는 라우팅만 담당\n\n| 단계 | 파일 | 위험도 |\n|---|---|---|\n| 1 | `payment/types.ts` | 낮음 |\n| 2 | `payment/stripe.ts` | 중간 |\n| 3 | `payment/index.ts` | 낮음 |"],
	], 26 * 3600_000);
	mk(path.join(proj, "infra-scripts"), "배포 스크립트에 롤백 추가", [
		["deploy.sh에 실패 시 롤백을 넣어줘.", "`trap`으로 실패를 잡아 직전 릴리스 심볼릭 링크로 되돌리도록 했습니다.\n\n```bash\ntrap 'ln -sfn \"$PREV\" current && systemctl restart app' ERR\n```"],
	], 4 * 86400_000);
}

// ── CLI mode ───────────────────────────────────────────────────────────────
function cli() {
	const out = v => process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);
	if (argv[0] === "--version" || argv[0] === "-v") return process.stdout.write("omp 19.4.8 (mock)\n");
	if (argv[0] === "config") {
		const c = loadConfig();
		if (argv[1] === "list") {
			const o = {};
			for (const [k, [type, description]] of Object.entries(SETTINGS)) o[k] = { value: configValue(c, k), type, description };
			return out(o);
		}
		const key = argv[2];
		if (!SETTINGS[key]) {
			process.stderr.write(`Unknown setting: ${key}\n`);
			process.exit(1);
		}
		if (argv[1] === "set") {
			const [type] = SETTINGS[key];
			const raw = argv[3] ?? "";
			let value = raw;
			if (type === "boolean") value = raw === "true";
			else if (type === "number") value = Number(raw);
			else if (type === "array" || type === "record") {
				try {
					value = JSON.parse(raw);
				} catch {
					process.stderr.write(`Invalid JSON for ${key}\n`);
					process.exit(1);
				}
			}
			c[key] = value;
			saveConfig(c);
			return out({ key, value });
		}
		if (argv[1] === "reset") {
			delete c[key];
			saveConfig(c);
			return out({ key, value: SETTINGS[key][2] });
		}
		if (argv[1] === "get") return out({ key, value: configValue(c, key), type: SETTINGS[key][0], description: SETTINGS[key][1] });
	}
	if (argv[0] === "plugin") return out({ npm: [{ name: "@demo/omp-figma", version: "1.2.0", enabled: true }], marketplace: [] });
	if (argv[0] === "skill") return out({ skills: [{ name: "@demo/pdf-tools", version: "0.4.1", description: "PDF 추출·병합 도구" }], warnings: [] });
	if (argv[0] === "update") {
		process.stdout.write("Current version: 19.4.8-mock\n✓ Already up to date\n");
		return;
	}
	if (argv[0] === "usage") {
		const h = 3600_000;
		const lim = (provider, accountId, id, label, frac, resetIn) => ({
			id: `${provider}:${id}`, label, scope: { provider, accountId, windowId: id },
			window: { id, label, durationMs: id === "5h" ? 5 * h : 7 * 24 * h, resetsAt: Date.now() + resetIn },
			amount: { usedFraction: frac, unit: "percent" }, status: frac >= 1 ? "exhausted" : frac > 0.85 ? "warning" : "ok",
		});
		const rep = (provider, email, accountId, plan, f5, f7, policy) => ({
			provider, fetchedAt: Date.now(), email, accountId, metadata: { subscriptionPlan: plan, email },
			limits: [lim(provider, accountId, "5h", L("5시간", "5 hours"), f5, 2.2 * h), lim(provider, accountId, "7d", L("주간", "Weekly"), f7, 61 * h)], policy,
		});
		const c = loadConfig();
		const policies = configValue(c, "auth.accountPolicies") ?? [];
		const pol = (provider, email, remaining) => {
			const p = policies.find(x => x.provider === provider && x.account?.email === email) ?? {};
			const reservePct = p.reservePct ?? configValue(c, "retry.usageReservePct");
			return { priority: p.priority ?? 0, reservePct, reserveSource: p.reservePct != null ? "override" : "global", state: remaining <= 0 ? "exhausted" : remaining <= reservePct ? "inside-reserve" : "eligible", remainingPct: remaining };
		};
		return out({
			generatedAt: Date.now(),
			reports: [
				rep("anthropic", "work@example.com", "acct_work", "Max 20x", 0.42, 0.31, pol("anthropic", "work@example.com", 58)),
				rep("anthropic", "personal@example.com", "acct_personal", "Pro", 0.93, 0.77, pol("anthropic", "personal@example.com", 7)),
				rep("anthropic", "team@example.com", "acct_team", "Team", 1, 0.64, pol("anthropic", "team@example.com", 0)),
				rep("openai-codex", "work@example.com", "org_codex", "Pro", 0.18, 0.09, pol("openai-codex", "work@example.com", 82)),
			],
			accountsWithoutUsage: [{ provider: "google", type: "api_key", email: null, accountId: null }, { provider: "openrouter", type: "api_key", email: null, accountId: null }],
			disabledCredentials: [],
		});
	}
	if (argv[0] === "collab") {
		if (argv[1] === "list")
			return out({ version: 1, hosts: [{ instanceId: "a1b2c3", generation: 1, pid: 4242, sessionId: randomUUID(), sessionName: L("API 레이트 리밋 조사", "Investigate API rate limits"), cwd: path.join(os.homedir(), "projects", "api-server"), model: { provider: "anthropic", id: "claude-opus-5-5" }, startedAt: Date.now() - 1800_000, participants: 1, relayConnected: true, inputRequired: false, busy: true, access: "control" }] });
		if (argv[1] === "link") return out({ version: 1, instanceId: argv[2], generation: 1, access: argv.includes("--view") ? "view" : "control", url: "https://my.omp.sh/#demo-room.demo-key" });
	}
	process.stderr.write(`mock-omp: unsupported command: ${argv.join(" ")}\n`);
	process.exit(2);
}

// ── RPC mode ───────────────────────────────────────────────────────────────
const send = f => process.stdout.write(`${JSON.stringify(f)}\n`);

function rpc() {
	const noSession = argv.includes("--no-session");
	let session = new SessionFile(process.cwd());
	let current = MODELS[1];
	let thinking = "high";
	let streaming = false;
	let aborted = false;
	let msgSeq = 0;
	let uiSeq = 0;
	let retryWait = null;
	let totals = { input: 0, output: 0, cost: 0, tools: 0 };
	const queue = { steering: [], followUp: [] };
	const uiWaiters = new Map();
	const subagents = new Map();
	const accounts = { anthropic: ["work@example.com", "personal@example.com", "team@example.com"], "openai-codex": ["work@example.com"] };

	const state = () => ({
		model: current, thinkingLevel: thinking, configuredThinkingLevel: thinking, isStreaming: streaming, isCompacting: false,
		steeringMode: "one-at-a-time", followUpMode: "one-at-a-time", interruptMode: "immediate", continueShortcuts: [".", "c"],
		sessionFile: session.file, sessionId: session.id, sessionName: session.title, autoCompactionEnabled: true,
		fastModeEnabled: false, fastModeActive: false, slowModeSupported: false, slowModeEnabled: false, tokensPerSecond: streaming ? 62 : null,
		messageCount: session.messages.length, queuedMessageCount: queue.steering.length + queue.followUp.length, hasPendingAsyncWork: false,
		isSettled: !streaming, queuedMessages: { ...queue, liveSteered: 0 },
		todoPhases: session.messages.length ? [{ name: L("작업", "Work"), tasks: [{ content: L("요청 분석", "Read the request"), status: "completed" }, { content: L("코드 확인", "Check the code"), status: streaming ? "in_progress" : "completed" }, { content: L("결과 정리", "Write up the result"), status: streaming ? "pending" : "completed" }] }] : [],
		contextUsage: { tokens: 18000 + totals.input, contextWindow: current.contextWindow, percent: ((18000 + totals.input) / current.contextWindow) * 100 },
		goal: null,
	});

	const ask = req => new Promise(resolve => {
		const id = `ui-${++uiSeq}`;
		uiWaiters.set(id, resolve);
		send({ type: "extension_ui_request", id, ...req });
	});

	const usageOf = (i, o) => {
		const cost = (i * current.cost.input + o * current.cost.output) / 1e6;
		totals.input += i; totals.output += o; totals.cost += cost;
		return { input: i, output: o, cacheRead: 0, cacheWrite: 0, totalTokens: i + o, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost } };
	};

	/** Streams one assistant message in delta mode; parts: {thinking}|{text}|{tool:{name,arguments}}. */
	async function assistant(parts) {
		const messageId = `msg-${++msgSeq}`;
		const content = [];
		const base = { role: "assistant", content: [], api: "mock", provider: current.provider, model: current.id, timestamp: Date.now() };
		send({ type: "message_start", message: base, messageId });
		const ev = e => send({ type: "message_update", messageId, message: { role: "assistant" }, assistantMessageEvent: e });
		ev({ type: "start", message: base });
		let outTokens = 0;
		for (const [i, p] of parts.entries()) {
			if (aborted) break;
			if (p.thinking || p.text) {
				const kind = p.thinking ? "thinking" : "text";
				const full = p.thinking ?? p.text;
				ev({ type: `${kind}_start`, contentIndex: i, block: { type: kind, [kind]: "" } });
				let done = "";
				for (const chunk of full.match(/[\s\S]{1,14}/g) ?? []) {
					if (aborted) break;
					await sleep(p.thinking ? 14 : 18);
					done += chunk;
					ev({ type: `${kind}_delta`, contentIndex: i, delta: chunk });
				}
				ev({ type: `${kind}_end`, contentIndex: i, content: done });
				content.push({ type: kind, [kind]: done });
				outTokens += Math.ceil(done.length / 3);
			} else if (p.tool) {
				const toolCall = { type: "toolCall", id: `call_${randomUUID().slice(0, 8)}`, name: p.tool.name, arguments: p.tool.arguments };
				ev({ type: "toolcall_start", contentIndex: i, block: { type: "toolCall", id: toolCall.id, name: toolCall.name, arguments: {} } });
				await sleep(80);
				ev({ type: "toolcall_delta", contentIndex: i, delta: JSON.stringify(p.tool.arguments) });
				ev({ type: "toolcall_end", contentIndex: i, toolCall });
				content.push(toolCall);
				outTokens += 40;
			}
		}
		const hasTool = content.some(c => c.type === "toolCall");
		const message = { ...base, content, usage: usageOf(1800 + session.messages.length * 400, outTokens), stopReason: aborted ? "aborted" : hasTool ? "toolUse" : "stop" };
		send({ type: "message_end", message, messageId });
		session.append(message);
		return message;
	}

	async function toolResult(call, text, { isError = false, details, delay = 500 } = {}) {
		totals.tools++;
		send({ type: "tool_execution_start", toolCallId: call.id, toolName: call.name, args: call.arguments });
		await sleep(delay);
		const result = { content: [{ type: "text", text }], details };
		send({ type: "tool_execution_end", toolCallId: call.id, toolName: call.name, result, isError });
		const message = { role: "toolResult", toolCallId: call.id, toolName: call.name, content: result.content, details, isError, timestamp: Date.now() };
		const messageId = `msg-${++msgSeq}`;
		send({ type: "message_start", message, messageId });
		send({ type: "message_end", message, messageId });
		session.append(message);
	}

	const callOf = m => m.content.find(c => c.type === "toolCall");

	async function runSubagents(call) {
		totals.tools++;
		send({ type: "tool_execution_start", toolCallId: call.id, toolName: "task", args: call.arguments });
		const plan = [
			{ id: "ScoutRoutes", agent: "scout", task: "라우트 정의와 미들웨어 위치 조사", model: "google/gemini-3-flash", level: "low", steps: 7, tools: ["grep", "read", "find", "read"] },
			{ id: "ScoutTests", agent: "scout", task: "관련 테스트 파일과 커버리지 조사", model: "google/gemini-3-flash", level: "low", steps: 9, tools: ["find", "read", "grep"] },
			{ id: "ReviewAuth", agent: "reviewer", task: "인증 미들웨어 보안 리뷰", model: "anthropic/claude-opus-5-5", level: "xhigh", steps: 13, tools: ["read", "lsp", "grep", "read"] },
			{ id: "FixTypes", agent: "task", task: "타입 오류 3건 수정", model: "openai-codex/gpt-5.4", level: "high", steps: 11, tools: ["read", "edit", "bash", "edit"] },
		];
		const t0 = Date.now();
		const prog = plan.map((p, index) => ({
			index, id: p.id, agent: p.agent, status: "running", task: p.task, description: p.task, recentTools: [], recentOutput: [], toolCount: 0, requests: 0,
			tokens: 0, contextTokens: 6000, contextWindow: MODELS.find(m => `${m.provider}/${m.id}` === p.model)?.contextWindow ?? 200000, cost: 0, durationMs: 0,
			resolvedModel: `${p.model}:${p.level}`, resolvedModelIdentity: p.model, resolvedThinkingLevel: p.level, agentSource: "bundled", modelRole: p.agent === "scout" ? "smol" : p.agent === "reviewer" ? "slow" : "task",
		}));
		for (const [index, p] of plan.entries()) {
			subagents.set(p.id, { id: p.id, index, agent: p.agent, agentSource: "bundled", status: "running", task: p.task, description: p.task, lastUpdate: Date.now(), progress: prog[index], parentToolCallId: call.id });
			send({ type: "subagent_lifecycle", payload: { id: p.id, agent: p.agent, agentSource: "bundled", status: "started", index, description: p.task, parentToolCallId: call.id } });
		}
		const emit = i => send({ type: "subagent_progress", payload: { index: i, agent: plan[i].agent, agentSource: "bundled", task: plan[i].task, progress: prog[i], parentToolCallId: call.id } });
		const maxSteps = Math.max(...plan.map(p => p.steps));
		for (let step = 1; step <= maxSteps; step++) {
			await sleep(650);
			for (const [i, p] of plan.entries()) {
				const g = prog[i];
				if (g.status !== "running") continue;
				const cancelled = subagents.get(p.id)?.status === "aborted";
				g.durationMs = Date.now() - t0;
				if (aborted || cancelled) {
					g.status = "aborted";
				} else if (step >= p.steps) {
					g.status = "completed";
					g.currentTool = undefined;
				} else {
					const tool = p.tools[step % p.tools.length];
					if (g.currentTool) g.recentTools = [{ tool: g.currentTool, args: g.currentToolArgs ?? "", endMs: Date.now() }, ...g.recentTools].slice(0, 5);
					g.currentTool = tool;
					g.currentToolArgs = tool === "bash" ? "bun test" : `src/${p.agent}/${step}.ts`;
					g.currentToolIntent = `${tool} 실행 중`;
					g.toolCount++;
					g.requests++;
					g.tokens += 1800 + step * 310;
					g.contextTokens += 2400;
					g.cost += (p.agent === "reviewer" ? 0.021 : p.agent === "task" ? 0.009 : 0.0012) * (1 + step / 10);
					g.completionPercent = Math.round((step / p.steps) * 100);
				}
				emit(i);
				if (g.status !== "running") {
					subagents.delete(p.id);
					send({ type: "subagent_lifecycle", payload: { id: p.id, agent: p.agent, agentSource: "bundled", status: g.status, index: i, description: p.task, parentToolCallId: call.id } });
				}
			}
			if (prog.every(g => g.status !== "running")) break;
		}
		const results = prog.map(g => ({ index: g.index, id: g.id, agent: g.agent, agentSource: "bundled", task: g.task, exitCode: g.status === "completed" ? 0 : 1, output: `${g.task} — ${g.status === "completed" ? "완료" : "중단됨"}`, durationMs: g.durationMs, tokens: g.tokens, requests: g.requests, resolvedModel: g.resolvedModel, resolvedThinkingLevel: g.resolvedThinkingLevel, aborted: g.status === "aborted" }));
		const text = results.map(r => `[${r.agent}/${r.id}] ${r.output}`).join("\n");
		const details = { projectAgentsDir: null, results, totalDurationMs: Date.now() - t0 };
		send({ type: "tool_execution_end", toolCallId: call.id, toolName: "task", result: { content: [{ type: "text", text }], details }, isError: false });
		const message = { role: "toolResult", toolCallId: call.id, toolName: "task", content: [{ type: "text", text }], details, isError: false, timestamp: Date.now() };
		const messageId = `msg-${++msgSeq}`;
		send({ type: "message_start", message, messageId });
		send({ type: "message_end", message, messageId });
		session.append(message);
	}

	const HTML_ARTIFACT = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>주간 배포 현황</title>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; margin: 0; padding: 24px; background: #f6f5f2; color: #1f1e1c; }
  h1 { font-size: 18px; margin: 0 0 16px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 20px; }
  .card { background: #fff; border: 1px solid #e3e0d8; border-radius: 10px; padding: 14px 16px; }
  .card b { display: block; font-size: 24px; font-variant-numeric: tabular-nums; }
  .card span { color: #6b675f; font-size: 12px; }
  .bars { display: flex; align-items: flex-end; gap: 10px; height: 140px; background: #fff; border: 1px solid #e3e0d8; border-radius: 10px; padding: 16px; }
  .bar { flex: 1; background: #e05735; border-radius: 4px 4px 0 0; position: relative; transition: height .4s; cursor: pointer; }
  .bar:hover { background: #b9421f; }
  .bar i { position: absolute; bottom: -20px; left: 0; right: 0; text-align: center; font-style: normal; font-size: 11px; color: #6b675f; }
  #note { margin-top: 30px; color: #6b675f; font-size: 12px; }
</style>
</head>
<body>
  <h1>주간 배포 현황</h1>
  <div class="grid">
    <div class="card"><b>37</b><span>배포 횟수</span></div>
    <div class="card"><b>2</b><span>롤백</span></div>
    <div class="card"><b>94.6%</b><span>성공률</span></div>
  </div>
  <div class="bars" id="bars"></div>
  <p id="note">막대를 눌러 보세요.</p>
  <script>
    const data = { 월: 4, 화: 7, 수: 9, 목: 6, 금: 8, 토: 2, 일: 1 };
    const max = Math.max(...Object.values(data));
    for (const [day, n] of Object.entries(data)) {
      const el = document.createElement("div");
      el.className = "bar";
      el.style.height = (n / max * 100) + "%";
      el.innerHTML = "<i>" + day + "</i>";
      el.onclick = () => document.getElementById("note").textContent = day + "요일: " + n + "회 배포";
      document.getElementById("bars").append(el);
    }
  </script>
</body>
</html>`;

	const SVG_ARTIFACT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 150" font-family="system-ui, sans-serif" font-size="13">
  <defs><marker id="a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#6b675f"/></marker></defs>
  <g fill="#fff" stroke="#c9c5bb"><rect x="10" y="50" width="130" height="50" rx="8"/><rect x="195" y="50" width="130" height="50" rx="8"/><rect x="380" y="50" width="130" height="50" rx="8"/></g>
  <g text-anchor="middle" fill="#1f1e1c"><text x="75" y="80">UI (React)</text><text x="260" y="80">Bridge 서버</text><text x="445" y="80">omp --mode rpc</text></g>
  <g stroke="#6b675f" marker-end="url(#a)"><line x1="140" y1="75" x2="193" y2="75"/><line x1="325" y1="75" x2="378" y2="75"/></g>
  <g text-anchor="middle" fill="#6b675f" font-size="11"><text x="167" y="66">WebSocket</text><text x="352" y="66">JSONL</text></g>
</svg>`;

	async function script(text) {
		const t = text.toLowerCase();
		const has = (...w) => w.some(x => t.includes(x));
		// Usage-limit situations, to exercise the GUI's cards.
		if (has("초기화권", "reset credit")) {
			const r = await ask({ method: "select", title: "Spend a saved Claude rate-limit reset?\nwork@example.com: saved reset covers 5h with about 2h 11m left.", options: ["Not now", "Redeem once", "Always redeem", "Never redeem"] });
			await assistant([{ text: `초기화권 응답: ${r?.value ?? "취소"}` }]);
			return;
		}
		if (has("한도 대기")) {
			send({ type: "auto_retry_start", attempt: 1, maxAttempts: 10, delayMs: 2 * 3600_000 + 11 * 60_000, errorMessage: "You have hit your usage limit (usage_limit_reached). Resets in 2h 11m." });
			retryWait = Promise.withResolvers();
			await Promise.race([retryWait.promise, new Promise(r => setTimeout(r, 60_000))]);
			send({ type: "auto_retry_end", success: false, attempt: 1, finalError: "aborted" });
			await assistant([{ text: "한도 대기를 끝냈습니다." }]);
			return;
		}
		if (has("한도 오류")) {
			const failed = { role: "assistant", content: [], api: "mock", provider: "anthropic", model: current.id, usage: usageOf(10, 0), stopReason: "error", errorMessage: "You have hit your usage limit (usage_limit_reached)." };
			const failedId = `msg-${++msgSeq}`;
			send({ type: "message_start", message: failed, messageId: failedId });
			send({ type: "message_end", message: failed, messageId: failedId });
			session.append(failed);
			return;
		}
		if (has("인증 오류", "auth error")) {
			// What an expired key looks like: the failed message, and the same text as a notice.
			const failed = { role: "assistant", content: [], api: "mock", provider: "openrouter", model: current.id, usage: usageOf(10, 0), stopReason: "error", errorMessage: "401 API key expired." };
			const failedId = `msg-${++msgSeq}`;
			send({ type: "message_start", message: failed, messageId: failedId });
			send({ type: "message_end", message: failed, messageId: failedId });
			session.append(failed);
			send({ type: "extension_ui_request", id: `ui-${++uiSeq}`, method: "notify", message: "401 API key expired.", notifyType: "error" });
			return;
		}
		if (has("서브", "subagent", "에이전트", "병렬", "agent")) {
			const m = await assistant([
				{ thinking: "작업을 나눌 수 있다. 탐색은 가벼운 모델(scout)에, 보안 리뷰는 깊은 추론 모델(reviewer)에, 수정은 task 에이전트에 맡긴다." },
				{ text: "작업을 네 갈래로 나눠 서브에이전트에 맡기겠습니다." },
				{ tool: { name: "task", arguments: { tasks: [{ agent: "scout", description: "라우트 조사" }, { agent: "scout", description: "테스트 조사" }, { agent: "reviewer", description: "인증 리뷰" }, { agent: "task", description: "타입 오류 수정" }] } } },
			]);
			if (!aborted) await runSubagents(callOf(m));
			if (!aborted) await assistant([{ text: "서브에이전트 네 개가 모두 끝났습니다.\n\n| 에이전트 | 모델 | 결과 |\n|---|---|---|\n| scout ×2 | gemini-3-flash · low | 라우트 14개, 테스트 파일 9개 확인 |\n| reviewer | claude-opus-5-5 · xhigh | 토큰 만료 검증 누락 1건 발견 |\n| task | gpt-5.4 · high | 타입 오류 3건 수정, 테스트 통과 |\n\n리뷰에서 나온 **토큰 만료 검증 누락**은 `auth/middleware.ts:42`에 있습니다. 바로 고칠까요?" }]);
			return;
		}
		if (has("승인", "approve", "권한", "삭제")) {
			const m = await assistant([{ text: "빌드 산출물을 지우려면 셸 명령이 필요합니다." }, { tool: { name: "bash", arguments: { command: "rm -rf dist && bun run build" } } }]);
			const call = callOf(m);
			const answer = await ask({ method: "select", title: "Allow tool: bash\nReason: destructive command pattern\n\nrm -rf dist && bun run build", options: ["Approve Once", "Approve bash for this session", "Deny"] });
			if (aborted) return;
			if (!answer.value || answer.value === "Deny") {
				await toolResult(call, "Tool call denied by user.", { isError: true, delay: 100 });
				await assistant([{ text: "명령을 실행하지 않았습니다. 다른 방법이 필요하면 알려 주세요." }]);
			} else {
				await toolResult(call, "$ rm -rf dist && bun run build\n✓ built in 2.14s\ndist/index.js  184.2 kB", { delay: 900 });
				await assistant([{ text: "`dist`를 지우고 다시 빌드했습니다. 번들 크기는 184.2 kB입니다." }]);
			}
			return;
		}
		if (has("양식", "form")) {
			// What the real ask tool sends: one HTML form (with markup the app must never run).
			const a = await ask({ method: "form", html: L("<form><p>세션이 메모리에만 있어서 재시작하면 사라집니다.</p><fieldset><legend>세션 저장소</legend><label><input type=\"radio\" name=\"store\" value=\"sqlite\" checked> SQLite: 파일 하나, 새 서비스 없음</label><label><input type=\"radio\" name=\"store\" value=\"redis\"> Redis: 인스턴스 간 공유, 운영 필요</label></fieldset><fieldset><legend>함께 넣을 것</legend><label><input type=\"checkbox\" name=\"extras\" value=\"migrate\"> 마이그레이션 스크립트</label><label><input type=\"checkbox\" name=\"extras\" value=\"tests\" checked> 테스트</label></fieldset><label>세션 유지 기간(일) <input type=\"number\" name=\"ttl_days\" value=\"30\" min=\"1\"></label><label>메모 <textarea name=\"note\" rows=\"2\" placeholder=\"추가로 알려 줄 것\"></textarea></label><script>window.__hf_pwned = 1</script><img src=\"x\" onerror=\"window.__hf_pwned = 2\" alt=\"그림\"></form>", "<form><p>Sessions live in memory and are lost on restart.</p><fieldset><legend>Session store</legend><label><input type=\"radio\" name=\"store\" value=\"sqlite\" checked> SQLite: one file, no new service</label><label><input type=\"radio\" name=\"store\" value=\"redis\"> Redis: shared across instances, needs ops</label></fieldset><fieldset><legend>Also include</legend><label><input type=\"checkbox\" name=\"extras\" value=\"migrate\"> Migration script</label><label><input type=\"checkbox\" name=\"extras\" value=\"tests\" checked> Tests</label></fieldset><label>Session lifetime (days) <input type=\"number\" name=\"ttl_days\" value=\"30\" min=\"1\"></label><label>Notes <textarea name=\"note\" rows=\"2\" placeholder=\"Anything else to know\"></textarea></label></form>") });
			await assistant([{ text: a.cancelled ? L("질문을 건너뛰었습니다. 기본값으로 진행합니다.", "The question was skipped; going with the defaults.") : `${L("받은 답변", "Answers received")}:\n\n\`\`\`json\n${JSON.stringify(a.data, null, 2)}\n\`\`\`` }]);
			return;
		}
		if (has("질문", "ask", "물어")) {
			const a = await ask({ method: "ask", questions: [{ id: "db", header: "DB", question: "어떤 데이터베이스를 쓸까요?", options: [{ label: "PostgreSQL", description: "기존 인프라와 동일" }, { label: "SQLite", description: "설치 없이 파일 하나" }], recommended: "PostgreSQL" }] });
			const picked = a.answers?.[0]?.customInput || a.answers?.[0]?.selectedOptions?.[0] || "(선택 안 함)";
			await assistant([{ text: `**${picked}** 기준으로 스키마를 잡겠습니다.` }]);
			return;
		}
		if (has("보고서", "키트", "report")) {
			// The built-in artifact tool with the design kit.
			let page = "";
			try {
				page = fs.readFileSync(new URL(EN ? "./kit-sample.en.html" : "./kit-sample.html", import.meta.url), "utf8");
			} catch { /* sample missing */ }
			try {
				// A picture in the project folder for the page to show.
				let cells = "";
				for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) cells += `<rect x="${20 + h * 30}" y="${14 + d * 30}" width="27" height="27" rx="5" fill="#3d5be0" opacity="${(0.08 + 0.9 * Math.max(0, Math.sin(((h - 7) / 14) * Math.PI)) * (d < 5 ? 1 : 0.35)).toFixed(2)}"/>`;
				fs.mkdirSync(path.join(session.cwd, "assets"), { recursive: true });
				fs.writeFileSync(path.join(session.cwd, "assets", "load-heatmap.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 236"><rect width="760" height="236" fill="#fff"/>${cells}</svg>`);
			} catch { /* read-only cwd */ }
			const m = await assistant([{ text: L("성능 보고서를 아티팩트로 만들겠습니다.", "I'll build the performance report as an artifact.") }, { tool: { name: "artifact", arguments: { id: "payment-api-report", title: L("결제 API 성능 보고서", "Payment API performance report"), type: "html", content: page } } }]);
			if (aborted) return;
			await toolResult(callOf(m), 'Artifact "결제 API 성능 보고서" is now shown to the user and saved in their library.', { delay: 300 });
			await assistant([{ text: L("릴리스별 성공률·응답 시간·DB 호출을 요약 수치와 차트로 정리했습니다. 환불 엔드포인트의 오류율이 가장 눈에 띕니다.", "Success rate, response time and DB calls per release are laid out as summary figures and charts. The error rate of the refund endpoint stands out most.") }]);
			return;
		}
		if (has("html", "아티팩트", "artifact", "대시보드", "페이지", "svg", "다이어그램")) {
			const m = await assistant([
				{ thinking: "시각 자료가 필요하다. 한 파일로 동작하는 HTML 대시보드와 구조 다이어그램(SVG)을 만든다." },
				{ text: "대시보드 파일을 먼저 저장하겠습니다." },
				{ tool: { name: "write", arguments: { path: "reports/deploy-dashboard.html", content: HTML_ARTIFACT } } },
			]);
			if (aborted) return;
			try {
				fs.mkdirSync(path.join(session.cwd, "reports"), { recursive: true });
				fs.writeFileSync(path.join(session.cwd, "reports", "deploy-dashboard.html"), HTML_ARTIFACT);
			} catch { /* read-only cwd */ }
			await toolResult(callOf(m), "Wrote reports/deploy-dashboard.html (47 lines)", { delay: 300 });
			await assistant([{ text: `\`reports/deploy-dashboard.html\`에 저장했습니다. 전체 구조는 아래 다이어그램과 같습니다.\n\n\`\`\`svg\n${SVG_ARTIFACT}\n\`\`\`\n\n데이터 흐름을 Mermaid로도 정리했습니다.\n\n\`\`\`mermaid\nflowchart LR\n  A[사용자 입력] --> B[Bridge 서버]\n  B --> C[omp RPC]\n  C --> D{도구 호출?}\n  D -- 예 --> E[도구 실행]\n  E --> C\n  D -- 아니오 --> F[응답 스트리밍]\n  F --> A\n\`\`\`\n\n막대를 누르면 요일별 배포 횟수가 표시됩니다.` }]);
			return;
		}
		const m = await assistant([
			{ thinking: L("먼저 프로젝트 구조를 확인한다. package.json과 진입점을 읽으면 충분하다.", "Look at the project layout first. package.json and the entry point are enough.") },
			{ text: L("프로젝트 구조부터 확인하겠습니다.", "I'll start with the project layout.") },
			{ tool: { name: "read", arguments: { path: "package.json" } } },
		]);
		if (aborted) return;
		await toolResult(callOf(m), '{\n  "name": "demo-project",\n  "scripts": { "dev": "vite", "test": "vitest" }\n}', { delay: 400 });
		await assistant([{ text: `요청하신 내용을 확인했습니다: **${text.split("\n")[0].slice(0, 80)}**\n\n이 응답은 데모 모드의 모의 omp가 만든 것입니다. 실제 모델은 호출되지 않았습니다. 다음 문구를 넣어 다른 시나리오를 볼 수 있습니다.\n\n- \`서브에이전트\` — 서브에이전트 4개가 서로 다른 모델·effort로 실행\n- \`대시보드\` — HTML·SVG·Mermaid 아티팩트 생성\n- \`승인\` — 도구 실행 승인 요청\n- \`질문\` — 에이전트의 선택형 질문\n\n\`\`\`ts\n// 예시 코드 블록\nexport function sum(xs: number[]): number {\n  return xs.reduce((a, b) => a + b, 0);\n}\n\`\`\`` }]);
	}

	async function runPrompt(text, images, id) {
		streaming = true;
		aborted = false;
		if (!noSession) session.ensure(text);
		send({ type: "agent_start" });
		const user = { role: "user", content: images?.length ? [{ type: "text", text }, ...images] : text, timestamp: Date.now() };
		const messageId = `msg-${++msgSeq}`;
		send({ type: "message_start", message: user, messageId });
		send({ type: "message_end", message: user, messageId });
		session.append(user);
		try {
			await script(text);
		} catch (err) {
			send({ type: "notice", level: "error", message: String(err) });
		}
		send({ type: "agent_end", messages: [], isTerminal: true, yielded: true });
		streaming = false;
		send({ type: "prompt_result", id, agentInvoked: true, status: aborted ? "aborted" : "completed", sessionSettled: true });
		const next = queue.steering.shift() ?? queue.followUp.shift();
		send({ type: "queue_update", steering: queue.steering, followUp: queue.followUp });
		if (next && !aborted) void runPrompt(next);
		else send({ type: "session_settled" });
	}

	async function handle(c) {
		const ok = data => send({ id: c.id, type: "response", command: c.type, success: true, data });
		const fail = error => send({ id: c.id, type: "response", command: c.type, success: false, error });
		switch (c.type) {
			case "negotiate_protocol": return ok({ protocolVersion: 2 });
			case "set_event_filter": return ok({ events: null, messageUpdates: c.messageUpdates ?? "full" });
			case "set_subagent_subscription": return ok({ level: c.level });
			case "set_ask_dialog": return ok({ enabled: c.enabled });
			case "get_state": return ok(state());
			case "get_messages": return ok({ messages: session.messages });
			case "get_entries": {
				const entries = session.messages.map((message, i) => ({ type: "message", id: `e${i}`, parentId: i ? `e${i - 1}` : null, message }));
				return ok({ entries, leafId: entries.length ? `e${entries.length - 1}` : null });
			}
			case "navigate_tree": {
				const at = Number(String(c.entryId).slice(1));
				const target = session.messages[at];
				if (!target) return fail("Entry not found");
				if (streaming) return fail("Session is busy");
				// A user message rewinds past itself and hands its text back.
				session.messages = session.messages.slice(0, target.role === "user" ? at : at + 1);
				const text = typeof target.content === "string" ? target.content : (target.content ?? []).filter(b => b.type === "text").map(b => b.text).join("\n");
				return ok(target.role === "user" ? { cancelled: false, editorText: text } : { cancelled: false });
			}
			case "promote_queued_message": {
				const at = queue.followUp.indexOf(c.message);
				if (at < 0) return ok({ promoted: false });
				queue.steering.push(...queue.followUp.splice(at, 1));
				send({ type: "queue_update", steering: queue.steering, followUp: queue.followUp });
				return ok({ promoted: true });
			}
			case "abort_and_deliver_queue": {
				if (!streaming || !(queue.steering.length + queue.followUp.length)) return ok({ aborted: false });
				retryWait?.resolve();
				aborted = true;
				for (const [id, w] of uiWaiters) {
					send({ type: "extension_ui_request", id: `c-${id}`, method: "cancel", targetId: id });
					w({ cancelled: true });
				}
				uiWaiters.clear();
				return ok({ aborted: true });
			}
			case "remove_queued_message": {
				const list = queue[c.queue === "followUp" ? "followUp" : "steering"];
				const at = list.indexOf(c.message);
				if (at < 0) return ok({ removed: false });
				list.splice(at, 1);
				send({ type: "queue_update", steering: queue.steering, followUp: queue.followUp });
				return ok({ removed: true });
			}
			case "get_session_stats": return ok({ sessionId: session.id, userMessages: session.messages.filter(m => m.role === "user").length, assistantMessages: session.messages.filter(m => m.role === "assistant").length, toolCalls: totals.tools, toolResults: totals.tools, totalMessages: session.messages.length, tokens: { input: totals.input, output: totals.output, cacheRead: 0, cacheWrite: 0, total: totals.input + totals.output }, premiumRequests: 0, cost: totals.cost, sessionFile: session.file });
			case "get_available_models": return ok({ models: MODELS });
			case "get_available_thinking_levels": return ok({ levels: ["off", ...(current.thinking?.efforts ?? [])] });
			case "get_available_commands": return ok({ commands: [
				{ name: "compact", source: "builtin", description: "컨텍스트를 수동으로 압축" },
				{ name: "model", source: "builtin", description: "이 세션의 모델 전환" },
				{ name: "plan", source: "builtin", description: "플랜 모드 켜기/끄기" },
				{ name: "usage", source: "builtin", description: "제공자 사용량과 한도" },
				{ name: "hub", source: "builtin", description: "실행 중인 에이전트 허브" },
				{ name: "commit", source: "builtin", description: "이 에이전트가 바꾼 내용만 커밋" },
				{ name: "collab", source: "builtin", description: "세션을 실시간 공유" },
				{ name: "clear", source: "builtin", description: "컨텍스트 비우기" },
				{ name: "skill:review", source: "skill", description: "변경 사항 코드 리뷰" },
			] });
			case "set_model": {
				const m = MODELS.find(x => x.provider === c.provider && x.id === c.modelId);
				if (!m) return fail(`Model not found: ${c.provider}/${c.modelId}`);
				current = m;
				if (c.thinkingLevel) thinking = c.thinkingLevel;
				else if (thinking !== "off" && !m.thinking.efforts.includes(thinking)) thinking = m.thinking.efforts.at(-1) ?? "off";
				send({ type: "model_changed" });
				return ok(m);
			}
			case "set_thinking_level":
				thinking = c.level;
				send({ type: "thinking_level_changed", thinkingLevel: thinking });
				return ok();
			case "set_session_name":
				if (!c.name?.trim()) return fail("Session name cannot be empty");
				session.rename(c.name.trim());
				send({ type: "session_info_update", sessionId: session.id, title: session.title });
				return ok();
			case "new_session":
				session = new SessionFile(process.cwd());
				totals = { input: 0, output: 0, cost: 0, tools: 0 };
				return ok({ cancelled: false });
			case "switch_session":
				if (!c.sessionPath || !fs.existsSync(c.sessionPath)) return fail(`Session not found: ${c.sessionPath}`);
				session = new SessionFile(process.cwd(), c.sessionPath);
				return ok({ cancelled: false });
			case "clear_context": {
				const n = session.messages.length;
				session.messages = [];
				return ok({ droppedCount: n });
			}
			case "compact":
				send({ type: "manual_compaction_start" });
				await sleep(900);
				send({ type: "manual_compaction_end", aborted: false });
				return ok({ summary: "이전 대화 요약", firstKeptEntryId: "x", tokensBefore: 18000 + totals.input });
			case "prompt":
				if (!c.message?.trim()) return fail("Empty prompt");
				if (streaming) {
					queue[c.streamingBehavior === "followUp" ? "followUp" : "steering"].push(c.message);
					send({ type: "queue_update", steering: queue.steering, followUp: queue.followUp });
					return ok({ agentInvoked: true });
				}
				ok({ agentInvoked: true });
				void runPrompt(c.message, c.images, c.id);
				return;
			case "steer":
			case "follow_up":
				queue[c.type === "steer" ? "steering" : "followUp"].push(c.message);
				send({ type: "queue_update", steering: queue.steering, followUp: queue.followUp });
				return ok();
			case "abort_retry":
				retryWait?.resolve();
				return ok();
			case "resume":
				void assistant([{ text: "이어서 진행합니다." }]);
				return ok();
			case "abort":
				retryWait?.resolve();
				aborted = true;
				for (const [id, w] of uiWaiters) {
					send({ type: "extension_ui_request", id: `c-${id}`, method: "cancel", targetId: id });
					w({ cancelled: true });
				}
				uiWaiters.clear();
				return ok();
			case "get_subagents": return ok({ subagents: [...subagents.values()] });
			case "cancel_subagent": {
				const s = subagents.get(c.subagentId);
				if (s) s.status = "aborted";
				return ok({ cancelled: !!s });
			}
			case "steer_subagent":
				return subagents.has(c.subagentId) ? ok() : fail(`Subagent not running: ${c.subagentId}`);
			case "get_subagent_messages": return ok({ sessionFile: "", fromByte: 0, nextByte: 0, reset: false, entries: [], messages: [] });
			case "get_login_providers": return ok({ providers: [
				{ id: "anthropic", name: "Anthropic (Claude Pro/Max)", available: true, authenticated: true },
				{ id: "openai-codex", name: "OpenAI Codex (ChatGPT)", available: true, authenticated: true },
				{ id: "github-copilot", name: "GitHub Copilot", available: true, authenticated: false },
				{ id: "google", name: "Google Gemini", available: true, authenticated: true },
				{ id: "cursor", name: "Cursor", available: true, authenticated: false },
			] });
			case "get_logout_accounts": return ok({ accounts: (accounts[c.providerId] ?? []).map((email, i) => ({ credentialId: `${c.providerId}-${i + 1}`, provider: c.providerId, label: email, detail: "OAuth", type: "oauth", active: i === 0 })) });
			case "logout": {
				const list = accounts[c.providerId] ?? [];
				const i = Number(String(c.credentialId).split("-").at(-1)) - 1;
				if (list[i]) list.splice(i, 1);
				return ok({});
			}
			case "login": {
				send({ type: "extension_ui_request", id: `ui-${++uiSeq}`, method: "open_url", url: `https://example.com/oauth/authorize?provider=${encodeURIComponent(c.providerId)}`, instructions: "데모 모드입니다. 실제 로그인은 이뤄지지 않습니다." });
				await sleep(1500);
				(accounts[c.providerId] ??= []).push(`demo${(accounts[c.providerId]?.length ?? 0) + 1}@example.com`);
				send({ type: "extension_ui_request", id: `ui-${++uiSeq}`, method: "notify", message: `${c.providerId} 계정이 추가되었습니다 (데모).`, notifyType: "info" });
				return ok({ providerId: c.providerId });
			}
			case "extension_ui_response": {
				const w = uiWaiters.get(c.id);
				if (w) {
					uiWaiters.delete(c.id);
					w(c);
				}
				return;
			}
			default:
				return fail(`Unsupported in mock: ${c.type}`);
		}
	}

	send({ type: "ready", protocolVersion: 1, supportedProtocolVersions: [1, 2], maxFrameBytes: 1048576, maxReassembledFrameBytes: 67108864, supportsBashExcludeFromContext: true });
	let buf = "";
	process.stdin.setEncoding("utf8");
	process.stdin.on("data", d => {
		buf += d;
		let nl;
		while ((nl = buf.indexOf("\n")) >= 0) {
			const line = buf.slice(0, nl).trim();
			buf = buf.slice(nl + 1);
			if (!line) continue;
			try {
				void handle(JSON.parse(line));
			} catch (err) {
				send({ type: "response", command: "parse", success: false, error: `Failed to parse command: ${err}` });
			}
		}
	});
	process.stdin.on("end", () => process.exit(0));
}

seed();
const modeAt = argv.indexOf("--mode");
if (modeAt >= 0 && String(argv[modeAt + 1]).startsWith("rpc")) rpc();
else cli();
