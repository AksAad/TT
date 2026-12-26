const {contextBridge,ipcRenderer} = require("electron");
if(location.protocol==="verakis:" && location.host==="workspace"){
  const runtime=ipcRenderer.sendSync("workspace:runtime");
  if(runtime){
    contextBridge.exposeInMainWorld("verakisApiBase",runtime.base);
    if(runtime.managed){
      contextBridge.exposeInMainWorld("desktopWorkspace",{
        workspaceId: runtime.workspaceId || null,
        manage:(action,options)=>ipcRenderer.invoke("workspace:manage",action,options)
      });
    }
    if(runtime.setupToken) contextBridge.exposeInMainWorld("verakisSetupToken",runtime.setupToken);
  }
}
if (process.platform === "win32") contextBridge.exposeInMainWorld("desktopVoice", {
  start: (mode,text) => ipcRenderer.invoke("voice:start",mode,text),
  stop: () => ipcRenderer.send("voice:stop"),
  subscribe(callback) {
    const listener = (_,kind,text) => callback(kind,text);
    ipcRenderer.on("voice:event",listener);
    return () => ipcRenderer.removeListener("voice:event",listener);
  },
});
