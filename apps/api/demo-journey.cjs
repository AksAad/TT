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

async function exerciseGoals(c,userId,accountId,viewer) {
  const {crews,enqueueGoal,cancelGoal,runGoalStep}=require("./dist/agents/goals");
  const {SUBAGENT_REGISTRY}=require("./dist/agents/subagents");
  const {TOOL_REGISTRY}=require("./dist/agents/verakion-tools");
  const registered=[...c.agents.map(a=>a.manifest.id),...SUBAGENT_REGISTRY.keys()];
  assert.equal(crews.length,10);
  assert.equal(new Set(registered).size,15);
  assert.deepEqual(crews.flatMap(r=>r[2]).sort(),registered.sort());
  const rpc=Fastify();
  let caller=userId;
  rpc.addHook("preHandler",async req=>{req.user={id:caller}});
  require("./dist/http/routes/mcp").registerMcpRoutes(rpc,c);
  const call=async(name,args)=>(await rpc.inject({method:"POST",url:"/api/v1/mcp",
    payload:{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}}})).json().result;
  const taskArgs={accountId,title:"MCP replay fixture",requestId:randomUUID()};
  const saved=await call("create_task",taskArgs);
  assert.equal(saved.isError,false);
  assert.deepEqual(await call("create_task",taskArgs),saved);
  assert.equal((await call("create_task",{...taskArgs,title:"Other"})).isError,true);
  assert.equal((await c.repos.tasks.list({accountId})).filter(t=>t.title===taskArgs.title).length,1);
  caller=viewer;
  assert.equal((await call("create_task",taskArgs)).isError,true);
  assert.equal((await call("analyze_revenue",{accountId})).isError,false);
  await rpc.close();
  console.log("MCP manager task, replay, changed input and viewer isolation passed");
  const state=async id=>(await c.pool.query("SELECT * FROM workspace_goals WHERE id=$1",[id])).rows[0];
  const input={kind:"recovery",accountId,requestId:randomUUID()};
  const launch=(args={})=>enqueueGoal(c,userId,{...input,requestId:randomUUID(),...args});
  const [first,replay]=await Promise.all([launch(input),launch(input)]);
  assert.equal(first.id,replay.id);
  await assert.rejects(launch({...input,kind:"review"}));
  await assert.rejects(enqueueGoal(c,viewer,input));
  await assert.rejects(cancelGoal(c,viewer,first.id));
  async function drain(steps=10) {
    for(let i=0;i<steps;i++) await Promise.all([runGoalStep(c),runGoalStep(c)]);
  }
  await drain();
  const recovery=await state(first.id);
  assert.equal(recovery.status,"completed",recovery.error);
  assert.equal(recovery.handoffs.length,7);
  assert.equal(recovery.handoffs[4].from,"outreach_agent");
  const task=await c.repos.agentPlans.get(recovery.handoffs[4].planId);
  assert.ok(task.arguments.description.includes("Diagnosis"));
  assert.equal((await c.repos.agentExecutions.listForPlan(task.id)).length,1);
  const aborted=await launch();
  await cancelGoal(c,userId,aborted.id);
  assert.equal((await state(aborted.id)).status,"canceled");

  const summarize=TOOL_REGISTRY.get("summarize_account");
  const original=summarize.plan;
  let calls=0;
  summarize.plan=async()=>{calls++;throw new Error("synthetic outage")};
  const broken=await launch({kind:"review"});
  try {
    for(let i=0;i<4;i++) {
      await c.pool.query("UPDATE workspace_goals SET ready_at=now() WHERE id=$1",[broken.id]);
      await runGoalStep(c);
    }
    assert.equal(calls,3);
    assert.equal((await state(broken.id)).status,"failed");
  } finally {summarize.plan=original}
  const expired=await launch();
  await drain(3);
  assert.equal((await state(expired.id)).handoffs.length,3);
  await c.pool.query("UPDATE workspace_goals SET status='running',lease=gen_random_uuid(),ready_at=now() WHERE id=$1",[expired.id]);
  await runGoalStep(c);
  assert.equal((await state(expired.id)).status,"failed");
  const booking=()=>launch({kind:"booking",startTime:new Date(Date.now()+3*86400000).toISOString(),attendees:[]});
  const booked=await booking();
  await drain();
  assert.equal((await state(booked.id)).status,"prepared");
  await c.repos.approvalPolicies.insert({ownerUserId:userId,kind:"schedule.book_call",accountId,mode:"require_each",
    budgetRemaining:null,expiresAt:null,reason:"QA"});
  for(const decision of ["reject","approve","cancel"]) {
    const goal=await booking();
    await drain();
    const waiting=await state(goal.id);
    assert.equal(waiting.status,"waiting");
    if(decision==="cancel") await cancelGoal(c,userId,goal.id);
    else await c.verakion[decision+"Plan"](userId,waiting.plan_id,"QA");
    await runGoalStep(c);
    assert.equal((await state(goal.id)).status,{reject:"rejected",approve:"prepared",cancel:"canceled"}[decision]);
    await assert.rejects(c.verakion.approvePlan(userId,waiting.plan_id));
  }
  for(const agent of c.agents) {
    const run=await c.runner.run(agent,"manual",userId,{accountId});
    assert.equal(run.status,"succeeded",agent.manifest.id+" "+run.error);
  }
  console.log("10 crews, 15 agents, handoffs, ownership, concurrency, retries, stale write, policy decisions and replay passed");
}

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
  await exerciseGoals(c,userId,a.id,viewer.id);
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
    Object.assign(process.env,{VERAKIS_TEST_PASSWORD:randomUUID(),DATABASE_URL:url.href,SCHEDULER_ENABLED:"false",AI_PROVIDER:"deterministic",
      GOOGLE_CLIENT_ID:"",GOOGLE_CLIENT_SECRET:"",OPENROUTER_API_KEY:"",ANTHROPIC_API_KEY:"",GEMINI_API_KEY:""});
    execFileSync(process.execPath,["dist/db/migrate.js"],{cwd:__dirname,windowsHide:true,stdio:["ignore","ignore","inherit"]});
    const bootstrap=require("./bootstrap-admin.cjs");
    const dbPool=new Pool({connectionString:url.href});
    try {
      const identity=(await dbPool.query("SELECT id FROM workspace_identity")).rows[0].id;
      const options={DATABASE_URL:url.href,WORKSPACE_ID:identity,VERAKIS_ADMIN_NAME:"Workspace owner",
        VERAKIS_ADMIN_EMAIL:"owner@example.test",VERAKIS_ADMIN_PASSWORD:randomUUID()};
      await assert.rejects(bootstrap({...options,WORKSPACE_ID:randomUUID()}),/mismatch/);
      await bootstrap(options);
      await assert.rejects(bootstrap(options),/already initialized/);
      assert.equal((await dbPool.query("SELECT 1 FROM users WHERE role='admin'")).rowCount,1);
      console.log("Empty-database bootstrap, workspace pin and repeat prevention passed");
    } finally {await dbPool.end()}
    execFileSync(process.execPath,["dist/seed.js"],{cwd:__dirname,windowsHide:true,stdio:["ignore","ignore","inherit"]});
    const c=await buildContainer(loadConfig());
    try {
      c.scheduler.register(c.agents.filter(a=>a.manifest.id==="save-playbook"));
      await exercise(c);
      await require("./release-check.cjs")(c);
    } finally { c.scheduler.stop();await c.pool.end(); }
  } finally {
    if(created) await admin.query("DROP DATABASE "+db);
    await admin.end();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
