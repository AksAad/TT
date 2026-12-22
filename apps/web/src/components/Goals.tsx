import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useQuery } from "../hooks/useQuery";
import { formatDateTime } from "../lib/format";
import { portfolio } from "./Operations";
import { ErrorPanel } from "./ErrorPanel";

type Step={agent:string;phase:string;tool:string};
type Run={id:string;accountId:string;name:string;status:string;error:string|null;kind:string;createdAt:string;
  steps:Step[];handoffs:(Step & {from:string;at:string;summary:string;link?:string})[]};
const base="/api/v1/verakion/goals";
const names:Record<string,string>={review:"Account review",recovery:"Recovery plan",booking:"Schedule call"};
const details:Record<string,string>={
  review:"Review risk, revenue, customer replies and measured outcomes.",
  recovery:"Review the account, save an outreach draft, create a task and reconcile reminders. No email will be sent.",
  booking:"Check the calendar and book a 30-minute call. Google sends invitations automatically. Without Google, you’ll get a Teams link."
};
export function Goals({approvals}:{approvals:()=>void}) {
  const readOnly=useAuth().user?.role==="readonly";
  const accounts=useQuery(portfolio);
  const {data,error,refetch}=useQuery(()=>request<{items:Run[];catalogue:Record<string,Step[]>}>(base));
  const [kind,setKind]=useState("review");
  const [busy,lock]=useState(false);
  const [notice,say]=useState("");
  const key=useRef(crypto.randomUUID());
  const [expanded,expand]=useState("");
  const active=data?.items.some(r=>["queued","running","waiting"].includes(r.status));
  useEffect(()=>{
    if(!active) return;
    const timer=setTimeout(refetch,1800);
    return ()=>clearTimeout(timer);
  },[active,data,refetch]);
  async function act(path:string,body?:Record<string,unknown>) {
    if(busy) return;
    lock(true);say("");
    try {
      const result=await request<{id?:string}>(path,{method:"POST",body});
      if(result.id) {expand(result.id);key.current=crypto.randomUUID()}
      refetch();
    } catch(e) {say(e instanceof Error?e.message:"Check your connection and try again.")}
    finally{lock(false)}
  }
  if(error || accounts.error) return <ErrorPanel error={error || accounts.error} onRetry={()=>{accounts.refetch();refetch()}}/>;
  return <div className="verakion-tab-scroll operations">
    <div className="op-row"><h2>Goals</h2><button className="btn sm ghost" onClick={refetch}>Refresh</button></div>
    {!readOnly && <form className="op-editor" onChange={()=>{key.current=crypto.randomUUID()}} onSubmit={e=>{
      e.preventDefault();
      const fields=new FormData(e.currentTarget);
      const body={requestId:key.current,accountId:fields.get("account"),kind};
      void act(base,kind==="booking"?{...body,startTime:new Date(String(fields.get("time"))).toISOString(),
        attendees:String(fields.get("people")).split(",").map(s=>s.trim()).filter(Boolean)}:body);
    }}>
      <label>Account<select name="account" required defaultValue=""><option value="" disabled>Select an account</option>
        {accounts.data?.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>Goal<select value={kind} onChange={e=>setKind(e.target.value)}>
        {Object.keys(data?.catalogue ?? names).map(k=><option value={k} key={k}>{names[k]}</option>)}</select></label>
      {kind==="booking" && <>
        <label>Start in local time<input type="datetime-local" name="time" required/></label>
        <label>Guests, separated by commas<input type="email" name="people" multiple/></label>
      </>}
      <div className="wide"><p>{details[kind]}</p>
        <button className="btn primary sm" disabled={busy || !data}>{kind==="booking"?"Schedule call":"Start goal"}</button>
      </div>
    </form>}
    {notice && <p role="alert">{notice}</p>}
    {data?.items.length===0 && <p>No goals yet. Started goals will appear here with each specialist’s results.</p>}
    {data?.items.map(r=><article key={r.id}>
      <div className="op-row"><strong><Link to={"/accounts/"+r.accountId}>{r.name}</Link> · {names[r.kind]}</strong>
        <span>{r.status} · {r.handoffs.length}/{r.steps.length}</span></div>
      <small>{formatDateTime(r.createdAt)} · {r.id.slice(0,8)}</small>
      {r.error && <p role="alert">{r.error}</p>}
      <div className="op-row">
        <button className="btn sm ghost" aria-expanded={expanded===r.id} onClick={()=>expand(expanded===r.id?"":r.id)}>{expanded===r.id?"Hide steps":"View steps"}</button>
        {r.status==="waiting" && <button className="btn sm" onClick={approvals}>Review policy hold</button>}
        {!readOnly && ["queued","waiting"].includes(r.status) && <button disabled={busy} className="btn sm ghost" onClick={()=>void act(base+"/"+r.id+"/cancel")}>Cancel remaining steps</button>}
      </div>
      {expanded===r.id && <ol className="goal-steps">{r.steps.map((s,i)=>{
        const h=r.handoffs[i];
        return <li key={i}><strong>{s.phase}</strong> · {s.agent.replace(/_/g," ")}
          {h ? <><small> · {formatDateTime(h.at)}</small>
            <p>{h.summary.replace(/\*\*/g,"")}</p>
            {h.link && /^https:\/\/(teams\.microsoft\.com|calendar\.google\.com|www\.google\.com)\//.test(h.link) &&
              <a href={h.link} target="_blank" rel="noreferrer">Open {r.status==="prepared"?"Teams":"Calendar"}</a>}</> :
          <p className="muted">{i===r.handoffs.length?r.status:"Not started"}</p>}</li>;
      })}</ol>}
    </article>)}
  </div>;
}
