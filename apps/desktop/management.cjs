const {app,dialog,ipcMain,net}=require("electron");
const {probe,saveTarget}=require("./workspace-target.cjs");
const profile=()=>app.getPath("userData");
const localOrigin="verakis://workspace";
const verify=input=>probe(input,(url,opts)=>net.fetch(url,opts));
function trusted(event,window) {
  return !!window && event.sender===window.webContents && event.senderFrame===event.sender.mainFrame &&
    event.senderFrame.url.startsWith(localOrigin+"/");
}
async function authorize(api,token,fresh){
  const opts={redirect:"error",signal:AbortSignal.timeout(7000)};
  if(fresh){
    const r=await fetch(api.base+"/desktop/setup",{...opts,method:"POST",
      headers:{"Content-Type":"application/json",Origin:localOrigin},body:JSON.stringify({token:api.setupToken})});
    if(!r.ok || (await r.json()).required!==true) throw Error("Workspace is already configured.");
  }else{
    if(typeof token!=="string" || !token || token.length>8192) throw Error("Sign in as administrator.");
    const r=await fetch(api.base+"/api/v1/auth/me",{...opts,headers:{Authorization:"Bearer "+token}});
    if(!r.ok || (await r.json()).user?.role!=="admin") throw Error("Sign in as an active administrator.");
  }
}
function register({getWindow,getApi,instance,updates,relaunch,replaceApi}) {
  let busy=false;
  ipcMain.handle("workspace:manage",async(event,action,options={})=>{
    const window=getWindow(),api=getApi();
    if(!trusted(event,window)) throw Error("Invalid sender.");
    if(action==="version") return updates.status();
    if(action==="check") return updates.check();
    if(action==="identify"){
      try {return await verify(api.workspaceId ? api : options)}
      catch {throw Error("Cannot verify this workspace. Check the server certificate, network and organization ID.");}
    }
    if(busy) throw Error("A workspace operation is already in progress.");
    busy=true;
    try {
      if(action==="update"){
        if(updates.status().state!=="staged") throw Error("No verified update is ready.");
        updates.restart();return;
      }
      if(action==="join" || action==="local"){
        if(new URL(event.senderFrame.url).pathname!=="/login") throw Error("Sign out before changing workspace.");
        const next=action==="join" ? await verify(options) : null;
        const confirmation=await dialog.showMessageBox(window,{type:"question",buttons:["Cancel","Switch and restart"],
          defaultId:0,cancelId:0,title:"Switch workspace",
          message:next?"Connect to "+next.name+"?":"Return to the local workspace?",
          detail:next?next.base+"\n"+next.workspaceId+"\nVerify these details with your administrator. Local data stays on this computer.":
          "This computer’s local data will reopen. The shared workspace stays on the server."});
        if(confirmation.response!==1) return false;
        saveTarget(profile(),next);
        relaunch();return true;
      }
      if(!instance || api.workspaceId) throw Error("Shared workspace backups are managed on the server.");
      const fresh=action==="recover";
      const recheck=()=>authorize(api,options.token,fresh);
      await recheck();
      if(action==="backups") return instance.backupStatus();
      if(!["export","restore","recover","rollback"].includes(action)) throw Error("Unknown action.");
      const pass=options.passphrase;
      const automatic=action==="rollback";
      if(!automatic && (typeof pass!=="string" || pass.length<16 || Buffer.byteLength(pass)>1024))
        throw Error("Use a recovery passphrase of 16 or more characters, up to 1024 bytes.");
      const filters=[{name:"Encrypted Verakis backup",extensions:["vkb"]}];
      const exporting=action==="export";
      let file;
      if(exporting){
        const selection=await dialog.showSaveDialog(window,{filters,defaultPath:"Verakis-"+new Date().toISOString().slice(0,10)+".vkb"});
        if(selection.canceled)return false;
        file=selection.filePath;
      }else{
        if(automatic){
          if(typeof options.name!=="string" || !(await instance.backupStatus()).automatic.includes(options.name))
            throw Error("Select an available snapshot.");
          file=options.name;
        }else{
          const selection=await dialog.showOpenDialog(window,{filters,properties:["openFile"]});
          if(selection.canceled)return false;
          file=selection.filePaths[0];
        }
        const answer=await dialog.showMessageBox(window,{type:"warning",title:"Restore workspace",
          message:"Restore this snapshot and sign out?",detail:file+"\nChanges made after this snapshot will no longer be visible. External actions cannot be undone.",
          buttons:["Cancel","Restore"],defaultId:0,cancelId:0});
        if(answer.response!==1)return false;
      }
      await recheck();
      const next=exporting ? await instance.backup(file,pass,recheck) :
        await instance.restore(file,automatic?"":pass,recheck,{fresh});
      replaceApi(next);
      return true;
    } finally {busy=false;}
  });
}
module.exports={register,trusted};
