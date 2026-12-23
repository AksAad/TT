import { useState } from "react";
import { request } from "../api/client";
import { useQuery } from "../hooks/useQuery";
import { useAuth } from "../auth/AuthContext";
import { formatDateTime } from "../lib/format";
import { ErrorPanel } from "./ErrorPanel";

type Job={id:string;recipient:string;subject:string;status:string;reason:string|null;updated_at:string};
type Thread={id:string;recipient:string;subject:string;direction:string;snippet:string;message_at:string;message_count:number;
  message_id:string;job_id?:string;body:string;due_at:string;status:string;reason:string;offered?:boolean};
type Snapshot={analysis:{summary:string};policy:string;budget:number|null;worker:boolean;configured:boolean;connected:boolean;readable:boolean;
  threads:Thread[];history:Job[];contacts:{email:string;name:string}[];
  calls:{id:string;start_time:string;agenda:string;attendees:string[]}[]};
type Slot={startTime:string;endTime:string};
type Event={id:string;summary?:string;start:{date?:string;dateTime?:string}};
type Calendar={id:string;summary:string};

function localTime(iso:string) {
  const d=new Date(iso);
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

export function Communication({accountId,onCallsChanged}:{accountId:string;onCallsChanged?:()=>void}) {
  const [open,setOpen]=useState(false);
  if(useAuth().user?.role==="readonly") return null;
  return <details className="panel" onToggle={e=>setOpen(e.currentTarget.open)} style={{marginTop:16}}>
    <summary style={{cursor:"pointer",fontWeight:600}}>Communication and meetings</summary>
    {open && <AccountCommunication key={accountId} id={accountId} onCallsChanged={onCallsChanged}/>}
  </details>;
}

export function AccountCommunication({id,onCallsChanged}:{id:string;onCallsChanged?:()=>void}) {
  const path="/api/v1/accounts/"+id+"/communication";
  const {data,error,refetch,loading}=useQuery(()=>request<Snapshot>(path));
  const [email,choose]=useState("");
  const [query,search]=useState("");
  const [busy,setBusy]=useState(false);
  const [note,notify]=useState("");
  const [problem,warn]=useState("");
  const [slots,setSlots]=useState<Slot[]>([]);
  const [calendars,setCalendars]=useState<Calendar[]>([]);
  const [events,setEvents]=useState<Event[]>([]);
  const [from,setFrom]=useState(localTime(new Date(Date.now()+86400000).toISOString()));
  const post=<T,>(suffix:string,body:unknown)=>request<T>(path+suffix,{method:"POST",body});
  async function act(action:()=>Promise<string>) {
    if(busy) return;
    setBusy(true);warn("");notify("");
    try {notify(await action());refetch();}
    catch(e) {warn((e as Error).message);}
    finally {setBusy(false);}
  }
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if(!data) return <p>Loading communication…</p>;
  const approval=!(data.policy==="always_approve" || (data.policy==="approve_once" && (data.budget ?? 0)>0));
  const threads=data.threads.filter(t=>(!email || email===t.recipient) &&
    (t.subject+" "+t.snippet+" "+t.recipient).toLowerCase().includes(query.toLowerCase()));
  const connected=data.connected && data.readable;
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <section className="operations" style={{marginTop:12}}>
    <div className="op-row"><strong>{data.analysis.summary}</strong>
      <button className="btn sm" disabled={busy || loading} onClick={refetch}>Refresh</button></div>
    {problem && <p role="alert">{problem}</p>}<div role="status">{busy?"Working…":note}</div>
    {!data.configured ? <p className="muted">Google credentials are not configured for this workspace. No mailbox reads, deliveries or calendar changes are available.</p> :
      !connected && <div className="op-row"><span>Grant Gmail read access and calendar discovery to import conversations.</span>
      <button className="btn sm" disabled={busy} onClick={()=>void act(async()=>{
        const {url}=await request<{url:string}>("/api/v1/auth/google/start",{method:"POST",body:{communication:true,returnTo:"/accounts/"+id}});
        window.open(url,"_blank","noopener,noreferrer");return "After granting access, refresh this panel.";
      })}>Connect Google</button></div>}
    <div className="op-row">
      <select aria-label="Contact for communication" value={email} disabled={busy} onChange={e=>{choose(e.target.value);setSlots([]);}}>
        <option value="">Choose an account contact</option>
        {data.contacts.map(c=><option key={c.email} value={c.email}>{c.name} · {c.email}</option>)}
      </select>
      <button className="btn sm" disabled={busy || !connected || !email} onClick={()=>void act(async()=>{
        const r=await post<{received:number}>("/sync",{recipient:email});
        return "Checked "+r.received+" conversations and reconciled reminders.";
      })}>Sync Gmail</button>
    </div>
    {!data.contacts.length && <p className="muted">Add an eligible stakeholder to associate a mailbox conversation.</p>}
    {data.threads.length>0 && <>
      <div className="op-row"><input type="search" aria-label="Search conversations" placeholder="Search conversations" value={query} onChange={e=>search(e.target.value)}/>
        <span>Mail policy · {data.policy.replaceAll("_"," ")}</span></div>
      {threads.map(t=><article key={t.id} style={{overflowWrap:"anywhere"}}>
        <strong>{t.subject}</strong><div>{t.recipient} · {t.direction} · {formatDateTime(t.message_at)} · {t.message_count} messages</div>
        <p>{t.snippet}</p>
        {!t.job_id && <button className="btn sm" disabled={busy} onClick={()=>void act(async()=>{
          await post("/draft",{threadId:t.id});return "Draft saved in Verakis.";
        })}>Prepare reply</button>}
        {!t.job_id && connected && <div className="op-row">
          <label>Offer times from · {zone} <input type="datetime-local" value={from}
            onChange={e=>{setFrom(e.target.value);setSlots([]);}}/></label>
          <button className="btn sm" disabled={busy || !from} onClick={()=>void act(async()=>{
            await post("/draft",{threadId:t.id,offerFrom:new Date(from).toISOString()});
            return "Draft saved. A direct confirmation will schedule the selected time under your booking policy.";
          })}>Draft with meeting options</button>
        </div>}
        {t.status==="draft" && <form className="op-editor" onSubmit={e=>{
          e.preventDefault();
          const form=new FormData(e.currentTarget);
          const sendNow=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="now";
          void act(async()=>{
            const dueAt=sendNow ? new Date().toISOString() : new Date(String(form.get("due"))).toISOString();
            if(!sendNow && Date.parse(dueAt)<=Date.now()) throw new Error("Choose a future time or use Send now.");
            const r=await post<{status:string;reason:string}>("/jobs/"+t.job_id,{action:"schedule",recipient:t.recipient,source:t.message_id,
              approved:approval,body:form.get("body"),dueAt});
            return "Delivery status · "+r.status+(r.reason?" · "+r.reason:"");
          });
        }}>
          <label className="wide">Reply to {t.recipient}<textarea name="body" required rows={t.offered?12:5} readOnly={t.offered} maxLength={12000} defaultValue={t.body}/></label>
          {t.offered && <small className="wide">After sending, a matching confirmation starts a booking goal. {data.worker?"Replies are monitored automatically.":"Sync Gmail to check replies while monitoring is off."}</small>}
          {data.worker && <label>Send at · {zone}<input type="datetime-local" name="due" defaultValue={localTime(t.due_at)}/></label>}
          {data.worker && <button className="btn sm" value="later" disabled={busy || !connected || data.policy==="block"}>{approval?"Approve and schedule":"Schedule reply"}</button>}
          <button className="btn sm" value="now" disabled={busy || !connected || data.policy==="block"}>{approval?"Approve and send":"Send now"}</button>
        </form>}
        {t.status==="pending" && <span>Scheduled for {formatDateTime(t.due_at)} </span>}
        {["pending","draft"].includes(t.status) && <button className="btn ghost sm" disabled={busy} onClick={()=>void act(async()=>{
          await post("/jobs/"+t.job_id,{action:"cancel"});return "Follow-up canceled.";
        })}>Cancel follow-up</button>}
      </article>)}
    </>}
    {data.history.length>0 && <details><summary>Delivery history</summary>
      {data.history.map(j=><p key={j.id}>{formatDateTime(j.updated_at)} · {j.recipient} · {j.subject} · <strong>{j.status}</strong> {j.reason}</p>)}
    </details>}
    {data.connected && <>
      <h3>Meetings</h3>
      <div className="op-row"><button className="btn sm" disabled={busy || !data.readable} onClick={()=>void act(async()=>{
        setCalendars((await request<{calendars:Calendar[]}>(path+"/calendars")).calendars);return "Choose a calendar to see upcoming events.";
      })}>Find calendars</button>
      {calendars.length>0 && <select aria-label="Calendar" disabled={busy} defaultValue="" onChange={e=>{
        const key=e.target.value;
        void act(async()=>{setEvents((await request<{events:Event[]}>(path+"/calendars?id="+encodeURIComponent(key))).events);return "Upcoming events";});
      }}><option disabled value="">Choose calendar</option>{calendars.map(c=><option key={c.id} value={c.id}>{c.summary}</option>)}</select>}</div>
      {events.map(e=><p key={e.id}>{e.start.dateTime?formatDateTime(e.start.dateTime):e.start.date} · {e.summary ?? "Busy"}</p>)}
      <div className="op-row"><label>Start · {zone} <input type="datetime-local" disabled={busy} value={from} onChange={e=>{setFrom(e.target.value);setSlots([]);}}/></label>
        <button className="btn sm" disabled={busy || !from || !email} onClick={()=>void act(async()=>{
          const result=await post<{slots:Slot[]}>("/slots",{email,from:new Date(from).toISOString()});
          setSlots(result.slots);return result.slots.length?"30-minute slots for "+email:"No free slots in the next eight hours.";
        })}>Find shared availability</button></div>
      {slots.map(slot=><button key={slot.startTime} className="btn sm" disabled={busy} onClick={()=>void act(async()=>{
        const r=await request<{provider:string}>("/api/v1/accounts/"+id+"/schedule-call",{method:"POST",body:{
          ...slot,provider:"google",attendees:[email],agenda:"Review customer goals and next steps"
        }});
        onCallsChanged?.();
        setSlots([]);return r.provider==="google"?"Meeting booked and follow-up created.":"Google disconnected. No booking made.";
      })}>Book {new Date(slot.startTime).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"long"})}</button>)}
      {data.calls.map(call=><article key={call.id}>
        <strong>{formatDateTime(call.start_time)}</strong> · {call.attendees.join(", ")}
        <p>{call.agenda}</p>
        <button className="btn sm" disabled={busy || !from} onClick={()=>void act(async()=>{
          const start=new Date(from);
          await post("/calls/"+call.id,{action:"move",startTime:start.toISOString(),endTime:new Date(+start+1800000).toISOString()});
          onCallsChanged?.();
          setSlots([]);setEvents([]);return "Rescheduled.";
        })}>Move to selected start (30 min)</button>
        <button className="btn ghost sm" disabled={busy} onClick={()=>void act(async()=>{
          await post("/calls/"+call.id,{action:"cancel"});onCallsChanged?.();setEvents([]);return "Meeting canceled.";
        })}>Cancel meeting</button>
      </article>)}
    </>}
  </section>;
}
