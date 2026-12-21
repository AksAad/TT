const {contextBridge,ipcRenderer} = require("electron");
if (process.platform === "win32") contextBridge.exposeInMainWorld("desktopVoice", {
  start: (mode,text) => ipcRenderer.invoke("voice:start",mode,text),
  stop: () => ipcRenderer.send("voice:stop"),
  subscribe(callback) {
    const listener = (_,kind,text) => callback(kind,text);
    ipcRenderer.on("voice:event",listener);
    return () => ipcRenderer.removeListener("voice:event",listener);
  },
});
