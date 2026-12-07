// Prepares the bundled omp (git submodule vendor/oh-my-pi) so OhmyPiUI can run it
// without a separately installed omp:
//   1. checks the submodule out,
//   2. finds Bun (omp's runtime) or installs a private copy under vendor/.runtime,
//   3. installs omp's workspace dependencies,
//   4. provides the prebuilt native addon (from an installed omp, else from npm),
//   5. starts the source CLI once to prove it works.
// Usage: npm run omp:setup
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sub = path.join(root, "vendor", "oh-my-pi");
const runtime = path.join(root, "vendor", ".runtime");
const win = process.platform === "win32";
const exe = win ? "bun.exe" : "bun";

const step = msg => console.log(`\n▸ ${msg}`);
function run(cmd, args, opts = {}) {
	const r = spawnSync(cmd, args, { stdio: "inherit", shell: win && /\.(cmd|bat)$/i.test(cmd), ...opts });
	if (r.status !== 0) throw new Error(`${path.basename(cmd)} ${args.join(" ")} 실패 (코드 ${r.status})`);
}
const npm = win ? "npm.cmd" : "npm";

function versionOf(bin) {
	try {
		return execFileSync(bin, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return undefined;
	}
}
const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) >= 0;

function findFile(dir, name, depth = 5) {
	let entries;
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return undefined;
	}
	for (const e of entries) if (e.isFile() && e.name === name) return path.join(dir, e.name);
	if (depth > 0)
		for (const e of entries)
			if (e.isDirectory()) {
				const hit = findFile(path.join(dir, e.name), name, depth - 1);
				if (hit) return hit;
			}
	return undefined;
}

// 1 ── submodule
step("omp 소스(서브모듈) 확인");
if (!fs.existsSync(path.join(sub, "package.json"))) run("git", ["submodule", "update", "--init", "--depth", "1", "vendor/oh-my-pi"], { cwd: root });
const agentPkg = JSON.parse(fs.readFileSync(path.join(sub, "packages", "coding-agent", "package.json"), "utf8"));
const version = agentPkg.version;
const needBun = String(agentPkg.engines?.bun ?? ">=1.0.0").replace(/[^\d.]/g, "");
console.log(`omp ${version} (Bun ${needBun} 이상 필요)`);

// 2 ── Bun
step("Bun 런타임 확인");
let bun;
for (const cand of ["bun", path.join(os.homedir(), ".bun", "bin", exe), findFile(path.join(runtime, "node_modules"), exe)]) {
	if (!cand) continue;
	const v = versionOf(cand);
	if (v && newer(v, needBun)) {
		bun = cand;
		break;
	}
}
if (!bun) {
	console.log("쓸 수 있는 Bun이 없어 vendor/.runtime 에 전용 사본을 설치합니다 (시스템 설정은 바꾸지 않습니다).");
	fs.mkdirSync(runtime, { recursive: true });
	if (!fs.existsSync(path.join(runtime, "package.json"))) fs.writeFileSync(path.join(runtime, "package.json"), '{"private":true}\n');
	run(npm, ["install", "--no-audit", "--no-fund", "bun@latest"], { cwd: runtime });
	bun = findFile(path.join(runtime, "node_modules"), exe);
	if (!bun || !versionOf(bun)) throw new Error("Bun 설치에 실패했습니다.");
}
if (bun === "bun") bun = execFileSync(win ? "where" : "which", ["bun"], { encoding: "utf8" }).split(/\r?\n/)[0].trim();
console.log(`Bun ${versionOf(bun)} — ${bun}`);

// 3 ── workspace dependencies
step("omp 의존성 설치 (처음에는 몇 분 걸립니다)");
run(bun, ["install", "--frozen-lockfile"], { cwd: sub });

// 4 ── native addon
step("네이티브 애드온 준비");
const addon = `pi_natives.${process.platform}-${process.arch}.node`;
const nativeDir = path.join(sub, "packages", "natives", "native");
const target = path.join(nativeDir, addon);
if (!fs.existsSync(target)) {
	const installed = [path.join(os.homedir(), ".omp", "natives", version, addon), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "omp", addon), path.join(os.homedir(), ".local", "bin", addon)].find(p => p && fs.existsSync(p));
	if (installed) {
		fs.copyFileSync(installed, target);
		console.log(`설치된 omp의 애드온을 복사했습니다: ${installed}`);
	} else {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ompui-natives-"));
		fs.writeFileSync(path.join(tmp, "package.json"), '{"private":true}\n');
		run(npm, ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--force", `@oh-my-pi/pi-natives-${process.platform}-${process.arch}@${version}`], { cwd: tmp });
		const got = findFile(path.join(tmp, "node_modules"), addon);
		if (!got) throw new Error(`npm 패키지에서 ${addon} 을 찾지 못했습니다.`);
		fs.copyFileSync(got, target);
		fs.rmSync(tmp, { recursive: true, force: true });
		console.log("npm의 사전 빌드 애드온을 받았습니다.");
	}
} else console.log("이미 있습니다.");

// 5 ── smoke test, launched the same way the app does
step("실행 확인");
const launchDir = path.join(root, "vendor", ".runtime", "launch");
fs.mkdirSync(launchDir, { recursive: true });
const scripts = path.join(sub, "packages", "coding-agent", "scripts");
const out = execFileSync(bun, ["--preload", path.join(scripts, "omp.ts"), path.join(sub, "packages", "coding-agent", "src", "cli.ts"), "--version"], {
	cwd: launchDir,
	env: { ...process.env, OMP_LAUNCH_CWD: root },
	encoding: "utf8",
}).trim();
console.log(out);
fs.writeFileSync(path.join(runtime, "bundled.json"), JSON.stringify({ bun, version, addon: target, preparedAt: new Date().toISOString() }, null, "\t"));
console.log("\n완료: OhmyPiUI가 내장 omp를 사용할 수 있습니다 (설정 › 일반 › omp 실행 방식).");
