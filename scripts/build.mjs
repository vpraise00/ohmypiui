// Builds the bridge server (esbuild) and the UI (vite).
import { build as esbuild } from "esbuild";
import fs from "node:fs";
import { build as vite } from "vite";

const only = process.argv[2];

if (only !== "ui") {
	await esbuild({
		entryPoints: ["server/index.ts"],
		outfile: "dist-server/index.mjs",
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node20",
		sourcemap: true,
		define: { __APP_VERSION__: JSON.stringify(JSON.parse(fs.readFileSync("package.json", "utf8")).version) },
		banner: {
			js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
		},
		logLevel: "warning",
	});
}
if (only !== "server") {
	await vite({ logLevel: "warn" });
}
