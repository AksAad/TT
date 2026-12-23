import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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

function EditWeights({model,refresh}:{model:Model;refresh:(version?:number)=>void}) {
  const [weights,set]=useState(model.weights);
  const total=Object.values(weights).reduce((a,b)=>a+b,0);
  const save=useMutation(()=>request<{version:number}>(base+"/model",{method:"PUT",body:{version:model.version,weights}}));
  return <>
    <form className="op-editor" onSubmit={async e=>{e.preventDefault();const result=await save.run();if(result) refresh(result.version);}}>
      {Object.entries(weights).map(([key,v])=><label key={key}>{key} %
        <input type="number" min="0" max="100" value={v} required onChange={e=>set({...weights,[key]:Number(e.target.value)})}/>
      </label>)}
      <button className="btn primary" disabled={total!==100 || save.pending}>Save weights · {total}/100</button>
    </form>
    {save.error!=null && <ErrorPanel error={save.error} onRetry={()=>refresh()}/>}
    <small>Changes apply to all accounts. History is recomputed using the latest weights.</small>
  </>;
}

export const getPortfolioOverview=()=>request<Overview>(base+"/overview");

export function HealthWeightsSettings() {
  return useAuth().user?.role==="admin" ? <HealthModelSettings/> : null;
}

function HealthModelSettings() {
  const {data,error,refetch}=useQuery(getPortfolioOverview);
  const [saved,setSaved]=useState<number>();
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if(!data) return <p>Loading health weights…</p>;
  return <section className="panel intelligence">
    <h2 className="section-label">Health weights · version {data.model.version}</h2>
    <EditWeights key={data.model.version} model={data.model} refresh={version=>{setSaved(version);refetch();}}/>
    {saved===data.model.version && <p role="status">Version {saved} saved.</p>}
  </section>;
}

export function DashboardIntelligence() {
  const [selected,setSelected]=useState<string|null>(null);
  const {data,error,refetch}=useQuery(getPortfolioOverview);
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if(!data) return <p>Calculating health…</p>;
  const {accounts,activity}=data;
  const arr=accounts.filter(a=>a.risk!=null && a.risk>=40).reduce((s,a)=>s+a.mrr*12,0);
  const bands=[
    {name:"Strong · 75–100",rows:accounts.filter(a=>a.health!=null && a.health>=75)},
    {name:"Watch · 50–74",rows:accounts.filter(a=>a.health!=null && a.health>=50 && a.health<75)},
    {name:"Low · 0–49",rows:accounts.filter(a=>a.health!=null && a.health<50)},
    {name:"Unmeasured",rows:accounts.filter(a=>a.health==null)},
  ];
  const band=bands.find(b=>b.name===selected);
  return <section className="panel intelligence">
    <header><h2 className="section-label">Portfolio health</h2><span>{formatCurrency(arr)} ARR exposed</span>
      <button className="btn sm" onClick={refetch}>Refresh</button></header>
    <div className="intel-bands">
      {bands.map(b=><button key={b.name} type="button" aria-expanded={selected===b.name}
        aria-controls="portfolio-members" onClick={()=>setSelected(selected===b.name ? null : b.name)}>
        <span>{b.name}</span><b>{b.rows.length}</b>
      </button>)}
    </div>
    <div id="portfolio-members" className="intel-members" hidden={!band}>
      {band?.rows.map(a=><Link key={a.id} to={"/accounts/"+a.id}>{a.name} · {a.health ?? "—"}</Link>)}
      {band && !band.rows.length && <small>No accounts</small>}
    </div>
    <p>Health combines available signals from the last 90 days. Exposure counts the full MRR of accounts at risk, annualized at current prices.</p>
    <nav aria-label="Operations overview">
      <Link to="/?view=tasks">{activity.overdue} overdue tasks</Link>
      <Link to="/?view=workflows">{activity.active} active workflows</Link>
      <Link to="/reports">{activity.recoveries} completed recovery workflows</Link>
      <Link to="/agents">{activity.agentRuns} agent runs in 24h · {activity.failures} failed</Link>
    </nav>
  </section>;
}

