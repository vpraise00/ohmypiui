// Types shared by the bridge server and the UI.
// omp wire shapes are kept loose on purpose: unknown fields must survive.

export type Json = any;

export interface ContentBlock {
	type: string;
	text?: string;
	thinking?: string;
	id?: string;
	name?: string;
	arguments?: Record<string, Json>;
	data?: string;
	mimeType?: string;
	/** UI-only: raw JSON fragments of a tool call still streaming. */
	_argsText?: string;
	[k: string]: Json;
}

export interface Message {
	role: string;
	content?: string | ContentBlock[];
	timestamp?: number;
	provider?: string;
	model?: string;
	stopReason?: string;
	errorMessage?: string;
	usage?: Json;
	toolCallId?: string;
	toolName?: string;
	isError?: boolean;
	details?: Json;
	[k: string]: Json;
}

export interface ToolRun {
	toolCallId: string;
	toolName: string;
	args?: Json;
	intent?: string;
	status: "running" | "done" | "error";
	partial?: Json;
	result?: Json;
	startedAt: number;
	endedAt?: number;
}

/** Mirrors omp's AgentProgress (packages/wire + task/task-details.ts). */
export interface SubagentProgress {
	index: number;
	id: string;
	agent: string;
	status: "pending" | "running" | "completed" | "failed" | "aborted";
	task?: string;
	description?: string;
	lastIntent?: string;
	currentTool?: string;
	currentToolArgs?: string;
	currentToolIntent?: string;
	recentTools?: { tool: string; args: string; intent?: string; isError?: boolean; endMs: number }[];
	recentOutput?: string[];
	toolCount?: number;
	requests?: number;
	tokens?: number;
	contextTokens?: number;
	contextWindow?: number;
	cost?: number;
	durationMs?: number;
	resolvedModel?: string;
	resolvedModelIdentity?: string;
	resolvedThinkingLevel?: string;
	modelRole?: string;
	stage?: string;
	completionPercent?: number;
	[k: string]: Json;
}

export interface Subagent {
	id: string;
	index: number;
	agent: string;
	agentSource?: string;
	status: "pending" | "running" | "completed" | "failed" | "aborted";
	description?: string;
	task?: string;
	sessionFile?: string;
	parentToolCallId?: string;
	detached?: boolean;
	progress?: SubagentProgress;
	startedAt: number;
	updatedAt: number;
}

export interface UiRequest {
	id: string;
	method: string;
	title?: string;
	message?: string;
	options?: string[];
	optionDetails?: { description?: string }[];
	placeholder?: string;
	prefill?: string;
	secret?: boolean;
	questions?: Json[];
	url?: string;
	instructions?: string;
	html?: string;
	[k: string]: Json;
}

export interface Notice {
	level: "info" | "warning" | "error";
	message: string;
	at: number;
}

export interface LiveState {
	liveId: string;
	cwd: string;
	/** "session" for normal chats, "util" for the hidden settings helper process. */
	kind: "session" | "util";
	phase: "starting" | "ready" | "exited";
	exitCode?: number | null;
	error?: string;
	sessionFile?: string;
	/** Session source the process runs in when it is not this PC's own omp. */
	env?: string;
	envLabel?: string;
	sessionId?: string;
	title?: string;
	state?: Json;
	stats?: Json;
	messages: Message[];
	streaming: Record<string, Message>;
	tools: Record<string, ToolRun>;
	subagents: Record<string, Subagent>;
	uiRequests: UiRequest[];
	notices: Notice[];
	queue: { steering: string[]; followUp: string[] };
	commands: Json[];
	busy: boolean;
	compacting: boolean;
	/** `until` is when omp will try again; a usage-limit wait can be hours away. */
	retry?: { attempt: number; maxAttempts: number; errorMessage: string; until?: number } | null;
	startedAt: number;
	lastActivity: number;
}

export interface SavedSession {
	path: string;
	id: string;
	cwd: string;
	title?: string;
	firstMessage?: string;
	created: string;
	modified: number;
	size: number;
	status: "complete" | "error" | "aborted" | "interrupted" | "pending" | "unknown";
	model?: string;
	subagentCount: number;
	/** Session source it came from (see SessionSource); absent for this PC's own omp. */
	env?: string;
	envLabel?: string;
}

