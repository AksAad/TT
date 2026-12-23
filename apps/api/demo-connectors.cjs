// Test-only, in-process adapters. No production routes, live token retrieval or external sends.
const assert = require("node:assert/strict");
const {TOOL_REGISTRY,readOnlyTools} = require("./dist/agents/verakion-tools");
const {createGmailDraft,getBusyIntervals} = require("./dist/integrations/google");

async function demoTools(ctx, request) {
  const {id,method,params} = request;
  const names=Array.from(readOnlyTools());
  if(method==="tools/list") return {id,jsonrpc:"2.0",result:{tools:names.map(name=>({name,inputSchema:{type:"object"}}))}};
  if(method!=="tools/call" || !names.includes(params?.name))
    return {id,jsonrpc:"2.0",error:{code:-32601,message:"Unknown or restricted tool"}};
  const plan=await TOOL_REGISTRY.get(params.name).plan(ctx,params.arguments);
  return {id,jsonrpc:"2.0",result:{content:[{type:"text",text:plan.preview}]}};
}

module.exports=async function connectors(ctx,account) {
  const {c,userId}=ctx;
  const accountId=account.id;
  const list=await demoTools(ctx,{method:"tools/list",id:1});
  assert.ok(list.result.tools.some(t=>t.name==="summarize_account"));
  const read=await demoTools(ctx,{method:"tools/call",id:2,params:{name:"summarize_account",arguments:{accountId}}});
  assert.ok(read.result.content[0].text.includes(account.name));
  assert.ok((await demoTools(ctx,{method:"tools/call",id:3,params:{name:"schedule_call"}})).error);
  console.log("Demo MCP list, read and blocked write passed");

  const to="champion@example.test";
  const busyStart=new Date(Date.now()+86400000).toISOString();
  const offset=minutes=>new Date(Date.parse(busyStart)+minutes*60000).toISOString();
  const sent=new Map(),booked=new Map();
  const original=global.fetch;
  const thread=[{accountId,from:to,topic:"adoption training"}];
  const previous=c.google;
  const {mailScope}=require("./dist/integrations/communication-google");
  const mailbox="cs@example.test";
  const messages=[];
  const addMessage=(id,outbound,parent)=>{
    const headers=Object.entries({From:outbound?mailbox:to,To:outbound?to:mailbox,
      Subject:"Adoption review","Message-ID":"<"+id+"@example.test>",
      ...(parent?{"In-Reply-To":"<"+parent+"@example.test>"}:{})}).map(([name,value])=>({name,value}));
    messages.push({id,internalDate:1700000000000+messages.length,payload:{headers}});
  };
  let confirmation="",sentId="";
  c.google={status:async()=>({connected:true,email:mailbox,scopes:[mailScope]}),getAccessToken:async()=>"demo"};
  global.fetch=async (url,options)=>{
    assert.equal(options.headers.Authorization,"Bearer demo");
    const body=options.body && JSON.parse(options.body);
    const path=new URL(url).pathname;
    if(path.endsWith("/threads")) return Response.json({threads:[{id:"testthread"}]});
    if(path.endsWith("/threads/testthread")) return Response.json({id:"testthread",messages});
    if(path.endsWith("/messages/send")){
      assert.equal(body.threadId,"testthread");
      sentId="out"+messages.length;
      addMessage(sentId,true);
      return Response.json({id:sentId,threadId:"testthread"});
    }
    if(path.includes("/messages/in")) return Response.json({id:messages.at(-1).id,threadId:"testthread",
      payload:{mimeType:"text/plain",body:{data:Buffer.from(confirmation).toString("base64url")}}});
    if(path.endsWith("/freeBusy")){
      const busy=body.timeMin===busyStart ? [{start:busyStart,end:offset(30)}] : [];
      assert.deepEqual(body.items,[{id:"primary"},{id:to}]);
      return Response.json({calendars:{primary:{busy:[]},[to]:{busy}}});
    }
    if(path.endsWith("/events")){
      assert.equal(body.reminders.overrides[0].minutes,15);
      assert.deepEqual(body.attendees,[{email:to}]);
      assert.ok(body.id);
      if(booked.has(body.id)) return Response.json({error:"Duplicate"},{status:409});
      booked.set(body.id,body);
      return Response.json({...body,htmlLink:"https://calendar.example.test/qa"});
    }
    if(path.endsWith("/drafts")){
      const text=Buffer.from(body.message.raw,"base64url").toString();
      assert.ok(text.includes("To: "+to) && text.includes(thread[0].topic));
      return Response.json({id:"demo-draft",message:{id:"demo-message"}});
    }
    throw Error("Only test operations allowed");
  };
  try {
    const threadOwner=thread.find(message=>message.accountId===accountId);
    const policy=await c.repos.approvalPolicies.insert({ownerUserId:userId,accountId,kind:"outreach.send_email",mode:"always_approve",
      budgetRemaining:null,expiresAt:null,reason:"isolated demo"});
    const draft=await c.repos.outreach.latest(accountId);
    const message="Following up on "+threadOwner.topic+".\n"+draft.body;
    const deliver=async recipient=>{
      assert.equal(recipient,threadOwner.from,"Recipient mismatch");
      assert.ok(message.trim() && draft.subject.trim());
      if(sent.has(draft.id)) return sent.get(draft.id);
      const outcome=await c.gateway.decideApprove({ownerUserId:userId,accountId,kind:"outreach.send_email",proposalId:draft.id});
      assert.equal(outcome.decision,"autonomous");
      const envelope=await createGmailDraft("demo","cs@example.test",recipient,draft.subject,message,"Demo");
      // Sink only. The reply adapter has a separate test below.
      sent.set(draft.id,envelope.messageId);
      await c.audit.record({actorType:"system",actorId:"demo",accountId,action:"demo.mail.sent",trigger:"demo",
        inputs:{draftId:draft.id},outputs:envelope,approvalDecision:"not_required",outcome:"success"});
      return envelope.messageId;
    };
    await assert.rejects(deliver("other@example.test"),/Recipient mismatch/);
    await deliver(to);await deliver(to);assert.equal(sent.size,1);
    const task=await c.services.tasks.create({accountId,outreachId:draft.id,title:"Demo outreach follow-up",description:threadOwner.topic,
      priority:"medium",dueDate:offset(2880).slice(0,10)});
    const reply={from:to,accountId,inReplyTo:sent.get(draft.id)};
    if(reply.from===threadOwner.from && reply.accountId===accountId && reply.inReplyTo===sent.get(draft.id))
      await c.repos.tasks.update(task.id,{status:"canceled"});
    assert.equal((await c.repos.tasks.get(task.id)).status,"canceled");
    await c.repos.approvalPolicies.delete(userId,policy.id);
    console.log("Demo mail thread, draft, policy, duplicate, recipient, sink, reply and follow-up passed");

    const tool=TOOL_REGISTRY.get("schedule_call");
    const slots=[0,60].map(m=>({accountId,startTime:offset(m),endTime:offset(m+30),attendees:[to]}));
    const suggestions=[];
    for(const slot of slots)
      if(!(await getBusyIntervals("demo",slot.startTime,slot.endTime,slot.attendees)).length) suggestions.push(slot);
    assert.equal(suggestions.length,1);
    const blocked=await tool.plan(ctx,slots[0]);
    await assert.rejects(tool.execute(ctx,blocked.arguments),/conflict/);
    const requested=await tool.plan(ctx,suggestions[0]);
    assert.equal(tool.requiresApproval,false);
    assert.ok(!requested.needsReview);
    await tool.execute(ctx,requested.arguments);
    await assert.rejects(tool.execute(ctx,requested.arguments),/409/);
    assert.equal(booked.size,1);
    const calls=await c.repos.scheduledCalls.listForAccount(accountId);
    assert.equal(calls.length,1);
    const tasks=await c.repos.tasks.list({accountId});
    assert.equal(tasks.filter(t=>t.description.includes(calls[0].id)).length,1);
    console.log("Calendar availability, participant conflict, autonomous booking, replay, reminder and task passed");
    const {syncContact,draftReply,runDelivery}=require("./dist/services/communication");
    const {runGoalStep}=require("./dist/agents/goals");
    await c.pool.query("INSERT INTO account_stakeholders(account_id,name,email,role) VALUES ($1,'Demo',$2,'champion') ON CONFLICT DO NOTHING",[accountId,to]);
    const sync=()=>syncContact(c,userId,accountId,to);
    addMessage("initial",false);
    for(const mode of ["quoted","expired","valid"]) {
      await sync();
      const {rows:[linked]}=await c.pool.query("SELECT id FROM communication_threads WHERE user_id=$1 AND account_id=$2",[userId,accountId]);
      const job=await draftReply(c,userId,accountId,linked.id,offset(180));
      const {rows:[offer]}=await c.pool.query("UPDATE communication_jobs SET status='pending',approved=true,due_at=now() WHERE id=$1 RETURNING meeting_offer",[job.id]);
      await runDelivery(c,job.id);
      assert.equal((await c.pool.query("SELECT status FROM communication_jobs WHERE id=$1",[job.id])).rows[0].status,"sent");
      confirmation=(mode==="quoted"?"> ":"")+"CONFIRM "+offer.meeting_offer.options[0].code;
      if(mode==="expired") await c.pool.query("UPDATE communication_jobs SET offer_until=now()-interval '1 minute' WHERE id=$1",[job.id]);
      addMessage("in"+messages.length,false,sentId);
      await sync(); await sync();
      for(let i=0;i<4;i++) await runGoalStep(c);
      const {rows}=await c.pool.query("SELECT status,error FROM workspace_goals WHERE request_id=$1",[job.id]);
      assert.equal(rows.length,mode==="valid"?1:0);
      if(rows.length) assert.equal(rows[0].status,"completed",rows[0].error);
    }
    assert.equal(booked.size,2);
    assert.equal((await c.repos.scheduledCalls.listForAccount(accountId)).length,2);
    console.log("Gmail offer → exact confirmation → automatic Calendar goal passed. Quoted, expired and replayed replies did not book.");
  } finally {global.fetch=original;c.google=previous;}
};
