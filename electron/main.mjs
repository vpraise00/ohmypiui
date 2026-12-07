// Electron shell: starts the bridge server in-process and shows its UI.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
let win = null;
let server = null;
// Windows: the system title bar is replaced by the page's own top strip; only the three
// window buttons stay native, drawn over its right end.
const ownTitleBar = process.platform === "win32";
const TITLEBAR_H = 38;

async function pickFolder() {
	const r = await dialog.showOpenDialog(win, { title: "프로젝트 폴더 선택", properties: ["openDirectory", "createDirectory"] });
	return r.canceled ? null : r.filePaths[0];
}

async function createWindow() {
	const { startServer } = await import("../dist-server/index.mjs");
	server = await startServer({
		electron: true,
		demo: process.argv.includes("--demo") || process.env.OMPUI_DEMO === "1",
		pickFolder,
		// Notifications from the UI: flash the taskbar entry until the window gets focus.
		attention: () => {
			if (win && !win.isFocused()) win.flashFrame(true);
		},
		// The installed Windows app replaces itself: the installer runs without its wizard,
		// waits for this process to exit and starts the new version.
		...(app.isPackaged && process.platform === "win32"
			? {
					installUpdate: file => {
						spawn(file, ["--updated", "/S", "--force-run"], { detached: true, stdio: "ignore" }).unref();
						Promise.resolve(server?.close()).catch(() => undefined).finally(() => app.quit());
					},
				}
			: {}),
	});
	win = new BrowserWindow({
		width: 1360,
		height: 880,
		minWidth: 420,
		minHeight: 480,
		backgroundColor: "#f6f5f2",
		...(ownTitleBar ? { titleBarStyle: "hidden", titleBarOverlay: { color: "#f6f5f2", symbolColor: "#1f1e1c", height: TITLEBAR_H } } : {}),
		autoHideMenuBar: true,
		title: "OhmyPiUI",
		icon: path.join(here, "assets", process.platform === "win32" ? "icon.ico" : "icon.png"),
		webPreferences: {
			preload: path.join(here, "preload.cjs"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
		},
	});
	const origin = new URL(server.url).origin;
	// Links (login pages, collab links, artifact pop-outs) open in the system browser.
	win.webContents.setWindowOpenHandler(({ url }) => {
		if (/^https?:/i.test(url) && !url.startsWith(origin)) void shell.openExternal(url);
		else if (url.startsWith("blob:")) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true } } };
		return { action: "deny" };
	});
	win.webContents.on("will-navigate", (e, url) => {
		if (!url.startsWith(origin)) {
			e.preventDefault();
			if (/^https?:/i.test(url)) void shell.openExternal(url);
		}
	});
	// The page reports its theme colours so the native window buttons match it.
	ipcMain.removeAllListeners("titlebar");
	ipcMain.on("titlebar", (e, v) => {
		const hex = /^#[0-9a-f]{6}$/i;
		if (!ownTitleBar || !win || e.sender !== win.webContents || !v || !hex.test(v.color) || !hex.test(v.symbol)) return;
		win.setTitleBarOverlay({ color: v.color, symbolColor: v.symbol, height: TITLEBAR_H });
		win.setBackgroundColor(v.color);
	});
	await win.loadURL(server.url);
	win.on("focus", () => win?.flashFrame(false));
	win.on("closed", () => {
		win = null;
	});
}

// Windows groups taskbar entries by this id; without it the entry keeps Electron's own icon.
app.setAppUserModelId("dev.ohmypiui.desktop");

if (!app.requestSingleInstanceLock()) app.quit();
else {
	app.on("second-instance", () => {
		if (win) {
			if (win.isMinimized()) win.restore();
			win.focus();
		}
	});
	app.whenReady().then(createWindow);
	// omp processes get a moment to exit by themselves before the app goes away.
	app.on("window-all-closed", () => {
		Promise.resolve(server?.close()).catch(() => undefined).finally(() => app.quit());
	});
}
