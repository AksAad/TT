import {useEffect, useState, type FormEvent} from "react";
import {API_BASE, clearSession, getToken} from "../api/client";
import "./desktop-management.css";

type Identity={base:string;workspaceId:string;name:string};
type Updates={version:string;configured:boolean;state:string;message:string;checkedAt:string|null};
type Backups={lastBackup:string|null;automatic:string[];busy:boolean;running:boolean;error:string|null};
interface Bridge {
  workspaceId: string|null;
  manage(action:"identify",options?:Partial<Identity>):Promise<Identity>;
  manage(action:"check"|"version"):Promise<Updates>;
  manage(action:"backups",options:{token:string|null}):Promise<Backups>;
  manage(action:"join"|"local"|"export"|"restore"|"recover"|"rollback"|"update",options?:object):Promise<boolean>;
}
declare global { interface Window {readonly desktopWorkspace?:Bridge} }

const desktop=window.desktopWorkspace;
const date=(s:string)=>new Date(s).toLocaleString();
function problem(e:unknown){
  return e instanceof Error ? e.message.replace(/^.*?Error: /,"") : "Operation failed. Please try again.";
}

export function SharedSignIn({children}:{children:React.ReactNode}) {
  const [identity,set]=useState<Identity>();
  const [error,warn]=useState("");
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    if(!desktop?.workspaceId)return;
    let active=true;
    desktop.manage("identify").then(i=>{if(active)set(i)},e=>{if(active)warn(problem(e))});
    return ()=>{active=false};
  },[attempt]);
  if(!desktop?.workspaceId)return <>{children}</>;
  return <>
    <div className="device-info">
      <strong>{identity?.name ?? "Shared workspace"}</strong>
      <p>{API_BASE}</p>
      {error ? <><p role="alert">{error}</p><button type="button" className="btn" onClick={()=>{warn("");retry(attempt+1)}}>Retry connection</button></> :
        !identity && <p role="status">Verifying organization…</p>}
    </div>
    {identity && children}
    <button type="button" className="btn ghost device-trigger" onClick={()=>desktop.manage("local").catch(e=>warn(problem(e)))}>Return to this computer’s workspace</button>
  </>;
}

export function WorkspaceOptions({fresh=false}:{fresh?:boolean}){
  const [mode,show]=useState(""),[error,warn]=useState(""),[busy,pending]=useState(false);
  const [base,setBase]=useState(""),[workspaceId,setId]=useState("");
  const [identity,set]=useState<Identity>();
  if(!desktop || desktop.workspaceId)return null;
  async function join(e:FormEvent){
    e.preventDefault();pending(true);warn("");
    try{
      if(identity)await desktop!.manage("join",identity);
      else set(await desktop!.manage("identify",{base:base.trim(),workspaceId:workspaceId.trim()}));
    }catch(err){warn(problem(err));set(undefined)}
    finally{pending(false)}
  }
  return <section className="device-options">
    <div className="device-actions">
      <button className="btn" type="button" disabled={busy} onClick={()=>show(mode==="join"?"":"join")}>
        {mode==="join"?"Cancel":"Join an organization"}</button>
      {fresh && <button className="btn ghost" type="button" disabled={busy} onClick={()=>show(mode==="recover"?"":"recover")}>
        {mode==="recover"?"Cancel recovery":"Restore a backup"}</button>}
    </div>
    {mode==="join" && <form onSubmit={join} className="device-form">
      <p className="muted">Use the server address and workspace ID your administrator gave you. This keeps local accounts separate.</p>
      <label>Server address<input className="input" required type="url" placeholder="https://workspace.example.com" value={base} onChange={e=>{setBase(e.target.value);set(undefined)}}/></label>
      <label>Workspace ID<input className="input" required placeholder="Organization UUID" value={workspaceId} onChange={e=>{setId(e.target.value);set(undefined)}}/></label>
      {identity && <p className="device-info"><strong>{identity.name}</strong><br/>{identity.base}</p>}
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>{busy?"Connecting…":identity?"Connect and restart":"Verify organization"}</button>
    </form>}
    {mode==="recover" && <BackupControls fresh/>}
  </section>;
}

