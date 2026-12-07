// OhmyPiUI's own preferences (not omp's): ~/.ompui/config.json
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppConfig } from "../shared/types";

export const APP_DIR = path.join(os.homedir(), ".ompui");
const FILE = path.join(APP_DIR, "config.json");

export function loadConfig(): AppConfig {
	try {
		const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
		return { recentProjects: [], ...raw };
	} catch {
		return { recentProjects: [] };
	}
}

export function saveConfig(config: AppConfig): void {
	fs.mkdirSync(APP_DIR, { recursive: true });
	fs.writeFileSync(FILE, JSON.stringify(config, null, "\t"));
}

export function rememberProject(config: AppConfig, cwd: string): void {
	config.recentProjects = [cwd, ...config.recentProjects.filter(p => p !== cwd)].slice(0, 12);
	saveConfig(config);
}