function ActivityList({events}:{events:Detail["timeline"]}) {
  if(!events.length) return <p>No recorded activity.</p>;
  return <ol className="intel-events">
    {events.map((entry,i)=><li key={i}>
      <time dateTime={entry.at}>{formatDateTime(entry.at)}</time>
      <span>{entry.event.replace(/[._]/g," ")}</span>
      <span>{entry.status}</span>
    </li>)}
  </ol>;
}

function AccountOutcomes({outcome,timeline}:Pick<Detail,"outcome"|"timeline">) {
  const [target,setTarget]=useState<HTMLElement|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>{setTarget(document.getElementById("account-logs"));},[]);
  function showLogs() {
    heading.current?.focus({preventScroll:true});
    heading.current?.scrollIntoView({block:"start",behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  }
  const logs=<section className="panel intelligence intel-logs" aria-labelledby="account-log-heading">
    <h2 className="section-label" id="account-log-heading" ref={heading} tabIndex={-1}>Logs</h2>
    {outcome.workflows.length>0 && <>
      <h3>Workflow outcomes</h3>
      <p>{outcome.summary}</p>
      <ol className="intel-events">
        {outcome.workflows.map(w=><li key={w.id}>
          <time dateTime={w.startedAt}>{formatDate(w.startedAt)}</time>
          <span>{w.kind} · {w.status}</span>
          <span>Risk at start {w.baseline ?? "—"} · Latest {w.latest ?? "Awaiting score"}</span>
        </li>)}
      </ol>
    </>}
    <h3>Recent activity</h3>
    <ActivityList events={timeline}/>
  </section>;
  return <>
    <div className="intel-preview">
      <header><h3>Outcomes and account timeline</h3>
        <button type="button" className="btn ghost sm" aria-controls="account-log-heading" onClick={showLogs}>Show more</button>
      </header>
      <p>{outcome.summary}</p>
      <ActivityList events={timeline.slice(0,3)}/>
    </div>
    {target ? createPortal(logs,target) : logs}
  </>;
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
    <details className="intel-disclosure">
      <summary>Health drivers and four-week history</summary>
      <div className="intel-body">
        <p>Each signal scores up to 100. The model redistributes the weight of missing signals and observations older than 90 days.</p>
        <div className="table-wrap">
          <table className="intel-drivers" aria-label="Health drivers">
            <thead><tr><th>Driver</th><th>Weight</th><th>Signal</th><th>Value</th><th>Scale</th><th>Score</th></tr></thead>
            <tbody>{health.factors.map(f=><tr className="intel-factor" key={f.key}>
              <th scope="row">{f.key}</th><td>{f.weight}%</td><td>{f.signal.replaceAll("_"," ")}</td>
              <td>{formatNumber(f.value)}</td><td>{f.worst} to {f.best}</td>
              <td>{f.points ?? <small>Missing or stale</small>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <h3>Four-week history</h3>
        <ol className="intel-history">{data.history.map(h=><li key={h.at}>
          <time dateTime={h.at}>{formatDate(h.at)}</time><b>{h.score ?? "—"}</b>
        </li>)}</ol>
      </div>
    </details>
    <details className="intel-disclosure">
      <summary>Stakeholders and owner · {data.contacts.length} {data.contacts.length===1 ? "contact" : "contacts"}</summary>
      <div className="intel-body">
      {write && <label className="op-row">Customer success owner
        <select value={data.ownerId ?? ""} disabled={assign.pending} onChange={async e=>{if(await assign.run(e.target.value || null)) refetch();}}>
          <option value="">Unassigned</option>
          {data.owners.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </label>}
      {assign.error!=null && <ErrorPanel error={assign.error}/>}
      {data.contacts.map(s=><div className="op-row intel-contact" key={s.email}>
        <b>{s.name}</b><span>{s.email}</span><span>{s.role.replace("_"," ")}</span>
        {s.suppressed ? <span>Do not contact</span> : write && <button className="btn ghost sm" disabled={save.pending}
          onClick={async()=>{if(await save.run({...s,suppressed:true})) refetch();}}>Suppress outreach</button>}
      </div>)}
      {!data.contacts.length && <p>No stakeholder email addresses on file.</p>}
      {write && <>
        <form className="op-editor intel-contact" onSubmit={async e=>{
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
      </div>
    </details>
    <AccountOutcomes outcome={outcome} timeline={data.timeline}/>
  </section>;
}
