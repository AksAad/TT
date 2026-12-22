import { useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import type { AgentInfo, AgentRun } from "../api/types";
import { useQuery } from "../hooks/useQuery";
import { relativeTime, formatDateTime, humanizeCron } from "../lib/format";
import { ErrorPanel } from "./ErrorPanel";

type Roster = [string,string,string[]][];

type Directory={crews:Roster;active:{id:string;name:string;status:string;kind:string;agent:string;tool:string;sender:string|null}[]};
type Trace={run:string;subagent:string|null;kind:string;tool:string|null;time:string;summary:string|null};
type Delegations={specialists:{name:string;description:string;toolNames:string[]}[];traces:Trace[]};

export function Crews({agents,runs}:{agents:AgentInfo[];runs:AgentRun[]}) {
  const [crew,pick]=useState("");
  const [status,filter]=useState("");
  const [query,search]=useState("");
  const {data,error,refetch}=useQuery(async()=>{
    const [activity,roster]=await Promise.all([request<Delegations>("/api/v1/verakion/delegations"),request<Directory>("/api/v1/verakion/crews")]);
    return {...activity,roster:roster.crews,active:roster.active};
  });
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if(!data) return <p>Reading execution history…</p>;
  const records=data.roster.map(([name,purpose,ids])=>{
    const people=ids.map(id=>{
      const a=agents.find(x=>x.id===id);
      const specialist=data.specialists.find(s=>s.name===id);
      const traces=data.traces.filter(t=>t.subagent===id);
      const history=runs.filter(r=>r.agentId===id);
      const time=a?.lastRun?.startedAt ?? traces[0]?.time;
      const jobs=data.active.filter(job=>job.agent===id);
      const state=jobs[0]?.status ?? (a ? a.lastRun?.status ?? "No runs" : specialist ?
        (!time ? "No traces" : traces[0].kind==="error" ? "failed" : "Recorded") : "Unavailable");
      return {id,label:a?.name ?? id.replace(/_/g," "),state,a,specialist,traces,history,time,jobs};
    });
    return {name,purpose,people};
  });
  const statuses=Array.from(new Set(records.flatMap(c=>c.people.map(p=>p.state))));
  const filtered=records.filter(c=>!crew || c.name===crew).map(c=>({...c,people:c.people.filter(p=>
    (!status || status===p.state) && [p.label,p.id,c.name,c.purpose,p.specialist?.toolNames.join(" ")].join(" ").toLowerCase().includes(query.toLowerCase().trim())
  )})).filter(c=>c.people.length);
  return <section className="portfolio">
    <div className="op-row"><strong>{records.length} crews · {records.flatMap(c=>c.people).filter(p=>p.a||p.specialist).length} agents</strong><span>{agents.length} background agents · {data.specialists.length} specialists</span>
      <Link to="/?view=goals">Goals</Link><Link to="/?view=tasks">Tasks</Link><Link to="/?view=approvals">Approvals</Link>
    </div>
    <div className="op-row op-filter">
      <input type="search" placeholder="Agent or tool" aria-label="Search agents" value={query} onChange={e=>search(e.target.value)}/>
      <select aria-label="Crew" value={crew} onChange={e=>pick(e.target.value)}><option value="">All crews</option>{records.map(c=><option key={c.name}>{c.name}</option>)}</select>
      <select aria-label="Execution status" value={status} onChange={e=>filter(e.target.value)}><option value="">All statuses</option>{statuses.map(s=><option key={s}>{s}</option>)}</select>
      <button className="btn sm" onClick={refetch}>Refresh traces</button>
    </div>
    {!filtered.length && <p>No roles match these filters.</p>}
    <div className="crews">{filtered.map(c=><article className="material-card" key={c.name}>
      <h3>{c.name}</h3><p className="muted">{c.purpose}</p>
      {c.people.map(({id,label,state,a,specialist,traces,history,time,jobs})=><details key={id}>
        <summary><strong>{label}</strong><small>{state}{time && " · "+relativeTime(time)}</small></summary>
        {specialist && <>
          <p>{specialist.description}</p>
          {jobs.map(job=><p key={job.id}><Link to="/?view=goals">{job.name} · {job.kind}</Link> · {job.sender?.replace(/_/g," ") ?? "Verakion"} → {job.tool} · {job.status}</p>)}
          <p>Tools · {specialist.toolNames.join(", ")}</p>
          <p>Delegated conversation context. Account writes use manager permissions and the applicable action policy.</p>
          {!traces.length && <p>No activity for this specialist in your latest 150 trace steps.</p>}
          {traces.map((t,i)=><p key={i}>{formatDateTime(t.time)} · {t.kind} {t.tool} · Run {t.run.slice(0,8)}<br/>{t.summary}</p>)}
        </>}
        {a && <>
          <p>{humanizeCron(a.schedule)} · {a.subscribesTo.join(", ") || "Manual run available"}</p>
          <p>Uses portfolio data and built-in services. Manual runs require manager access. No conversational tools.</p>
          {a.lastRun?.status==="running" && <strong>{history[0]?.progressState || "Running"}</strong>}
          {a.lastRun?.error && <p role="alert">{a.lastRun.error}</p>}
          {history.map(r=><p key={r.id}>{formatDateTime(r.startedAt)} · {r.status} · {r.error || r.summary || r.trigger}</p>)}
          {!history.length && <p>No matching runs in the recent history.</p>}
        </>}
        {state==="Unavailable" && <p>Agent not registered on this server.</p>}
      </details>)}
    </article>)}</div>
    <details><summary>Verakion delegation and tool history · {data.traces.length} recent steps</summary>
      {data.traces.map((t,i)=><p key={i}>{formatDateTime(t.time)} · {t.run.slice(0,8)} · {t.subagent || "Verakion"} · {t.kind} {t.tool} · {t.summary}</p>)}
    </details>
    <h2 className="section-label">Background agent controls</h2>
  </section>;
}
