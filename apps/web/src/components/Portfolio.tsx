import { useState } from "react";
import { Link } from "react-router-dom";
import { api, request } from "../api/client";
import { useQuery } from "../hooks/useQuery";
import { formatCurrency,formatDate,formatNumber,riskColor,riskCategory } from "../lib/format";
import { ErrorPanel } from "./ErrorPanel";

export type Member = {health:number|null;id:string;name:string;plan:string|null;industry:string|null;owner:string|null;
  renewal:string|null; mrr:number;score:number|null;factor:string|null;sessions:number|null;previous:number|null};
const presets=["All accounts","Healthy","At risk","Critical","High MRR","Upcoming renewals","Low engagement","Declining usage"];
const clear={preset:presets[0],industry:"",plan:"",owner:"",minHealth:"",maxHealth:"",minMRR:"",maxMRR:"",from:"",to:""};
type Filter=typeof clear;
type Saved={id:string;name:string;filters:Filter};
type Outcome={id:string;kind:string;accountId:string;status:string;createdAt:string;baseline:number|null;subsequent:number|null;done:number;total:number};
const endpoint="/api/v1/verakion/";
const reports=["Executive summary","Account health","Churn risk","Revenue at risk","Upcoming renewals","Customer engagement","Agent performance","Workflow performance","Recovery effectiveness"];
const risk=(a:Member)=>(a.score ?? -1)>=40;
const declining=(a:Member)=>a.previous!=null && a.sessions!=null && a.sessions<a.previous;
const gross=(rows:Member[])=>rows.reduce((n,a)=>n+a.mrr,0);
const inRange=(date:string|null,f:Filter)=>!f.from && !f.to || !!date && (!f.from || date>=f.from) && (!f.to || date<=f.to);
export function matches(a:Member,f:Filter) {
  const health=a.health;
  const end=new Date();end.setDate(end.getDate()+90);
  if (f.preset==="Healthy" && (health==null || health<75)) return false;
  if (f.preset==="At risk" && !risk(a)) return false;
  if (f.preset==="Critical" && (a.score ?? 0)<=70) return false;
  if (f.preset==="High MRR" && a.mrr<10000) return false;
  if (f.preset==="Upcoming renewals" && (!a.renewal || a.renewal<formatDate(new Date()) || a.renewal>formatDate(end))) return false;
  if (f.preset==="Low engagement" && (a.sessions==null || a.sessions>=30)) return false;
  if (f.preset==="Declining usage" && !declining(a)) return false;
  return (!f.minHealth || health!=null && health>=+f.minHealth) && (!f.maxHealth || health!=null && health<=+f.maxHealth) &&
    (!f.minMRR || a.mrr>=+f.minMRR) && (!f.maxMRR || a.mrr<=+f.maxMRR) &&
    (["industry","plan","owner"] as const).every(k=>!f[k] || (a[k] || "Unassigned")===f[k]) && inRange(a.renewal,f);
}

