// Publishes the current version as a GitHub Release with the installer and the phone app.
//   GITHUB_TOKEN=… node scripts/release.mjs [--notes "text"]
// Assets: release/OhmyPiUI-Setup-<version>.exe (also as OhmyPiUI-Setup.exe, a name that stays the
// same so "latest/download" links keep working) and dist-android/ompui.apk.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const token = process.env.GITHUB_TOKEN;
if (!token) throw new Error("GITHUB_TOKEN이 필요합니다.");
const repo = process.env.GITHUB_REPOSITORY || "vpraise00/ohmypiui";
const tag = `v${pkg.version}`;
const arg = name => {
	const i = process.argv.indexOf(name);
	return i >= 0 ? process.argv[i + 1] : undefined;
};

const api = async (url, init = {}) => {
	const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(init.headers ?? {}) } });
	const text = await res.text();
	let data;
	try {
		data = text ? JSON.parse(text) : {};
	} catch {
		data = { message: text.slice(0, 200) };
	}
	return { ok: res.ok, status: res.status, data };
};

const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const setup = path.join(root, "release", `OhmyPiUI-Setup-${pkg.version}.exe`);
const apk = path.join(root, "dist-android", "ompui.apk");
const assets = [
	[setup, `OhmyPiUI-Setup-${pkg.version}.exe`],
	[setup, "OhmyPiUI-Setup.exe"],
	[apk, "ompui.apk"],
].filter(([file]) => fs.existsSync(file));
if (!assets.length) throw new Error("올릴 파일이 없습니다. 먼저 빌드하세요.");

let rel = await api(`https://api.github.com/repos/${repo}/releases/tags/${tag}`);
if (!rel.ok) {
	const notes = arg("--notes") ?? execFileSync("git", ["log", "-1", "--pretty=%s%n%n%b"], { cwd: root, encoding: "utf8" }).replace(/^Co-Authored-By:.*$/gim, "").trim();
	rel = await api(`https://api.github.com/repos/${repo}/releases`, { method: "POST", body: JSON.stringify({ tag_name: tag, target_commitish: sha, name: `OhmyPiUI ${pkg.version}`, body: notes }) });
	if (!rel.ok) throw new Error(`릴리스를 만들지 못했습니다 (${rel.status}): ${rel.data.message}`);
	console.log(`[release] ${tag} 릴리스 생성`);
} else console.log(`[release] ${tag} 릴리스가 이미 있어 파일만 올립니다`);

const upload = rel.data.upload_url.replace(/\{.*$/, "");
for (const [file, name] of assets) {
	const old = (rel.data.assets ?? []).find(a => a.name === name);
	if (old) await api(`https://api.github.com/repos/${repo}/releases/assets/${old.id}`, { method: "DELETE" });
	const size = fs.statSync(file).size;
	const res = await fetch(`${upload}?name=${encodeURIComponent(name)}`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/octet-stream", "content-length": String(size) },
		body: fs.createReadStream(file),
		duplex: "half",
	});
	if (!res.ok) throw new Error(`${name} 업로드 실패 (${res.status}): ${(await res.text()).slice(0, 200)}`);
	console.log(`[release] ${name} (${(size / 1048576).toFixed(1)} MB)`);
}
console.log(`[release] ${rel.data.html_url}`);
