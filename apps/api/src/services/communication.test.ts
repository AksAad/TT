import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import type { Container } from "../container";
import { ScheduledCallRepository } from "../repositories/ep-extras";
import { SignalRepository } from "../repositories/signals";
import { registerGoogleOAuthRoutes } from "../http/routes/google-oauth";
import { registerCommunicationRoutes } from "../http/routes/communication";
import { parseThread, mailScope, suggestSlots, changeMeeting, sendReply } from "../integrations/communication-google";
import { analyzeThread, coordinateFollowUp, processCommunicationQueue, runDelivery } from "./communication";

const mailbox="owner@example.test", recipient="customer@example.test";
function message(outbound:boolean,id:number) {
  return {internalDate:String(1700000000000+id),snippet:"Review",payload:{headers:[
    {name:"From",value:outbound?mailbox:recipient},{name:"To",value:outbound?recipient:mailbox},
    {name:"Subject",value:"Quarterly review"},{name:"Message-ID",value:"<"+id+"@example.test>"}
  ]}};
}
afterEach(()=>{vi.unstubAllGlobals();});

it("only links two-party threads and rejects ambiguous recipients or header injection",()=>{
  const item=message(true,1);
  const parse=()=>parseThread({id:"abc",messages:[item]},mailbox,recipient);
  expect(parse()?.direction).toBe("outbound");
  item.payload.headers.push({name:"cc",value:"other@example.test"});
  expect(parse()).toBeNull();
  item.payload.headers.pop();
  item.payload.headers[2]!.value+="\r\nBcc: third@example.test";
  expect(parse()).toBeNull();
});

it("never retries an ambiguous Gmail write",async()=>{
  const api=vi.fn(async()=>new Response(null,{status:503}));
  vi.stubGlobal("fetch",api);
  await expect(sendReply("stub",{provider_thread:"abc",mailbox,recipient,subject:"Test",body:"Hello",
    message_id:"<1@example.test>"},"Signature")).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
});

it("checks both calendars across DST and only writes conflict-free moves",async()=>{
  const startTime="2030-03-10T01:30:00-05:00",endTime="2030-03-10T07:00:00Z";
  const methods:string[]=[];
  let occupied=true;
  vi.stubGlobal("fetch",async(url:string,init:RequestInit)=>{
    if(url.endsWith("freeBusy")) return Response.json({calendars:{
      primary:{busy:[]},[recipient]:{busy:occupied?[{start:startTime,end:endTime}]:[]}
    }});
    methods.push(init.method!);
    return init.method==="DELETE"?new Response(null,{status:204}):
      Response.json({id:"abc",start:{dateTime:startTime},end:{dateTime:endTime}});
  });
  expect((await suggestSlots("stub",startTime,[recipient]))[0]?.startTime).toBe("2030-03-10T07:00:00.000Z");
  await expect(changeMeeting("stub","abc",[recipient],{startTime,endTime})).rejects.toThrow();
  occupied=false;
  await changeMeeting("stub","abc",[recipient],{startTime,endTime});
  await changeMeeting("stub","abc",[recipient]);
  expect(methods).toEqual(["PATCH","DELETE"]);
});

// Explicit opt-in, one isolated connection. All writes target shadow tables
// that vanish with the session. LIKE INCLUDING ALL omits foreign keys.
const localFixture=()=> {
  if(process.env.VERAKIS_COMM_TEST!=="1" || !process.env.DATABASE_URL) return false;
  const url=new URL(process.env.DATABASE_URL);
  return ["127.0.0.1","localhost"].includes(url.hostname) && !url.searchParams.has("host");
};

