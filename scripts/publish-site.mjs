// Publishes docs/ to the gh-pages branch, which GitHub Pages serves.
// GitHub's branch build checks out submodules and fails on vendor/oh-my-pi, so the
// site lives on a branch that holds only the contents of docs/.
//   GITHUB_TOKEN=... node scripts/publish-site.mjs
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (args, opts = {}) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...opts })?.trim() ?? "";

if (git(["status", "--porcelain", "docs"])) {
	console.error("[publish-site] docs/ has uncommitted changes. Commit them first.");
	process.exit(1);
}
const commit = git(["subtree", "split", "--prefix", "docs", "HEAD"]);
const auth = process.env.GITHUB_TOKEN
	? ["-c", "credential.helper=", "-c", "credential.helper=!f() { echo username=x-access-token; echo \"password=$GITHUB_TOKEN\"; }; f"]
	: [];
git([...auth, "push", "--force", "origin", `${commit}:refs/heads/gh-pages`], { stdio: "inherit" });
console.log(`[publish-site] gh-pages -> ${commit.slice(0, 12)}`);
