// The UI talks to the bridge over WebSocket, so the renderer gets exactly one privileged
// helper: the real path of a file the user dropped or picked, so the agent can read it in place.
const { contextBridge, webUtils } = require("electron");

contextBridge.exposeInMainWorld("ompDesktop", {
	pathFor: file => webUtils.getPathForFile(file),
});
