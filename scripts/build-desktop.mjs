// Packages the desktop app into a folder with OhmyPiUI.exe (or the platform's equivalent).
// Usage: npm run build:desktop   →   release/OhmyPiUI-<platform>-<arch>/
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packager } from "@electron/packager";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const electronVersion = JSON.parse(fs.readFileSync(path.join(root, "node_modules", "electron", "package.json"), "utf8")).version;
const out = path.join(root, "release");
const stage = path.join(out, ".stage");

console.log("[build-desktop] UI와 서버 빌드");
execFileSync(process.execPath, [path.join(root, "scripts", "build.mjs")], { cwd: root, stdio: "inherit" });

// Only what the app loads at run time. The server is one bundled file; the one module kept
// outside it is the terminal's native one, copied below.
console.log("[build-desktop] 패키지 내용 준비");
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const dir of ["dist", "dist-server", "electron", "mock"]) fs.cpSync(path.join(root, dir), path.join(stage, dir), { recursive: true, filter: src => !src.endsWith(".map") });
// The terminal's native module is loaded at run time: its scripts and this platform's binaries.
const pty = path.join(root, "node_modules", "node-pty");
const ptyBin = path.join("prebuilds", `${process.platform}-${process.arch}`);
if (fs.existsSync(path.join(pty, ptyBin))) {
	const to = path.join(stage, "node_modules", "node-pty");
	fs.mkdirSync(to, { recursive: true });
	for (const part of ["package.json", "LICENSE", "lib", ptyBin]) fs.cpSync(path.join(pty, part), path.join(to, part), { recursive: true, filter: src => !/\.(map|pdb|ts)$/.test(src) && !src.endsWith(".test.js") });
} else console.log(`[build-desktop] node-pty에 ${ptyBin} 바이너리가 없어 터미널 패널은 빠집니다.`);
const apk = path.join(root, "dist-android", "ompui.apk");
if (fs.existsSync(apk)) {
	fs.mkdirSync(path.join(stage, "dist-android"));
	fs.copyFileSync(apk, path.join(stage, "dist-android", "ompui.apk"));
} else console.log("[build-desktop] Android APK가 없어 '휴대폰 앱 다운로드'는 빠집니다 (npm run build:android 후 다시 빌드).");
fs.writeFileSync(
	path.join(stage, "package.json"),
	JSON.stringify({ name: pkg.name, productName: "OhmyPiUI", version: pkg.version, description: pkg.description, license: pkg.license, type: "module", main: pkg.main }, null, "\t"),
);
// The bundled omp (git submodule + its dependencies) is far too large to ship inside the app.
// An app built here can still use the copy prepared in this checkout.
if (fs.existsSync(path.join(root, "vendor", ".runtime", "bundled.json"))) fs.writeFileSync(path.join(stage, "vendor-path.txt"), path.join(root, "vendor"));

const [appPath] = await packager({
	dir: stage,
	out,
	name: "OhmyPiUI",
	appVersion: pkg.version,
	electronVersion,
	platform: process.platform,
	arch: process.arch,
	overwrite: true,
	prune: false,
	// Plain files: the demo omp is started as a child process from this folder.
	asar: false,
	icon: path.join(root, "electron", "assets", process.platform === "win32" ? "icon.ico" : "icon.png"),
	appCopyright: "MIT License",
	win32metadata: { CompanyName: "OhmyPiUI", FileDescription: "OhmyPiUI — oh-my-pi desktop GUI", ProductName: "OhmyPiUI", InternalName: "OhmyPiUI" },
});
fs.rmSync(stage, { recursive: true, force: true });

const exe = path.join(appPath, process.platform === "win32" ? "OhmyPiUI.exe" : "OhmyPiUI");
const size = fs.readdirSync(appPath, { recursive: true, withFileTypes: true }).reduce((n, e) => (e.isFile() ? n + fs.statSync(path.join(e.parentPath ?? e.path, e.name)).size : n), 0);
console.log(`[build-desktop] 완료: ${exe}`);
console.log(`[build-desktop] 폴더 크기 ${Math.round(size / 1024 / 1024)} MB — 폴더째 옮기면 다른 PC에서도 실행됩니다.`);