it.skipIf(!localFixture())("keeps booking titles, prepared links and signal comparisons across reloads", async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const accountId = randomUUID();
  const calls = new ScheduledCallRepository(pool);
  const signals = new SignalRepository(pool);
  try {
    for (const table of ["scheduled_calls", "tasks", "signals"]) {
      await pool.query("CREATE TEMP TABLE " + table + " (LIKE public." + table + " INCLUDING ALL)");
    }
    const call = {
      accountId, outreachId: null, createdBy: randomUUID(), agenda: "Review adoption",
      attendees: [recipient], startTime: "2026-12-12T12:00:00Z", endTime: "2026-12-12T12:30:00Z",
    };
    const eventLink = "https://calendar.google.com/calendar/event?id=event";
    const draft = "https://teams.microsoft.com/l/meeting/new?subject=Renewal+discussion";
    await calls.insert({ ...call, provider: "google", externalEventId: "event", eventLink,
      subject: "Product walkthrough", meetLink: "https://meet.google.com/abc" });
    await calls.insert({ ...call, provider: "teams_deeplink", externalEventId: null, eventLink: null,
      subject: null, meetLink: draft });
    expect(await calls.listForAccount(accountId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ subject: "Product walkthrough", eventLink, deepLink: null }),
      expect.objectContaining({ subject: "Renewal discussion", deepLink: draft, meetLink: null }),
    ]));
    await pool.query(`INSERT INTO signals(account_id,type,source,observed_at,ingested_at,value)
      VALUES ($1,'feature_adoption_pct','product',current_date,now()-interval '1 hour',0),
             ($1,'feature_adoption_pct','product',current_date,now(),72.5),
             ($1,'feature_adoption_pct','product',current_date+1,now(),98),
             ($1,'latest_csat','survey',current_date,now(),4.5)`, [accountId]);
    expect(await signals.comparisonsForAccount(accountId)).toMatchObject([
      { type: "feature_adoption_pct", value: 72.5, previousValue: 0 },
      { type: "latest_csat", value: 4.5, source: "survey", previousValue: null },
    ]);
  } finally {
    await pool.end();
  }
});

