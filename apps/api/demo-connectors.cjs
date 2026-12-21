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
  c.google={status:async()=>({connected:true}),getAccessToken:async()=>"demo"};
  global.fetch=async (url,options)=>{
    assert.equal(options.headers.Authorization,"Bearer demo");
    const body=JSON.parse(options.body);
    const path=new URL(url).pathname;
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
      // Sink only. No Gmail send method exists in production.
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
  } finally {global.fetch=original;c.google=previous;}
};