function BackupControls({fresh=false}:{fresh?:boolean}){
  const [status,set]=useState<Backups>(),[error,warn]=useState(""),[busy,pending]=useState(false);
  const [pass,secret]=useState(""),[confirm,repeat]=useState(""),[selected,choose]=useState("");
  const [note,announce]=useState("");
  const [mode,change]=useState<"export"|"restore"|"recover"|"rollback">(fresh?"recover":"export");
  async function refresh(){
    try{set(await desktop!.manage("backups",{token:getToken()}))}
    catch(e){warn(problem(e))}
  }
  useEffect(()=>{if(!fresh)void refresh()},[fresh]);
  async function perform(){
    if(mode==="export" && pass!==confirm){warn("Recovery passphrases must match.");return}
    pending(true);warn("");announce("");
    try{
      const done=await desktop!.manage(mode,{token:getToken(),passphrase:pass,name:selected});
      if(done && mode!=="export"){
        clearSession();window.location.replace("/login");return;
      }
      if(done)announce("Encrypted backup saved.");
    }catch(e){warn(problem(e))}
    finally{secret("");repeat("");pending(false);if(!fresh)void refresh()}
  }
  const exporting=mode==="export", auto=mode==="rollback";
  return <div className="device-form">
    {!fresh && <>
      <h2 className="section-label">Workspace backups</h2>
      <p>Automatic snapshots stay on this computer. Keep a separate encrypted copy for recovery on another computer.</p>
      {status && <p className="muted">{status.lastBackup?"Last automatic backup · "+date(status.lastBackup):"No automatic backups yet."}</p>}
      {status?.error && <p role="alert">{status.error}</p>}
      <label>Operation<select disabled={busy} className="input" value={mode} onChange={e=>{
        change(e.target.value as typeof mode);warn("");announce("");secret("");repeat("");
      }}><option value="export">Export encrypted backup</option><option value="restore">Restore from file</option>
        <option value="rollback" disabled={!status?.automatic.length}>Restore automatic snapshot</option></select></label>
    </>}
    {auto?<label>Snapshot<select className="input" disabled={busy} value={selected} onChange={e=>choose(e.target.value)}>
      <option value="">Choose a snapshot</option>{status?.automatic.map(n=><option key={n}>{n}</option>)}</select></label>:
      <>
        <label>Recovery passphrase<input className="input" type="password" autoComplete="new-password" disabled={busy} value={pass} onChange={e=>secret(e.target.value)}/></label>
        {exporting && <label>Confirm passphrase<input className="input" type="password" autoComplete="new-password" disabled={busy} value={confirm} onChange={e=>repeat(e.target.value)}/></label>}
        <p className="muted">{exporting?"Use at least 16 characters and store your passphrase separately. It cannot be recovered.":"Only restore trusted Verakis backups. You’ll sign in using the accounts saved in the backup."}</p>
      </>}
    <button type="button" className="btn primary" disabled={busy || status?.busy || (auto?!selected:pass.length<16)}
      onClick={perform}>{busy?"Working…":exporting?"Save backup":auto?"Restore snapshot":"Choose backup file"}</button>
    {busy && <p role="status">Local services may pause. Keep Verakis open until this finishes.</p>}
    {error && <p role="alert">{error}</p>}{note && <p role="status">{note}</p>}
  </div>;
}

export function DeviceSettings({admin}:{admin:boolean}){
  const [update,set]=useState<Updates>(),[error,warn]=useState("");
  const [checking,busy]=useState(false);
  useEffect(()=>{
    const read=()=>desktop!.manage("version").then(set,e=>warn(problem(e)));
    void read();const timer=setInterval(read,5000);return ()=>clearInterval(timer);
  },[]);
  return <div className="device-settings">
    <section className="panel">
      <h2 className="section-label">{desktop?.workspaceId?"Shared workspace":"This computer"}</h2>
      {desktop?.workspaceId?<><p>{API_BASE}</p><p>Workspace ID · <code>{desktop.workspaceId}</code></p>
        <p className="muted">Backups are managed on the organization server. Sign out to return to a local workspace.</p></>:
        <p className="muted">Data stays on this computer. Sign out to join an organization on a shared server.</p>}
    </section>
    {admin && !desktop?.workspaceId && <section className="panel"><BackupControls/></section>}
    <section className="panel">
      <h2 className="section-label">Application updates</h2>
      {update && <><p>Verakis {update.version}{update.checkedAt?" · Last checked "+date(update.checkedAt):""}</p>
        <p className="muted">{update.message}</p>
        {update.configured && <button type="button" className="btn" disabled={checking} onClick={async()=>{
          busy(true);warn("");
          try{if(update.state==="staged")await desktop!.manage("update");else set(await desktop!.manage("check"))}
          catch(e){warn(problem(e))}finally{busy(false)}
        }}>{update.state==="staged"?"Restart to update":checking?"Checking…":"Check for updates"}</button>}</>}
      {error && <p role="alert">{error}</p>}
    </section>
  </div>;
}