/** A place omp sessions are read from: this PC, another omp profile, a WSL distro, or a folder. */
export interface SessionSource {
	id: string;
	kind: "local" | "profile" | "wsl" | "dir";
	label: string;
	/** Agent directory as this PC sees it (a \\wsl.localhost path for WSL). */
	agentDir: string;
	/** Whether sessions from here can be resumed (omp is installed there). */
	canRun: boolean;
	note?: string;
	count?: number;
}

export interface OmpInfo {
	found: boolean;
	demo: boolean;
	path?: string;
	version?: string;
	agentDir: string;
	/** Which omp is in use. */
	origin?: "installed" | "bundled" | "demo";
	/** The copy that ships with OhmyPiUI as a git submodule (vendor/oh-my-pi). */
	bundled?: { present: boolean; ready: boolean; version?: string; path: string; /** shipped inside the installed app */ packed?: boolean; /** source checkout: `npm run omp:setup` works */ canSetup?: boolean };
}

export interface AppConfig {
	ompPath?: string;
	demo?: boolean;
	approvalMode?: "" | "always-ask" | "always-ask-cached" | "write" | "yolo";
	recentProjects: string[];
	remotePort?: number;
	/** "auto": an installed omp if there is one, otherwise the bundled copy. */
	ompSource?: "auto" | "installed" | "bundled";
	/**
	 * The omp whose logins, settings, models and plugins the app shows and whose environment new
	 * sessions start in: a source id ("local" or a WSL distro). Unset means this PC.
	 */
	primaryEnv?: string;
	/** Read sessions from WSL distros too (default on). */
	scanWsl?: boolean;
	/** Extra omp agent directories whose sessions are listed. */
	extraAgentDirs?: string[];
	/** Tell the model how to write artifacts this app can show and keep (default on). */
	artifactGuide?: boolean;
	/** Saved rate-limit resets are spent only after the user approves each one (default on). */
	resetConfirm?: boolean;
	/** When every account is at its usage limit, wait for the reset and carry on (default on). */
	autoContinue?: boolean;
	/** Give sessions the app's own browser, so its pages can be watched in the Browser panel (default on). */
	browserView?: boolean;
	/** Look for new releases of the app (default on). */
	updateCheck?: boolean;
}

/** One entry of the artifact library (content is fetched separately). */
export interface LibraryArtifact {
	key: string;
	/** Id of the artifact inside its session (see src/lib/artifacts.ts). */
	artifactId: string;
	/** Session file the artifact came from. */
	session: string;
	sessionTitle?: string;
	cwd?: string;
	env?: string;
	title: string;
	/** Name given by the user; shown instead of title. */
	customTitle?: string;
	kind: "html" | "svg" | "mermaid" | "markdown" | "code";
	lang: string;
	path?: string;
	versions: number;
	size: number;
	stamp: string;
	pinned?: boolean;
	createdAt: number;
	updatedAt: number;
}

export interface LibraryVersion {
	content: string;
	at?: number;
	source?: string;
}

export interface AgentDef {
	name: string;
	description: string;
	source: "bundled" | "user" | "project";
	path?: string;
	model?: string;
	thinking?: string;
	tools?: string;
	spawns?: string;
}

export interface RemoteStatus {
	enabled: boolean;
	port?: number;
	urls: string[];
	/** The same addresses with where each one works and a QR code for it. */
	addresses: RemoteAddress[];
	code?: string;
	qr?: string;
	devices: { id: string; name: string; pairedAt: number; lastSeen: number; online: boolean }[];
}

/** One way to reach this PC. A Tailscale address works from any network the phone is on. */
export interface RemoteAddress {
	url: string;
	kind: "lan" | "tailscale";
	qr: string;
}

export interface MobileStatus {
	/** Whether the Android app has been built on this PC. */
	available: boolean;
	size?: number;
	sha256?: string;
	builtAt?: number;
	remoteEnabled: boolean;
}

export interface MobileLink extends MobileStatus {
	url: string;
	qr: string;
	expiresAt: number;
}

