// Creates an isolated PostgreSQL database for synthetic score changes. Never targets the configured data set.
const assert = require("node:assert/strict");
const {Pool} = require("pg");
const {execFileSync} = require("node:child_process");
const {randomUUID} = require("node:crypto");
const {buildContainer} = require("./dist/container");
const {loadConfig} = require("./dist/config");
const {runOrchestrator} = require("./dist/agents/orchestrator");
const Fastify = require("fastify");
const {registerInsights} = require("./dist/http/routes/insights");

async function exercise(c) {
  const a = (await c.repos.accounts.all()).find(a=>a.name==="Helios Energy");
  const userId = (await c.repos.users.findByEmail("admin@verakis.io")).id;
  const app=Fastify();
  app.addHook("preHandler",async req=>{req.user={id:userId,role:"admin"};});
  registerInsights(app,c);
  const portfolio=async()=> (await app.inject("/api/v1/verakion/portfolio")).json().accounts;
  const exposure=rows=>rows.filter(r=>r.score>=40).reduce((s,r)=>s+r.mrr,0);
  const before=await portfolio();
  const values={sessions_30d:0,days_since_last_login:120,open_ticket_count:40,latest_csat:1,nps:-100,
    feature_adoption_pct:0,champion_change:1,dau_wau_ratio:0,days_since_qbr:300,renewal_days:2,avg_resolution_hours:220};
  for (const [type,value] of Object.entries(values)) await c.repos.signals.insert({
    accountId:a.id,type,value,observedAt:new Date().toISOString(),source:"qa",metadata:{},
  });
  const score = await c.services.scoring.recalculate(a.id);
  const run = await c.repos.agentRuns.latestForAgent("save-playbook");
  console.log("Score and recovery",score.score,score.primaryRiskFactor,run?.status,run?.error);
  assert.equal(run.status,"succeeded");
  assert.equal(run.inputSummary.params.accountId,a.id);
  assert.ok(score.score>=c.config.CRITICAL_RISK_THRESHOLD);
  const after=await portfolio();
  assert.equal(exposure(after)-exposure(before),a.mrr);
  assert.equal(after.find(r=>r.id===a.id).sessions,0);
  const critical=async()=> (await c.repos.tasks.list({accountId:a.id})).filter(t=>t.priority==="critical");
  assert.equal((await critical()).length,1);
  await c.services.scoring.recalculate(a.id);
  assert.equal((await critical()).length,1);
  assert.ok(await c.repos.outreach.latest(a.id));
  assert.ok(await c.repos.counterfactuals.latest(a.id));
  const audit=await c.pool.query("SELECT action FROM audit_logs WHERE account_id=$1",[a.id]);
  console.log("Exposure change",exposure(before),exposure(after),"Audit",audit.rows.map(r=>r.action));
  assert.ok(audit.rowCount>=3);

  const threadId=(await c.repos.chatThreads.create(userId,"Demo diagnosis")).id;
  const client={name:"demo",supportsTooling:()=>true,available:()=>true,async chat({messages,tools}) {
    const last=messages.at(-1);
    if(last.role==="tool") return {message:{role:"assistant",content:last.content},finish_reason:"stop"};
    const delegate=tools.some(t=>t.function.name==="delegate");
    return {message:{role:"assistant",content:null,tool_calls:[{type:"function",id:randomUUID(),function:{
      name:delegate?"delegate":"summarize_account",arguments:JSON.stringify(delegate ?
        {subagent:"account_intel_agent",task:"Summarize Helios Energy"} : {accountId:a.id})
    }}]},finish_reason:"tool_calls"};
  }};
  const events=[];
  for await(const ev of runOrchestrator({client,c,ctx:{c,userId,threadId},history:[],userText:"Diagnose Helios Energy"})) events.push(ev);
  console.log("Delegation",events.map(e=>e.type));
  assert.ok(events.some(e=>e.type==="subagent_done" && e.result.includes(a.name)));
  assert.ok(events.some(e=>e.type==="final" && e.text.includes(a.name)));
  await require('./demo-connectors.cjs')({c,userId,threadId},a);
  const {localProvider}=require("./dist/llm/local-provider");
  const {runAgentLoop}=require("./dist/agents/agent-loop");
  async function local(initialUser) {
    const messages=[];
    for await(const ev of runAgentLoop({client:localProvider,ctx:{c,userId,threadId},model:"local-rules",
      systemPrompt:"",initialUser,tools:[],maxIterations:2,plans:c.repos.agentPlans,executions:c.repos.agentExecutions,audit:c.audit})) messages.push(ev);
    return messages;
  }
  const localTask=await local("Create task for Helios Energy: Call the champion due 2027-05-16");
  assert.ok(localTask.some(e=>e.type==="execution_result"),JSON.stringify(localTask.map(e=>e.type)));
  const tasks=await c.repos.tasks.list({accountId:a.id});
  assert.ok(tasks.some(t=>t.title==="Call the champion" && t.dueDate==="2027-05-16"));
  const ambiguous=await local("Create task for a: Wrong account");
  assert.ok(!ambiguous.some(e=>e.type==="execution_result"));
  const fallback=await local("Schedule a call with Helios Energy at "+new Date(Date.now()+86400000).toISOString());
  assert.ok(fallback.some(e=>e.type==="final" && e.text.includes("No event was booked")));
  const saved=await local("Draft outreach for Helios Energy");
  assert.ok(saved.some(e=>e.type==="execution_result"));
  const viewer=await c.repos.users.create({email:"viewer@example.test",name:"Demo viewer",role:"readonly",passwordHash:"disabled"});
  await c.repos.agentMemory.upsert(userId,"fact","demo","private");
  assert.equal((await c.repos.agentMemory.list(viewer.id)).length,0);
  console.log("Local task, exact due date, ambiguous account refusal, draft and isolated memory passed");
  await app.close();
}

(async()=>{
  const url=new URL(process.env.DATABASE_URL);
  assert.ok(["127.0.0.1","localhost"].includes(url.hostname) && process.env.VERAKIS_DEMO_TEST==="1");
  const db="verakis_qa_"+randomUUID().replaceAll("-","");
  const admin=new Pool({connectionString:url.toString()});
  let created=false;
  try {
    await admin.query("CREATE DATABASE "+db);
    created=true;
    url.pathname="/"+db;
    Object.assign(process.env,{DATABASE_URL:url.href,SCHEDULER_ENABLED:"false",AI_PROVIDER:"deterministic",
      GOOGLE_CLIENT_ID:"",GOOGLE_CLIENT_SECRET:"",OPENROUTER_API_KEY:"",ANTHROPIC_API_KEY:"",GEMINI_API_KEY:""});
    execFileSync(process.execPath,["dist/seed.js"],{cwd:__dirname,windowsHide:true,stdio:["ignore","ignore","inherit"]});
    const c=await buildContainer(loadConfig());
    try {
      c.scheduler.register(c.agents.filter(a=>a.manifest.id==="save-playbook"));
      await exercise(c);
    } finally { c.scheduler.stop();await c.pool.end(); }
  } finally {
    if(created) await admin.query("DROP DATABASE "+db);
    await admin.end();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
