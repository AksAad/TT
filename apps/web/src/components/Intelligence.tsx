import { useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useQuery,useMutation } from "../hooks/useQuery";
import { formatCurrency,formatDateTime,formatDate,formatNumber } from "../lib/format";
import { ErrorPanel } from "./ErrorPanel";
import "./intelligence.css";

const base="/api/v1/intelligence";
type Model={version:number;weights:Record<string,number>};
type Account={id:string;name:string;owner:string|null;lastSignal:string|null;risk:number|null;health:number|null;mrr:number;coverage:number;renewal:string|null};
type Overview={accounts:Account[];model:Model;activity:Record<"overdue"|"active"|"recoveries"|"agentRuns"|"failures",number>};
type Stakeholder={name:string;email:string;role:string;suppressed:boolean};
type Detail={
  contacts:Stakeholder[];owners:{id:string;name:string}[];ownerId:string|null;
  revenue:{arr:number;exposedArr:number|null};
  outcome:{summary:string;workflows:{id:string;kind:string;status:string;baseline:number|null;latest:number|null;startedAt:string}[]};
  history:{at:string;score:number|null}[];
  health:{score:number|null;coverage:number;version:number;lastSignal:string|null;
    factors:{key:string;signal:string;weight:number;value:number|null;points:number|null;worst:number;best:number}[]};
  timeline:{event:string;at:string;status:string}[];
};

function EditWeights({model,refresh}:{model:Model;refresh:()=>void}) {
  const [weights,set]=useState(model.weights);
  const total=Object.values(weights).reduce((a,b)=>a+b,0);
  const save=useMutation(()=>request<{version:number}>(base+"/model",{method:"PUT",body:{version:model.version,weights}}));
  return <details>
    <summary>Health weights · version {model.version}</summary>
    <form className="op-editor" onSubmit={async e=>{e.preventDefault();if(await save.run()) refresh();}}>
      {Object.entries(weights).map(([key,v])=><label key={key}>{key} %
        <input type="number" min="0" max="100" value={v} required onChange={e=>set({...weights,[key]:Number(e.target.value)})}/>
      </label>)}
      <button className="btn primary" disabled={total!==100 || save.pending}>Save weights · {total}/100</button>
    </form>
    {save.error!=null && <ErrorPanel error={save.error}/>}
    <small>Changes apply to all accounts. History is recomputed using the latest weights.</small>
  </details>;
}

export const getPortfolioOverview=()=>request<Overview>(base+"/overview");
export function DashboardIntelligence() {
  const admin=useAuth().user?.role==="admin";
  const {data,error,refetch}=useQuery(getPortfolioOverview);
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if(!data) return <p>Calculating health…</p>;
  const {accounts,activity,model}=data;
  const arr=accounts.filter(a=>a.risk!=null && a.risk>=40).reduce((s,a)=>s+a.mrr*12,0);
  const bands=[
    {name:"Strong · 75–100",rows:accounts.filter(a=>a.health!=null && a.health>=75)},
    {name:"Watch · 50–74",rows:accounts.filter(a=>a.health!=null && a.health>=50 && a.health<75)},
    {name:"Low · 0–49",rows:accounts.filter(a=>a.health!=null && a.health<50)},
    {name:"Unmeasured",rows:accounts.filter(a=>a.health==null)},
  ];
  return <section className="panel intelligence">
    <header><h2 className="section-label">Portfolio health</h2><span>{formatCurrency(arr)} ARR exposed</span>
      <button className="btn sm" onClick={refetch}>Refresh</button></header>
    <div className="intel-bands">
      {bands.map(b=><details key={b.name}>
        <summary>{b.name} <b>{b.rows.length}</b><progress aria-label={b.name} max={accounts.length || 1} value={b.rows.length}/></summary>
        {b.rows.map(a=><Link key={a.id} to={"/accounts/"+a.id}>{a.name} · {a.health ?? "—"}</Link>)}
        {!b.rows.length && <small>No accounts</small>}
      </details>)}
    </div>
    <p>Health combines available signals from the last 90 days. Exposure counts the full MRR of accounts at risk, annualized at current prices.</p>
    <nav aria-label="Operations overview">
      <Link to="/?view=tasks">{activity.overdue} overdue tasks</Link>
      <Link to="/?view=workflows">{activity.active} active workflows</Link>
      <Link to="/reports">{activity.recoveries} completed recovery workflows</Link>
      <Link to="/agents">{activity.agentRuns} agent runs in 24h · {activity.failures} failed</Link>
    </nav>
    {admin && <EditWeights key={model.version} model={model} refresh={refetch}/>}
  </section>;
}

