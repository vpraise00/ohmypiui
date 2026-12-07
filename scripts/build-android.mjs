// Builds the Android app (android/) into dist-android/ompui.apk without Gradle.
//
// The app has no library dependencies, so the SDK's own tools are enough:
//   aapt2 (resources) → javac (classes) → d8 (dex) → zipalign → apksigner
//
// Needs: a JDK 17+ (JAVA_HOME or on PATH) and the Android SDK (ANDROID_HOME or
// ANDROID_SDK_ROOT) with one "build-tools;<version>" and one "platforms;android-<api>".
//
// Signing: a key is generated on first run and kept, with its random password, in
// ~/.ompui (outside the repository). Updates must be signed with the same key, so keep
// those two files if you want to install a newer build over an older one.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "android");
const work = path.join(root, "dist-android", "build");
const out = path.join(root, "dist-android", "ompui.apk");
const win = process.platform === "win32";
const MIN_SDK = "29";

const fail = msg => {
	console.error(`\n[build-android] ${msg}`);
	process.exit(1);
};
const exists = p => {
	try {
		fs.accessSync(p);
		return true;
	} catch {
		return false;
	}
};
const newest = dir =>
	fs
		.readdirSync(dir)
		.filter(n => /\d/.test(n))
		.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
		.pop();
const walk = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []));

// ── locate tools ───────────────────────────────────────────────────────────
const sdk = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, path.join(os.homedir(), "AppData", "Local", "Android", "Sdk"), path.join(os.homedir(), "Android", "Sdk"), path.join(os.homedir(), "Library", "Android", "sdk")].find(p => p && exists(path.join(p, "build-tools")));
if (!sdk) fail("Android SDK를 찾지 못했습니다. ANDROID_HOME을 SDK 폴더로 지정하세요 (build-tools와 platforms가 들어 있어야 합니다).");
const toolsVersion = newest(path.join(sdk, "build-tools"));
const platform = exists(path.join(sdk, "platforms")) ? newest(path.join(sdk, "platforms")) : undefined;
if (!toolsVersion || !platform) fail("SDK에 build-tools 또는 platforms가 없습니다. sdkmanager로 둘 다 설치하세요.");
const tools = path.join(sdk, "build-tools", toolsVersion);
const androidJar = path.join(sdk, "platforms", platform, "android.jar");
const targetSdk = platform.replace(/\D+/g, "") || "36";
const tool = (name, kind) => path.join(tools, win ? `${name}.${kind}` : name);

const javaHome = process.env.JAVA_HOME && exists(path.join(process.env.JAVA_HOME, "bin")) ? process.env.JAVA_HOME : undefined;
const jdk = name => (javaHome ? path.join(javaHome, "bin", win ? `${name}.exe` : name) : name);

const run = (cmd, args, opts = {}) => {
	try {
		// .bat wrappers (d8, apksigner) need a shell on Windows; arguments here contain no user input.
		return execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"], shell: win && /\.bat$/i.test(cmd), ...opts }).toString();
	} catch (err) {
		fail(`${path.basename(cmd)} 실행 실패: ${err.message.split("\n")[0]}`);
	}
};
const quote = p => (win && /\s/.test(p) ? `"${p}"` : p);

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const versionName = pkg.version;
const [maj, min, pat] = versionName.split(".").map(n => Number.parseInt(n, 10) || 0);
const versionCode = String(maj * 10000 + min * 100 + pat);

console.log(`[build-android] SDK ${sdk}\n[build-android] build-tools ${toolsVersion}, ${platform}, 버전 ${versionName} (${versionCode})`);
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, "gen"), { recursive: true });
fs.mkdirSync(path.join(work, "classes"), { recursive: true });
fs.mkdirSync(path.join(work, "dex"), { recursive: true });

// ── resources ──────────────────────────────────────────────────────────────
const resZip = path.join(work, "res.zip");
run(tool("aapt2", "exe"), ["compile", "--dir", path.join(src, "res"), "-o", resZip]);
const unsigned = path.join(work, "unsigned.apk");
run(tool("aapt2", "exe"), [
	"link",
	"-o", unsigned,
	"-I", androidJar,
	"--manifest", path.join(src, "AndroidManifest.xml"),
	"-A", path.join(src, "assets"),
	"--java", path.join(work, "gen"),
	"--min-sdk-version", MIN_SDK,
	"--target-sdk-version", targetSdk,
	"--version-code", versionCode,
	"--version-name", versionName,
	resZip,
]);

// ── code ───────────────────────────────────────────────────────────────────
const sources = [...walk(path.join(src, "src"), ".java"), ...walk(path.join(work, "gen"), ".java")];
run(jdk("javac"), ["-encoding", "UTF-8", "-source", "11", "-target", "11", "-Xlint:-options", "-classpath", androidJar, "-d", path.join(work, "classes"), ...sources]);
const classes = walk(path.join(work, "classes"), ".class");
run(tool("d8", "bat"), ["--release", "--min-api", MIN_SDK, "--lib", quote(androidJar), "--output", quote(path.join(work, "dex")), ...classes.map(quote)]);

// classes.dex goes into the archive root; aapt (v1) appends to an existing APK.
run(tool("aapt", "exe"), ["add", unsigned, "classes.dex"], { cwd: path.join(work, "dex") });

// ── align and sign ─────────────────────────────────────────────────────────
const aligned = path.join(work, "aligned.apk");
run(tool("zipalign", "exe"), ["-f", "-p", "4", unsigned, aligned]);

const keyDir = path.join(os.homedir(), ".ompui");
const keystore = path.join(keyDir, "android-release.jks");
const passFile = path.join(keyDir, "android-release.pass");
fs.mkdirSync(keyDir, { recursive: true });
if (!exists(keystore) || !exists(passFile)) {
	fs.rmSync(keystore, { force: true });
	fs.writeFileSync(passFile, randomBytes(24).toString("base64url"), { mode: 0o600 });
	run(jdk("keytool"), ["-genkeypair", "-keystore", keystore, "-storepass:file", passFile, "-alias", "ompui", "-keyalg", "RSA", "-keysize", "3072", "-validity", "10950", "-dname", "CN=OhmyPiUI local build"]);
	console.log(`[build-android] 서명 키를 새로 만들었습니다: ${keystore}`);
}
fs.mkdirSync(path.dirname(out), { recursive: true });
run(tool("apksigner", "bat"), ["sign", "--ks", quote(keystore), "--ks-pass", `file:${quote(passFile)}`, "--ks-key-alias", "ompui", "--out", quote(out), quote(aligned)]);
const certs = run(tool("apksigner", "bat"), ["verify", "--print-certs", quote(out)]);
fs.rmSync(`${out}.idsig`, { force: true });

const size = fs.statSync(out).size;
const sha256 = createHash("sha256").update(fs.readFileSync(out)).digest("hex");
console.log(`[build-android] 완료: ${out}`);
console.log(`[build-android] 크기 ${(size / 1024).toFixed(0)} KB · SHA-256 ${sha256}`);
console.log(`[build-android] ${(certs.split("\n").find(l => /SHA-256/i.test(l)) ?? "").trim()}`);