export function Portfolio({report=false}:{report?:boolean}) {
  const [f,set]=useState(clear);
  const [name,rename]=useState("");
  const [id,select]=useState("");
  const [index,choose]=useState(0);
  const [busy,pending]=useState(false);
  const [err,fail]=useState<unknown>();
  const [drill,focus]=useState("");
  const {data,loading,error,refetch}=useQuery(async()=>{
    const [{accounts,saved},outcomes,agents]=await Promise.all([
      request<{accounts:Member[];saved:Saved[]}>(endpoint+"portfolio"),
      report ? request<Outcome[]>(endpoint+"outcomes") : [],
      report ? api.getAgentRuns().then(r=>r.items) : [],
    ]);
    return {accounts,saved,outcomes,agents};
  });
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if(!data) return <p>Loading portfolio…</p>;
  const {accounts,saved}=data;
  const open=(s?:Saved)=>{select(s?.id ?? "");rename(s?.name ?? "");set(s?.filters ?? clear);focus("");fail(null);};
  async function save(remove=false) {
    pending(true);fail(null);
    try {
      const r=await request<{id:string}>(endpoint+"segments"+(remove ? "/"+id : ""),remove ? {method:"DELETE"} :
        {method:"POST",body:{name,id:id || undefined,filters:f}});
      if(remove) open(); else select(r.id);
      refetch();
    } catch(e) {fail(e);} finally {pending(false);}
  }
  const rows=accounts.filter(a=>matches(a,f));
  const scored=rows.filter(a=>a.health!=null);
  const exposed=rows.filter(risk);
  const upcoming=rows.filter(a=>matches(a,{...clear,preset:presets[5]}));
  const measured=rows.filter(a=>a.sessions!=null);
  const average=scored.length ? formatNumber(scored.reduce((s,a)=>s+a.health!,0)/scored.length) : "—";
  const summary=[
    rows.length+" accounts represent "+formatCurrency(gross(rows))+" monthly recurring revenue. "+exposed.length+" have elevated risk.",
    "Average health is "+average+"/100 across "+scored.length+" scored accounts. Health uses available weighted signals over 90 days.",
    exposed.length+" elevated accounts, including "+rows.filter(a=>(a.score??0)>70).length+" critical. Bars show risk out of 100.",
    formatCurrency(gross(exposed))+" gross MRR exposed. Bars compare account revenue, without weighting by probability.",
    upcoming.length+" renewals over the next 90 days represent "+formatCurrency(gross(upcoming))+" MRR.",
    rows.filter(declining).length+" accounts have fewer sessions than their previous observation. "+measured.length+" have session data.",
  ];
  const members=[rows,scored,exposed,exposed,upcoming,measured][index] ?? [];
  const list=drill==="risk" ? members.filter(risk) : drill==="decline" ? members.filter(declining) : members;
  const amount=(a:Member)=>index===1 ? a.health! : index===2 ? a.score! : index===5 ? a.sessions! : a.mrr;
  const max=[1,2].includes(index) ? 100 : Math.max(1,...members.map(amount));
  const runs=data.agents.filter(r=>inRange(formatDate(r.startedAt),f));
  const outcomes=data.outcomes.filter(r=>inRange(formatDate(r.createdAt),f) && (index!==8 || r.kind==="recovery"));
  const comparable=outcomes.filter(r=>r.baseline!=null && r.subsequent!=null && r.status==="completed");
  const invalid=(f.from && f.to && f.to<f.from) || (f.minHealth && f.maxHealth && +f.minHealth>+f.maxHealth) || (f.minMRR && f.maxMRR && +f.minMRR>+f.maxMRR);
  return <section className="portfolio">
    <div className="op-row">
      <select aria-label={report ? "Report" : "Segment"} value={report ? reports[index] : id || f.preset} onChange={e=>{
        const v=e.target.value; open();
        if(report) choose(reports.indexOf(v));
        else if(presets.includes(v)) set({...clear,preset:v});
        else open(saved.find(s=>s.id===v));
      }}>
        {(report ? reports : presets).map(p=><option key={p}>{p}</option>)}
        {!report && saved.map(s=><option key={s.id} value={s.id}>Saved · {s.name}</option>)}
      </select>
      <button className="btn sm" onClick={refetch} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
    </div>
    <details open={report && index>=6}><summary>{index>=6 ? "Run dates" : "Filters and renewal dates"}{!report && " · Save segment"}</summary>
      <form className="op-editor" onSubmit={e=>{e.preventDefault();if(!report) void save();}}>
        {!report && <label>Base segment<select value={f.preset} onChange={e=>set({...f,preset:e.target.value})}>{presets.map(p=><option key={p}>{p}</option>)}</select></label>}
        {index<6 && (["industry","plan","owner"] as const).map(k=><label key={k}>{k}<select value={f[k]} onChange={e=>set({...f,[k]:e.target.value})}>
          <option value="">All</option>{Array.from(new Set(accounts.map(a=>a[k] || "Unassigned"))).sort().map(v=><option key={v}>{v}</option>)}</select></label>)}
        {index<6 && (["minHealth","maxHealth","minMRR","maxMRR"] as const).map(k=><label key={k}>{k.replace(/(min|max)/,"$1 ")}<input type="number" min="0" max={k.endsWith("Health") ? 100 : undefined} step="any" value={f[k]} onChange={e=>set({...f,[k]:e.target.value})}/></label>)}
        {(["from","to"] as const).map(k=><label key={k}>{index<6 ? "Renewal" : "Started"} {k}<input type="date" value={f[k]} onChange={e=>set({...f,[k]:e.target.value})}/></label>)}
        {!report && <><label>Segment name<input required maxLength={80} value={name} onChange={e=>rename(e.target.value)}/></label>
          <button className="btn primary" disabled={busy || !!invalid}>{id ? "Update segment" : "Save segment"}</button>
          {id && <button className="btn" type="button" disabled={busy} onClick={()=>void save(true)}>Delete segment</button>}</>}
        <button className="btn" type="button" onClick={()=>open()}>Reset</button>
      </form>
    </details>
    {err!=null && <ErrorPanel error={err}/>}
    {invalid && <p role="alert">Minimum must not exceed maximum.</p>}
    {index===6 ? <>
      <h3>{runs.filter(r=>r.status==="succeeded").length} successful · {runs.filter(r=>r.status==="failed").length} failed</h3>
      <p>Filtered from the 50 most recent scheduled, manual and event runs. <Link to="/agents">Agent history</Link></p>
      {runs.map(r=><details key={r.id}><summary>{formatDate(r.startedAt)} · {r.agentId} · {r.status}</summary>{r.error || r.summary || r.trigger} · {r.id}</details>)}
      {!runs.length && <p>No runs in this range.</p>}
    </> : index>=7 ? <>
      <h3>{index===7 ? outcomes.filter(r=>r.status==="completed").length+" completed of "+outcomes.length+" workflows" :
        comparable.filter(r=>r.subsequent!<r.baseline!).length+" improved of "+comparable.length+" completed recoveries with paired scores"}</h3>
      <p>Compare the last risk score at launch with the latest score afterward. A change alone cannot establish causation. <Link to="/?view=workflows">Open workflows</Link></p>
      {outcomes.map(r=><div className="op-row" key={r.id}><Link to={"/accounts/"+r.accountId}>{accounts.find(a=>a.id===r.accountId)?.name}</Link>
        <span>{r.kind} · {r.status} · {formatDate(r.createdAt)}</span><progress value={r.done} max={r.total || 2}/> {r.baseline ?? "—"} → {r.subsequent ?? "Awaiting score"}</div>)}
      {!outcomes.length && <p>No matching workflows.</p>}
    </> : <>
      <p>{report ? summary[index] : "Healthy ≥ 75. Risk is separate and includes amber and critical accounts. High MRR ≥ $10K · Renewals within 90 days · Low engagement < 30 sessions."}</p>
      <div className="op-row">{[["",members.length+" accounts"],["risk",formatCurrency(gross(members.filter(risk)))+" exposed"],["decline",members.filter(declining).length+" declining"]].map(([key,label])=>
        <button key={key} className="btn sm" aria-pressed={key===drill} onClick={()=>focus(key)}>{label}</button>)}
        <strong>{formatCurrency(gross(list))} MRR</strong></div>
      <div className="table-wrap"><table><thead><tr><th>Account</th><th>Health</th><th>Risk</th><th>MRR</th><th>Sessions</th><th>Renewal</th><th>Owner</th></tr></thead>
        <tbody>{[...list].sort((a,b)=>index===4 ? String(a.renewal).localeCompare(String(b.renewal)) : amount(b)-amount(a)).map(a=><tr key={a.id}>
          <td><Link to={"/accounts/"+a.id}>{a.name}</Link><small>{a.factor}</small><progress max={max} value={amount(a)} aria-label={reports[index]}/></td>
          <td>{a.health ?? "—"}</td><td style={{color:a.score==null ? undefined : riskColor(riskCategory(a.score))}}>{a.score ?? "—"}</td>
          <td>{formatCurrency(a.mrr)}</td><td>{a.previous==null ? "" : Math.round(a.previous)+" → "}{a.sessions==null ? "—" : Math.round(a.sessions)}</td>
          <td>{a.renewal ?? "—"}</td><td>{a.owner ?? "Unassigned"}</td>
        </tr>)}</tbody></table></div>
      {!list.length && <p>No matching accounts.</p>}
    </>}
  </section>;
}
