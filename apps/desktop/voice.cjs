const {dialog,ipcMain} = require("electron");
const {spawn} = require("node:child_process");
const path = require("node:path");
const {createInterface} = require("node:readline");

module.exports = function registerVoice(getWindow) {
  let current, allowed = false, serial = 0;
  const trusted = e => getWindow() && e.sender === getWindow().webContents &&
    e.senderFrame === e.sender.mainFrame && e.senderFrame.url.startsWith("verakis://workspace/");
  function stop() {
    ++serial;
    current?.kill();
    current = null;
  }
  ipcMain.on("voice:stop", e=>{ if(trusted(e)) stop(); });
  ipcMain.handle("voice:start", async (event,mode,text) => {
    if (!trusted(event) || !getWindow().isFocused() || !["listen","speak"].includes(mode) ||
        typeof text !== "string" || text.length > 24000) throw Error("Voice request unavailable");
    stop();
    const id = serial;
    if (mode === "listen" && !allowed) {
      const {response} = await dialog.showMessageBox(getWindow(),{
        title:"Verakis microphone",type:"question",buttons:["Allow this session","Cancel"],cancelId:1,
        message:"Allow local dictation in Verakion?",
        detail:"Windows Speech listens for up to one minute. Audio stays on this computer. Review your text before sending.",
      });
      if (id !== serial || !trusted(event)) return;
      if (response !== 0) throw Error("Microphone access denied. You can still type.");
      allowed = true;
    }
    const child = spawn(path.join(__dirname,"build/Voice.exe"),[mode],{windowsHide:true,stdio:["pipe","pipe","ignore"]});
    current = child;
    const send = (kind,data="") => {
      if (current === child && !event.sender.isDestroyed()) event.sender.send("voice:event",kind,data);
    };
    const failure = () => {send("error","Windows voice unavailable. Check the installed language and rebuild desktop.");stop();};
    child.on("error",failure);
    child.stdin.on("error",()=>{ if (current === child) failure(); });
    const lines = createInterface({input:child.stdout});
    lines.on("line",line=>{
      const [kind,data] = line.split(" ");
      send(kind,Buffer.from(data || "","base64").toString());
    });
    child.on("close",code=>{
      if (current !== child) return;
      if (code) send("error","Check Windows speech and audio permissions.");
      else send("end");
      current = null;
    });
    child.stdin.end(mode === "speak" ? text.replace(/[\r\n]+/g," ")+"\n" : "");
  });
  return win=>{
    win.on("closed",stop);
    win.webContents.on("did-start-navigation",(_e,_url,inPlace)=>{if(!inPlace) stop();});
    win.webContents.on("render-process-gone",stop);
    win.on("blur",()=>{if(current){win.webContents.send("voice:event","end","");stop();}});
  };
};
