// Wraps the packaged desktop app (npm run build:desktop) in a Windows installer.
// Usage: npm run build:setup   →   release/OhmyPiUI-Setup-<version>.exe
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, Platform } from "electron-builder";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
if (process.platform !== "win32") throw new Error("설치 프로그램은 Windows에서만 만들 수 있습니다.");

const appDir = path.join(root, "release", `OhmyPiUI-win32-${process.arch}`);
if (!process.argv.includes("--reuse") || !fs.existsSync(path.join(appDir, "OhmyPiUI.exe")))
	execFileSync(process.execPath, [path.join(root, "scripts", "build-desktop.mjs")], { cwd: root, stdio: "inherit" });
// The installer goes to other PCs, where this checkout's bundled omp does not exist:
// leave the pointer out of it, and put it back for the folder build afterwards.
const pointer = path.join(appDir, "resources", "app", "vendor-path.txt");
const pointerText = fs.existsSync(pointer) ? fs.readFileSync(pointer, "utf8") : undefined;
fs.rmSync(pointer, { force: true });

// A ready-made omp goes inside the installer, so the installed app works on a PC without omp.
// Taken from this PC's installed omp (or OMPUI_OMP_PATH); --no-omp leaves it out.
const packedDir = path.join(appDir, "resources", "app", "omp");
fs.rmSync(packedDir, { recursive: true, force: true });
if (!process.argv.includes("--no-omp")) {
	const source = [process.env.OMPUI_OMP_PATH, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "omp", "omp.exe")].find(p => p && fs.existsSync(p));
	if (!source) throw new Error("설치본에 넣을 omp.exe를 찾지 못했습니다. omp를 설치하거나 OMPUI_OMP_PATH로 지정하세요 (omp 없이 만들려면 --no-omp).");
	const version = execFileSync(source, ["--version"], { encoding: "utf8" }).trim().split(/\r?\n/)[0].replace(/^omp\//, "");
	fs.mkdirSync(packedDir, { recursive: true });
	fs.copyFileSync(source, path.join(packedDir, "omp.exe"));
	fs.writeFileSync(path.join(packedDir, "version.txt"), version);
	const license = path.join(root, "vendor", "oh-my-pi", "LICENSE");
	if (fs.existsSync(license)) fs.copyFileSync(license, path.join(packedDir, "LICENSE.txt"));
	console.log(`[build-setup] omp ${version} 포함 (${Math.round(fs.statSync(source).size / 1024 / 1024)} MB): ${source}`);
}

console.log("[build-setup] 설치 프로그램 만드는 중");
const artifacts = await build({
	targets: Platform.WINDOWS.createTarget("nsis", process.arch === "arm64" ? 3 : 1),
	prepackaged: appDir,
	publish: "never",
	config: {
		appId: "dev.ohmypiui.desktop",
		productName: "OhmyPiUI",
		copyright: "MIT License",
		directories: { output: path.join(root, "release") },
		win: {
			icon: path.join(root, "electron", "assets", "icon.ico"),
			// The exe already carries its icon and version info, and nothing is code-signed.
			signAndEditExecutable: false,
		},
		nsis: {
			oneClick: false,
			perMachine: false,
			allowToChangeInstallationDirectory: true,
			createDesktopShortcut: true,
			createStartMenuShortcut: true,
			shortcutName: "OhmyPiUI",
			uninstallDisplayName: "OhmyPiUI",
			// Settings and omp's own state live in the user profile and are kept on uninstall.
			deleteAppDataOnUninstall: false,
			artifactName: "OhmyPiUI-Setup-${version}.${ext}",
			installerIcon: path.join(root, "electron", "assets", "icon.ico"),
			uninstallerIcon: path.join(root, "electron", "assets", "icon.ico"),
		},
	},
}).finally(() => {
	// The folder build keeps using this checkout's omp through the pointer.
	fs.rmSync(packedDir, { recursive: true, force: true });
	if (pointerText !== undefined) fs.writeFileSync(pointer, pointerText);
});

const setup = artifacts.find(a => a.endsWith(".exe"));
if (!setup) throw new Error("설치 파일이 만들어지지 않았습니다.");
// Leftovers nobody needs next to the installer.
for (const f of ["builder-debug.yml", "builder-effective-config.yaml", "latest.yml", `${path.basename(setup)}.blockmap`]) fs.rmSync(path.join(root, "release", f), { force: true });
const bytes = fs.readFileSync(setup);
console.log(`[build-setup] 완료: ${setup}`);
console.log(`[build-setup] 크기 ${Math.round(bytes.length / 1024 / 1024)} MB · 버전 ${pkg.version} · SHA-256 ${createHash("sha256").update(bytes).digest("hex")}`);
