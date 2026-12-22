import {useState} from "react";
import {request} from "../api/client";
import {useAuth} from "../auth/AuthContext";
import {useQuery} from "../hooks/useQuery";
import {ErrorPanel} from "./ErrorPanel";

const path="/api/v1/workspace";
const roles=["readonly","cs_manager","cs_leadership","revops","admin"];
type Member={id:string;name:string;email:string;role:string;enabled:boolean};
export function Membership() {
  const {user}=useAuth();
  const {data,error,refetch}=useQuery(()=>request<{id:string;name:string;members:Member[]}>(path));
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState<unknown>();
  const [note,notify]=useState("");
  async function save(url:string,body:unknown,method="PATCH",form?:HTMLFormElement) {
    setBusy(true);setProblem(null);notify("");
    try {await request(path+url,{method,body});form?.reset();notify("Workspace updated");refetch();}
    catch(e){setProblem(e);}
    finally{setBusy(false);}
  }
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if(!data) return null;
  const options=roles.map(role=><option key={role} value={role}>{role.replaceAll("_"," ")}</option>);
  return <details className="panel portfolio">
    <summary><strong>{data.name}</strong> · Workspace and access</summary>
    <p>Organization ID <code>{data.id}</code></p>
    {problem!=null && <ErrorPanel error={problem}/>}<div role="status">{note}</div>
    {user?.role==="admin" && <>
      <form className="op-row" onSubmit={e=>{e.preventDefault();void save("",{name:new FormData(e.currentTarget).get("name")});}}>
        <input name="name" aria-label="Organization name" required maxLength={90} defaultValue={data.name}/>
        <button className="btn sm" disabled={busy}>Rename workspace</button>
      </form>
      <h3>Members</h3>
      {data.members.map(m=><form key={m.id+m.role+m.enabled} className="op-row" onSubmit={e=>{
        e.preventDefault();const fd=new FormData(e.currentTarget);
        void save("/members/"+m.id,{role:fd.get("role"),enabled:fd.has("enabled")});
      }}>
        <span>{m.name} · {m.email}</span>
        {m.id===user.id ? <strong>Administrator · You</strong> : <>
          <select aria-label={"Role for "+m.name} name="role" defaultValue={m.role}>{options}</select>
          <label><input type="checkbox" name="enabled" defaultChecked={m.enabled}/> Enabled</label>
          <button disabled={busy} className="btn sm">Save access</button>
        </>}
      </form>)}
      <h3>Add a member</h3>
      <form className="op-editor" onSubmit={e=>{e.preventDefault();const f=e.currentTarget;
        const v=new FormData(f);void save("/members",{name:v.get("name"),email:v.get("email"),password:v.get("password"),role:v.get("role")},"POST",f);}}>
        <label>Full name<input name="name" required maxLength={90}/></label>
        <label>Email<input name="email" type="email" required/></label>
        <label>Password · 14+ characters<input name="password" type="password" autoComplete="new-password" required minLength={14} maxLength={72}/></label>
        <label>Role<select name="role">{options}</select></label>
        <button className="btn primary sm" disabled={busy}>Add member</button>
      </form>
    </>}
  </details>;
}