export interface Hello {
	role: "local" | "remote";
	omp: OmpInfo;
	config: AppConfig;
	home: string;
	platform: string;
	electron: boolean;
	version: string;
	sources: SessionSource[];
	/** Shells the terminal panel can start; empty when this build or this client has no terminal. */
	shells: TerminalShell[];
	/** Whether this PC has a browser the app can run for agents. */
	browser: boolean;
	/** A newer release of the app, when one was found. Local window only. */
	update?: UpdateState;
}

/** A plugin offered by one of omp's marketplaces. */
export interface PluginEntry {
	/** name@marketplace */
	id: string;
	name: string;
	title?: string;
	marketplace: string;
	description?: string;
	category?: string;
	author?: string;
	homepage?: string;
	version?: string;
	/** Repository or package the plugin comes from, when it is not inside the marketplace itself. */
	from?: string;
	installable: boolean;
	tags: string[];
}
export interface PluginMarketplace {
	name: string;
	source: string;
	owner?: string;
	description?: string;
	updatedAt?: string;
	count: number;
	error?: boolean;
}
export interface PluginInstalled {
	id: string;
	kind: "marketplace" | "npm";
	version?: string;
	enabled: boolean;
	scopes: string[];
}
export interface PluginCatalog {
	marketplaces: PluginMarketplace[];
	plugins: PluginEntry[];
	installed: PluginInstalled[];
	error?: string;
}

/** Where the app stands against the latest release. */
export interface UpdateState {
	status: "none" | "available" | "downloading" | "ready";
	current: string;
	version?: string;
	/** Release page, for the cases the app cannot install by itself. */
	page?: string;
	size?: number;
	received?: number;
	error?: string;
	/** The installed Windows app can download and run the installer itself. */
	canInstall: boolean;
	checkedAt?: number;
}

/** A page of the agent's browser. */
export interface BrowserTarget {
	target: string;
	url: string;
	title: string;
}
/** One screencast frame: a JPEG and the page size in CSS pixels it shows. */
export interface BrowserFrame {
	target: string;
	data: string;
	w: number;
	h: number;
}

export interface TerminalShell {
	id: string;
	label: string;
}
export interface TerminalInfo {
	id: string;
	shell: string;
	title: string;
	cwd: string;
	exited?: number;
}

/** Server → client push frames. */
export type Push =
	| { ev: "live"; liveId: string; frame: Json }
	| { ev: "live.added"; live: LiveState }
	| { ev: "live.removed"; liveId: string }
	| { ev: "sessions.changed" }
	| { ev: "artifacts.changed" }
	| { ev: "remote.changed"; status: RemoteStatus }
	| { ev: "hello.changed"; hello: Hello }
	| { ev: "update"; update: UpdateState }
	| { ev: "browser.targets"; targets: BrowserTarget[] }
	| { ev: "browser.frame"; frame: BrowserFrame }
	| { ev: "term.data"; term: string; data: string }
	| { ev: "term.exit"; term: string; code: number };

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export const MODEL_ROLES: { id: string; label: string; hint: string; kind?: boolean }[] = [
	{ id: "default", label: "Default", hint: "메인 세션 모델" },
	{ id: "smol", label: "Fast", hint: "가볍고 빠른 작업, scout·sonic 에이전트" },
	{ id: "slow", label: "Thinking", hint: "깊은 추론, reviewer 에이전트" },
	{ id: "plan", label: "Architect", hint: "플랜 모드" },
	{ id: "task", label: "Subtask", hint: "task 서브에이전트 (비우면 세션 모델 상속)" },
	{ id: "commit", label: "Commit", hint: "커밋 메시지 작성" },
	{ id: "vision", label: "Vision", hint: "이미지 분석" },
	{ id: "advisor", label: "Advisor", hint: "어드바이저 리뷰" },
	{ id: "tiny", label: "Tiny", hint: "제목 생성 등 백그라운드 작업" },
	{ id: "memory", label: "Memory", hint: "메모리 정리" },
	{ id: "widget", label: "Job widgets", hint: "백그라운드 작업 위젯" },
	{ id: "image", label: "Image", hint: "이미지 생성", kind: true },
	{ id: "web", label: "Web", hint: "검색 기반 답변", kind: true },
	{ id: "judge", label: "Judge", hint: "판정", kind: true },
];
