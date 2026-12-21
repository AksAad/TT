import { useState } from "react";
import { Link } from "react-router-dom";
import { api, request } from "../api/client";
import { verakionApi, type VerakionMemory } from "../api/verakion";
import type { Task, TaskPriority, TaskStatus } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { useQuery } from "../hooks/useQuery";
import { formatDate, relativeTime } from "../lib/format";
import { Summary } from "./Summary";
import { ErrorPanel } from "./ErrorPanel";

type View = "tasks" | "workflows" | "memory";
type Run = {id:string; accountId:string; kind:string; status:string; evidence:string; createdAt:string; done:number; total:number};
const path = "/api/v1/verakion/workflows";
const statuses: TaskStatus[] = ["open","in_progress","done","canceled"];
const priorities: TaskPriority[] = ["low","medium","high","critical"];

export async function portfolio() {
  const first = await api.getAccounts({pageSize:200, sort:"name"});
  const items = first.items;
  for (let page=2; (page-1)*200 < first.total; page++)
    items.push(...(await api.getAccounts({pageSize:200,sort:"name",page})).items);
  return items;
}

export function Operations({view}:{view:View}) {
  const readOnly = useAuth().user?.role === "readonly";
  const memory = view === "memory";
  const workflows = view === "workflows";
  const [account,setAccount] = useState("");
  const [filter,setFilter] = useState("");
  const [search,setSearch] = useState("");
  const [editing,edit] = useState<Task | null>(null);
  const [note,setNote] = useState<VerakionMemory | null>(null);
  const [form,showForm] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<unknown>();
  const [notice,notify] = useState("");
  const {data,loading,error:loadError,refetch} = useQuery(async()=>{
    const [accounts,tasks,runs,notes] = await Promise.all([
      memory ? [] : portfolio(), memory ? [] : api.getTasks().then(r=>r.items),
      !memory ? request<{items:Run[]}>(path).then(r=>r.items) : [],
      memory ? verakionApi.memory().then(r=>r.items) : [],
    ]);
    return {accounts,tasks,runs,notes};
  });
  const name = (id:string)=>data?.accounts.find(a=>a.id===id)?.name;
  const match = (text:string)=>text.toLowerCase().includes(search.trim().toLowerCase());
  const tasks = data?.tasks.filter(t=>(!account || account===t.accountId) && (!filter || t.status===filter) && match([t.title,t.description,t.suggestedOwner,name(t.accountId)].join(" "))) ?? [];
  const runs = !workflows ? [] : data?.runs.filter(r=>(!account || account===r.accountId) && match([r.kind,name(r.accountId),r.status].join(" "))) ?? [];
  const notes = data?.notes.filter(n=>match([n.kind,n.key,JSON.stringify(n.value)].join(" "))) ?? [];
  const count = memory ? notes.length : workflows ? runs.length : tasks.length;
  const close = ()=>{edit(null);setNote(null);showForm(false);};
  async function change(action:()=>Promise<unknown>,message:string) {
    if (busy) return;
    setBusy(true);setError(null);notify("");
    try {
      const response = await action();
      notify((response as {reused?:boolean})?.reused ? "Already running. Existing tasks kept." : message);
      close();refetch();
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  }
  const options = data?.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>);
  const locked = (t:Task)=>!!t.workflowId && data?.runs.some(r=>r.id===t.workflowId && r.status==="canceled");
  const stateControl = (t:Task)=><select aria-label={"Status for "+t.title} disabled={busy || readOnly || locked(t)}
    value={t.status} onChange={e=>void change(()=>api.updateTask(t.id,{status:e.target.value as TaskStatus}),"Task updated")}>
    {statuses.map(s=><option key={s} value={s}>{s.replace("_"," ")}</option>)}
  </select>;
  return <div className="verakion-tab-scroll operations">
    <div className="op-row">
      <h2>{memory ? "Personal memory" : workflows ? "Account workflows" : "Follow-up tasks"}</h2>
      {(!readOnly || memory) && <button className="btn primary sm" onClick={()=>{close();showForm(!form);notify("");setError(null);}}>
        {form ? "Close editor" : memory ? "Add memory" : workflows ? "New workflow" : "New task"}
      </button>}
    </div>
    <p className="muted">{memory ? "Private to your login. Recent entries inform model replies. Ask “What do you remember?” in chat. Keep credentials out." :
      workflows ? "Create follow-ups automatically from the current account evidence. Progress follows task status." :
      "All accounts, ordered by due date. Update status here or in the account."}</p>
    {loadError != null && <ErrorPanel error={loadError} onRetry={refetch}/>}
    {error != null && <ErrorPanel error={error}/>}
    <div role="status">{loading ? "Refreshing…" : notice}</div>
    {form && <form className="op-editor" key={editing?.id ?? note?.id ?? view} onSubmit={e=>{
      e.preventDefault();
      const fields = new FormData(e.currentTarget);
      const field = (key:string)=>String(fields.get(key) ?? "").trim();
      const accountId = field("account");
      if (memory) {
        const kind = field("kind") as VerakionMemory["kind"];
        void change(()=>verakionApi.upsertMemory(kind,field("key"),field("value")),"Memory saved");
      } else if (workflows) {
        void change(()=>request(path,{method:"POST",body:{kind:field("kind"),accountId,requestId:crypto.randomUUID()}}),"Workflow started");
      } else {
        const body = {title:field("title"),description:field("description"),dueDate:field("date"),
          priority:field("priority") as TaskPriority, suggestedOwner:field("owner")};
        void change(()=>editing ? api.updateTask(editing.id,body) : api.createTask({...body,accountId}),"Task saved");
      }
      setSearch("");setFilter("");setAccount("");
    }}>
      {memory ? <>
        <label>Type<select name="kind" defaultValue={note?.kind}>{(note ? [note.kind] : ["preference","fact","workflow"]).map(k=><option key={k}>{k}</option>)}</select></label>
        <label>Key<input name="key" required maxLength={200} defaultValue={note?.key} readOnly={!!note}/></label>
        <label className="wide">Value<textarea name="value" required maxLength={2000} defaultValue={String(note?.value ?? "")}/></label>
        <small>Saving the same type and key replaces its value.</small>
      </> : <>
        <label>Account<select name="account" defaultValue={editing?.accountId ?? account} required disabled={!!editing}><option value="">Choose account</option>{options}</select></label>
        {workflows ? <label>Workflow<select name="kind"><option value="recovery">Risk recovery</option><option value="renewal">Renewal preparation</option></select></label> :
        <>
          <label>Task title<input name="title" required maxLength={250} defaultValue={editing?.title}/></label>
          <label>Due date<input name="date" type="date" defaultValue={editing?.dueDate ?? formatDate(new Date())} required/></label>
          <label>Priority<select name="priority" defaultValue={editing?.priority ?? "medium"}>{priorities.map(p=><option key={p}>{p}</option>)}</select></label>
          <label>Suggested owner<input name="owner" defaultValue={editing?.suggestedOwner ?? ""}/></label>
          <label>Details<input name="description" defaultValue={editing?.description ?? ""}/></label>
        </>}
      </>}
      <button className="btn primary sm" disabled={busy}>{memory ? "Save memory" : workflows ? "Start workflow" : "Save task"}</button>
    </form>}
    <div className="op-row op-filter">
      <input aria-label="Search records" type="search" placeholder={"Search "+view} value={search} onChange={e=>setSearch(e.target.value)}/>
      {!memory && <select aria-label="Filter by account" value={account} onChange={e=>setAccount(e.target.value)}><option value="">All accounts</option>{options}</select>}
      {view === "tasks" && <select aria-label="Filter by status" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All statuses</option>{statuses.map(s=><option key={s}>{s}</option>)}</select>}
    </div>
    {data && !count && <p>No matching {view}.</p>}
    {view === "tasks" && tasks.map(t=><article key={t.id}>
      <div className="op-row"><strong>{t.title}</strong>{stateControl(t)}</div>
      <Link to={"/accounts/"+t.accountId}>{name(t.accountId)}</Link> · {t.priority} · <span className={t.status!=="done" && t.status!=="canceled" && (t.dueDate ?? "") < formatDate(new Date()) ? "late" : ""}>Due {t.dueDate}</span> {t.suggestedOwner && " · "+t.suggestedOwner}
      {t.description && <p><Summary text={t.description}/></p>}
      {!readOnly && !locked(t) && <div><button className="btn ghost sm" onClick={()=>{edit(t);showForm(true);document.querySelector(".operations")?.scrollTo(0,0);}}>Edit</button>
      {!t.workflowId && <button className="btn ghost sm" disabled={busy} onClick={()=>void change(()=>api.deleteTask(t.id),"Task deleted")}>Delete</button>}</div>}
    </article>)}
    {runs.map(r=><article key={r.id}>
      <div className="op-row"><strong><Link to={"/accounts/"+r.accountId}>{name(r.accountId)}</Link> · {r.kind}</strong><span>{r.status} · {r.done}/{r.total} done</span></div>
      <small>{relativeTime(r.createdAt)}</small><p><Summary text={r.evidence}/></p>
      {data?.tasks.filter(t=>t.workflowId===r.id).map(t=><div key={t.id} className="op-row"><span>{t.title} · {t.dueDate}</span>{r.status==="active" ? stateControl(t) : t.status}</div>)}
      {!readOnly && r.status==="active" && <button className="btn ghost sm" disabled={busy} onClick={()=>void change(()=>request(path+"/"+r.id+"/cancel",{method:"POST"}),"Workflow stopped")}>Cancel remaining tasks</button>}
    </article>)}
    {notes.map(n=><article key={n.id}>
      <strong>{n.key}</strong> · {n.kind} · {relativeTime(n.updatedAt)}
      <p>{typeof n.value==="string" ? n.value : JSON.stringify(n.value)}</p>
      {n.kind!=="approval" && <>{typeof n.value==="string" && <button className="btn ghost sm" onClick={()=>{setNote(n);showForm(true);document.querySelector(".operations")?.scrollTo(0,0);}}>Edit</button>}
      <button className="btn ghost sm" disabled={busy} onClick={()=>void change(()=>verakionApi.deleteMemory(n.kind,n.key),"Memory forgotten")}>Forget</button></>}
    </article>)}
  </div>;
}