export function AccountIntelligence({accountId}:{accountId:string}) {
  const path=base+"/accounts/"+accountId;
  const {user}=useAuth();
  const write=!!user && user.role!=="readonly";
  const {data,error,refetch}=useQuery(()=>request<Detail>(path),[path]);
  const save=useMutation((body:Stakeholder)=>request<{ok:true}>(path+"/stakeholders",{method:"POST",body}));
  const assign=useMutation((ownerId:string|null)=>request<{ok:true}>(path+"/owner",{method:"PUT",body:{ownerId}}));
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if(!data) return <p>Reading account signals…</p>;
  const {revenue,health,outcome}=data;
  const owner=data.owners.find(o=>o.id===data.ownerId)?.name ?? "Unassigned";
  return <section className="panel intelligence">
    <header><h2 className="section-label">Health · {health.score ?? "—"}/100</h2>
      <span>{health.coverage}% coverage · Model {health.version}</span>
      <span>{formatCurrency(revenue.arr)} ARR · {revenue.exposedArr==null ? "Unmeasured exposure" : formatCurrency(revenue.exposedArr)+" exposed"}</span>
      <button className="btn sm" onClick={refetch}>Refresh</button>
    </header>
    <p>Managed by <b>{owner}</b> · Latest signal {formatDateTime(health.lastSignal)}</p>
    <details>
      <summary>Health drivers and four-week history</summary>
      <p>Each signal scales from 0 to 100. Missing signals and observations older than 90 days are excluded. The remaining weights are normalized.</p>
      {health.factors.map(f=><div className="intel-factor" key={f.key}>
        <span>{f.key} · {f.weight}%</span><span>{f.signal.replaceAll("_"," ")} · {formatNumber(f.value)}</span>
        <small>Scale {f.worst} → {f.best}</small>
        {f.points==null ? <small>Missing or stale</small> : <span><progress value={f.points} max={100} aria-label={f.key}/> {f.points}</span>}
      </div>)}
      <p>{data.history.map(h=>formatDate(h.at)+" · "+(h.score ?? "—")).join("    /    ")}</p>
    </details>
    <details>
      <summary>Stakeholders and owner · {data.contacts.length} contacts</summary>
      {write && <label className="op-row">Customer success owner
        <select value={data.ownerId ?? ""} disabled={assign.pending} onChange={async e=>{if(await assign.run(e.target.value || null)) refetch();}}>
          <option value="">Unassigned</option>
          {data.owners.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </label>}
      {assign.error!=null && <ErrorPanel error={assign.error}/>}
      {data.contacts.map(s=><div className="op-row" key={s.email}>
        <b>{s.name}</b><span>{s.role.replace("_"," ")} · {s.email}</span>
        {s.suppressed ? <span>Do not contact</span> : write && <button className="btn ghost sm" disabled={save.pending}
          onClick={async()=>{if(await save.run({...s,suppressed:true})) refetch();}}>Suppress outreach</button>}
      </div>)}
      {!data.contacts.length && <p>No stakeholder email addresses on file.</p>}
      {write && <>
        <form className="op-editor" onSubmit={async e=>{
          e.preventDefault();const form=e.currentTarget;const fields=new FormData(form);
          if(await save.run({name:String(fields.get("name")),role:String(fields.get("role")),email:String(fields.get("email")),suppressed:false})){
            form.reset();refetch();
          }
        }}>
          <label>Name<input name="name" required maxLength={120}/></label>
          <label>Email<input name="email" type="email" required maxLength={254}/></label>
          <label>Role<select name="role"><option value="contact">Contact</option><option value="champion">Champion</option>
            <option value="decision_maker">Decision maker</option></select></label>
          <button className="btn primary" disabled={save.pending}>Save contact</button>
        </form>
        <small>Saving an existing address updates its name and role. Suppression remains in place.</small>
      </>}
      {save.error!=null && <ErrorPanel error={save.error}/>}
    </details>
    <details>
      <summary>Outcomes and account timeline</summary>
      <p>{outcome.summary}</p>
      {outcome.workflows.map(w=><div key={w.id} className="op-row"><span>{formatDate(w.startedAt)} · {w.kind} · {w.status}</span>
        <span>Risk {w.baseline ?? "—"} → {w.latest ?? "Awaiting score"}</span></div>)}
      <h3>Recent activity</h3>
      {data.timeline.map((e,i)=><div key={i} className="op-row"><time>{formatDateTime(e.at)}</time><b>{e.event.replaceAll("."," ")}</b><span>{e.status}</span></div>)}
      {!data.timeline.length && <p>No recorded activity.</p>}
    </details>
  </section>;
}