it.skipIf(!localFixture())
  ("reconciles reminders and replies, rejects recipient edits and claims delivery once",async()=>{
    const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
    const app=Fastify();
    const uid=randomUUID(),accountId=randomUUID();
    const user={id:uid,name:"Taylor",email:mailbox,role:"admin" as const,enabled:true};
    const c={
      pool,config:{SCHEDULER_ENABLED:false,AI_EMAIL_SIGNATURE:"Test signature"},
      google:{getStoredToken:async()=>({refreshToken:"stub"}),available:()=>true,status:async()=>({connected:true,email:mailbox,scopes:[mailScope]}),getAccessToken:async()=>"stub"},
      repos:{googleTokens:{delete:vi.fn()},accounts:{get:async()=>({name:"Customer"})},users:{get:async()=>user},approvalPolicies:{resolve:async()=>null}},
      audit:{record:vi.fn()}
    } as unknown as Container;
    const url="/api/v1/accounts/"+accountId+"/communication";
    const post=(suffix:string,payload:Record<string,unknown>)=>app.inject({method:"POST",url:url+suffix,payload});
    const snapshot=async()=>(await app.inject({url})).json();
    app.addHook("preHandler",async req=>{req.user=user;});
    registerCommunicationRoutes(app,c);
    registerGoogleOAuthRoutes(app,c);
    let sent=0,removed=0;
    const startTime=new Date(Date.now()+7*86400000).toISOString();
    const endTime=new Date(Date.parse(startTime)+1800000).toISOString();
    const messages=[message(true,1)];
    vi.stubGlobal("fetch",async(endpoint:string,init:RequestInit)=>{
      if(endpoint.includes("threads?")) return Response.json({threads:[{id:"abc"}]});
      if(endpoint.includes("threads/abc?")) return Response.json({id:"abc",messages});
      if(endpoint.endsWith("messages/send")) {
        const raw=Buffer.from(JSON.parse(String(init.body)).raw,"base64url").toString();
        expect(raw).toContain("To: "+recipient+"\r\n");
        expect(raw).toContain("In-Reply-To: <2@example.test>");
        sent++;
        return Response.json({id:"delivered",threadId:"abc"});
      }
      if(endpoint.endsWith("/freeBusy")) return Response.json({calendars:{primary:{busy:[]},[recipient]:{busy:[]}}});
      if(endpoint.endsWith("/revoke")) return new Response(null,{status:200});
      if(endpoint.includes("/events/abc?")) {
        if(init.method==="PATCH") return Response.json({id:"abc",start:{dateTime:startTime},end:{dateTime:endTime}});
        if(init.method==="DELETE") { removed++;return new Response(null,{status:204}); }
      }
      throw Error("Unexpected provider call");
    });
    try {
      for(const table of ["account_stakeholders","tasks","audit_logs","communication_threads","communication_jobs","communication_reminders","scheduled_calls"])
        await pool.query("CREATE TEMP TABLE "+table+" (LIKE public."+table+" INCLUDING ALL)");
      await pool.query("INSERT INTO account_stakeholders(account_id,name,email,role) VALUES ($1,'Sam',$2,'contact')",[accountId,recipient]);
      expect((await post("/sync",{recipient})).json()).toMatchObject({created:1,received:1});
      expect(await coordinateFollowUp(c,uid,accountId)).toMatchObject({created:0,canceled:0});
      const threadId=(await snapshot()).threads[0].id;
      const first=(await post("/draft",{threadId})).json().id;
      const delivery={action:"schedule",body:"Hello",dueAt:new Date(0).toISOString(),source:"<1@example.test>",recipient,approved:true};
      expect((await post("/jobs/"+first,{...delivery,approved:false})).statusCode).toBeGreaterThanOrEqual(400);
      expect((await post("/jobs/"+first,{...delivery,recipient:"third@example.test"})).statusCode).toBeGreaterThanOrEqual(400);
      messages.push(message(false,2));
      expect((await post("/jobs/"+first,delivery)).json()).toMatchObject({status:"canceled"});
      expect((await pool.query("SELECT status FROM tasks")).rows).toEqual([{status:"canceled"}]);
      expect(await analyzeThread(c,uid,accountId)).toMatchObject({state:"customer_replied"});
      expect(sent).toBe(0);
      const next=(await post("/draft",{threadId})).json().id;
      expect((await post("/jobs/"+next,{...delivery,source:"<2@example.test>"})).json()).toMatchObject({status:"sent"});
      await runDelivery(c,next);
      await processCommunicationQueue(c);
      expect(sent).toBe(1);
      expect((await snapshot()).history).toHaveLength(2);
      messages.push(message(true,3));
      await post("/sync",{recipient});
      const third=(await post("/draft",{threadId})).json().id;
      await pool.query("UPDATE communication_jobs SET due_at=now(),status='pending',approved=true WHERE id=$1",[third]);
      user.enabled=false;
      await runDelivery(c,third);
      user.enabled=true;
      await pool.query("UPDATE account_stakeholders SET suppressed=true");
      expect(await coordinateFollowUp(c,uid,accountId)).toMatchObject({canceled:1});
      expect((await snapshot()).history.find((j:{id:string})=>j.id===third).status).toBe("canceled");
      await pool.query("UPDATE account_stakeholders SET suppressed=false");
      messages.push(message(true,4));
      await post("/sync",{recipient});
      await post("/draft",{threadId});
      messages.push(message(false,5));
      await pool.query("UPDATE communication_threads SET updated_at=now()-interval '6 minutes'");
      await processCommunicationQueue(c);
      expect(await analyzeThread(c,uid,accountId)).toMatchObject({state:"customer_replied"});
      expect((await pool.query("SELECT * FROM tasks WHERE status='open'")).rowCount).toBe(0);
      expect(sent).toBe(1);
      const call=randomUUID(),description="Record decisions and next steps for meeting "+call;
      await pool.query(`INSERT INTO scheduled_calls(id,account_id,provider,external_event_id,start_time,end_time,attendees,agenda,created_by)
        VALUES ($1,$2,'google','abc',now()+interval '1 day',now()+interval '25 hours',$3,'Review',$4)`,[call,accountId,JSON.stringify([recipient]),uid]);
      await pool.query("INSERT INTO tasks(account_id,title,description,due_date) VALUES($1,'Follow up',$2,current_date)",[accountId,description]);
      expect((await post("/calls/"+call,{action:"move",startTime,endTime})).json()).toEqual({status:"rescheduled"});
      expect((await snapshot()).calls[0].start_time).toBe(startTime);
      expect((await post("/calls/"+call,{action:"cancel"})).json()).toEqual({status:"canceled"});
      await post("/calls/"+call,{action:"cancel"});
      expect(removed).toBe(1);
      expect((await snapshot()).calls).toHaveLength(0);
      expect((await pool.query("SELECT status FROM tasks WHERE description=$1",[description])).rows[0].status).toBe("canceled");
      await pool.query("UPDATE communication_jobs SET status='pending' WHERE id=$1",[third]);
      expect((await app.inject({method:"POST",url:"/api/v1/auth/google/disconnect"})).json()).toEqual({connected:false,revoked:true});
      expect((await pool.query("SELECT status FROM communication_jobs WHERE id=$1",[third])).rows[0].status).toBe("canceled");
    } finally {
      await app.close();
      await pool.end();
    }
  },20000);
