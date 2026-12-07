// The UI talks to the bridge over WebSocket, so the renderer gets only two privileged helpers:
// the real path of a file the user dropped or picked (so the agent can read it in place), and
// the colours of the native window buttons that sit on the page's own title bar.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("ompDesktop", {
	pathFor: file => webUtils.getPathForFile(file),
	titlebar: process.platform === "win32",
	setTitleBar: (color, symbol) => ipcRenderer.send("titlebar", { color, symbol }),
});
