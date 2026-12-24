import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { Errors } from "@verakis/core";
import { TOOL_REGISTRY } from "../../agents/verakion-tools";
import { agentEnabled, toolOwners } from "../../agents/permissions";
import type { Container } from "../../container";
import { externalConfig, externalMcp, mcpVersion, versions } from "../../integrations/mcp-client";

const endpoint="/api/v1/mcp";
const frame=z.object({
  id:z.union([z.number().int(),z.string().min(1).max(128)]).optional(),
  jsonrpc:z.literal("2.0"),method:z.string(),params:z.record(z.unknown()).optional(),
});
const invocation=z.object({name:z.string().min(1).max(110),arguments:z.record(z.unknown()).default({})});
const result=(text:string,isError=false)=>({content:[{type:"text",text}],isError});
const uuid=z.string().uuid();
const read={accountId:uuid};
const write={...read,requestId:uuid};
const contracts=new Map<string,z.ZodTypeAny>([
  ["list_at_risk_accounts",z.object({}).strict()],
  ["summarize_account",z.object({...read,accountName:z.string().trim().min(1).max(150)}).partial().strict()
    .refine(a=>!!a.accountId!==!!a.accountName)],
  ["query_audit",z.object({...read,action:z.string().max(128)}).partial().strict()],
  ["probe_connector_health",z.object({}).strict()],
  ["analyze_thread",z.object(read).strict()],
  ["analyze_revenue",z.object(read).strict()],
  ["measure_outcome",z.object(read).strict()],
  ["coordinate_follow_up",z.object(write).strict()],
  ["create_task",z.object({...write,title:z.string().trim().min(1).max(250),
    priority:z.enum(["low","medium","high","critical"]).optional(),dueDate:z.string().date().optional(),
    description:z.string().max(2000).optional()}).strict()],
  ["generate_outreach",z.object(write).strict()],
  ["schedule_call",z.object({...write,startTime:z.string().datetime({offset:true}),
    endTime:z.string().datetime({offset:true}).optional(),attendees:z.array(z.string().email()).max(49).optional(),
    agenda:z.string().max(2000).optional()}).strict()],
]);
const writes=new Set(["create_task","generate_outreach","schedule_call","coordinate_follow_up"]);
const canWrite=(role:string)=>["admin","cs_manager","cs_leadership","revops"].includes(role);
const permitted=(name:string,role:string)=>contracts.has(name) && TOOL_REGISTRY.has(name) &&
  (canWrite(role) || (!writes.has(name) && !["query_audit","probe_connector_health"].includes(name)));

function schema(name:string) {
  const properties:Record<string,unknown>={};
  const required:string[]=[];
  if (!["list_at_risk_accounts","probe_connector_health"].includes(name)) {
    properties.accountId={type:"string",format:"uuid"};
    if (name==="summarize_account") properties.accountName={type:"string"};
    else if (name==="query_audit") properties.action={type:"string"};
    else required.push("accountId");
  }
  if(writes.has(name)){
    properties.requestId={type:"string",format:"uuid",description:"Use one stable UUID for retries of the same operation."};
    required.push("requestId");
  }
  if(name==="create_task") {
    required.push("title");
    Object.assign(properties,{title:{type:"string"},priority:{enum:["low","medium","high","critical"]},
      dueDate:{type:"string",format:"date"},description:{type:"string"}});
  }
  if(name==="schedule_call"){
    required.push("startTime");
    Object.assign(properties,{startTime:{type:"string",format:"date-time"},endTime:{type:"string",format:"date-time"},
      attendees:{type:"array",items:{type:"string",format:"email"},maxItems:49},agenda:{type:"string"}});
  }
  const oneOf=name==="summarize_account" ? [{required:["accountId"]},{required:["accountName"]}] : undefined;
  return {type:"object",properties,required,oneOf,additionalProperties:false};
}

async function catalogue(c:Container,role:string) {
  const owners = [...new Set(toolOwners.values())];
  const allowed = new Set(await Promise.all(owners.map(async id => await agentEnabled(c.repos.settings,id) ? id : null)));
  const local=[...contracts.keys()].filter(name=>permitted(name,role) && allowed.has(toolOwners.get(name)!)).map(name=>({
    name,description:TOOL_REGISTRY.get(name)!.description,inputSchema:schema(name),
    annotations:{readOnlyHint:!writes.has(name)},source:"verakis",
  }));
  if(role==="admin") {
    try {
      const upstream=externalConfig();
      if(upstream) return {tools:[...local,...(await externalMcp(upstream)).tools],external:"ready"};
    } catch {return {tools:local,external:"unavailable"};}
  }
  return {tools:local,external:"disabled"};
}

async function callTool(c:Container,userId:string,role:string,name:string,raw:Record<string,unknown>) {
  const remote=name.startsWith("remote_") && role==="admin";
  const local=permitted(name,role);
  const started=Date.now();
  let accountId:string|null=null;
  let requestId:string|undefined;
  let claimed=false;
  let state="denied";
  let response=result("Tool unavailable or not permitted.",true);
  const audit=async (outcome:"success"|"failure")=> c.audit.record({
    actorType:"user",actorId:userId,accountId,action:"mcp."+(local ? name : remote ? "external_read" : "denied"),
    trigger:"mcp",inputs:{requestId},outputs:{state,durationMs:Date.now()-started},
    approvalDecision:"not_required",outcome,
  });

  async function execute() {
    if(remote) {
      const config=externalConfig();
      if(!config) return response;
      const remoteResult=await externalMcp(config,{name:name.slice(7),args:raw});
      if(!remoteResult.result) throw Error("Invalid tool response");
      state="remote_read";
      return result(remoteResult.result.content.map(block=>block.text).join("\n"));
    }
    if(!local || !await agentEnabled(c.repos.settings,toolOwners.get(name)!)) return response;
    const parsed=contracts.get(name)!.safeParse(raw);
    if(!parsed.success) {
      state="invalid";
      return result("Invalid tool arguments. Check tools/list for the input schema.",true);
    }
    const args=parsed.data as Record<string,unknown>;
    accountId=(args.accountId as string|undefined) ?? null;
    if(accountId && !await c.repos.accounts.get(accountId)) {
      accountId=null;
      return result("Account unavailable.",true);
    }
    const tool=TOOL_REGISTRY.get(name)!;
    const ctx={c,userId,threadId:randomUUID()};
    if(!writes.has(name)) {
      state="read";
      return result((await tool.plan(ctx,args)).preview);
    }

    // Claim before execution. An interrupted write must be reconciled, never replayed blindly.
    requestId=String(args.requestId);
    delete args.requestId;
    const digest=createHash("sha256").update(JSON.stringify([name,Object.entries(args).sort(([a],[b])=>a.localeCompare(b))])).digest("hex");
    const inserted=await c.pool.query(
      "INSERT INTO mcp_requests (actor_id,request_id,digest) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
      [userId,requestId,digest]);
    if(!inserted.rowCount) {
      const {rows:[prior]}=await c.pool.query(
        "SELECT digest,response FROM mcp_requests WHERE actor_id=$1 AND request_id=$2",[userId,requestId]);
      state="replay";
      if(prior?.digest!==digest) return result("Request ID already used for different inputs.",true);
      return prior.response ?? result("Request already claimed. Check the audit history before retrying.",true);
    }
    claimed=true;
    const plan=await tool.plan(ctx,args);
    if(plan.arguments.accountId!==accountId) throw Error("Mismatched account");
    if(tool.requiresApproval || plan.needsReview) {
      const thread=await c.repos.chatThreads.create(userId,"MCP · "+name);
      const pending=await c.repos.agentPlans.insert({
        threadId:thread.id,userId,toolName:name,arguments:plan.arguments,
        preview:plan.preview,rationale:plan.rationale,confidence:plan.confidence,
        supporting:plan.supporting,expectedImpact:plan.expectedImpact ?? null,
      });
      state="pending";
      return result(JSON.stringify({status:"pending",planId:pending.id}));
    }
    const current=await c.repos.users.get(userId);
    if(!current?.enabled || !canWrite(current.role)) throw Error("Role changed");
    state="executing";
    const output=await tool.execute(ctx,plan.arguments);
    state=output.provider==="teams_deeplink" ? "link_prepared" : "completed";
    return result(JSON.stringify({status:state,output}));
  }

  try {response=await execute();}
  catch {
    state="failed";
    response=result("Tool could not run. Check the account, policy, availability and connection status.",true);
  }
  if(claimed) await c.pool.query(
    "UPDATE mcp_requests SET response=$3,finished_at=now() WHERE actor_id=$1 AND request_id=$2",
    [userId,requestId,response]);
  await audit(response.isError ? "failure" : "success");
  return response;
}

export function registerMcpRoutes(app:FastifyInstance,c:Container):void {
  const origins=new Set([new URL(c.config.WEB_BASE_URL).origin,"verakis://workspace",
    ...(c.config.NODE_ENV==="production" ? [] : ["http://127.0.0.1:3100","http://localhost:3100"])]);
  async function actor(req:FastifyRequest) {
    if(req.headers.origin && !origins.has(req.headers.origin)) throw Errors.forbidden("access MCP from this origin");
    const user=req.user && await c.repos.users.get(req.user.id);
    if(!user?.enabled || !(canWrite(user.role) || user.role==="readonly")) throw Errors.unauthorized();
    return user;
  }
  app.get(endpoint+"/tools",async req=>catalogue(c,(await actor(req)).role));
  app.get(endpoint,async(req,reply)=>{
    await actor(req);
    return reply.header("Allow","POST").code(405).send();
  });
  app.post(endpoint,{bodyLimit:65536},async(req,reply)=>{
    const user=await actor(req);
    const version=req.headers["mcp-protocol-version"];
    if(version && !versions.includes(String(version))) return reply.code(400).send();
    const parsed=frame.safeParse(req.body);
    const id=parsed.success ? parsed.data.id : null;
    const error=(code:number,message:string)=>({jsonrpc:"2.0",id,error:{code,message}});
    const ok=(result:unknown)=>({jsonrpc:"2.0",id,result});
    if(!parsed.success) return error(-32600,"Invalid request");
    const {method,params}=parsed.data;
    if(id===undefined) return reply.code(202).send();
    try {
      if(method==="initialize") {
        const requested=String(params?.protocolVersion);
        return ok({protocolVersion:versions.includes(requested) ? requested : mcpVersion,
          capabilities:{tools:{}},serverInfo:{name:"Verakis",version:"1.0.0"}});
      }
      if(method==="ping") return ok({});
      if(method==="tools/list") {
        const {tools}=await catalogue(c,user.role);
        return ok({tools:tools.map(({source,...entry})=>entry)});
      }
      if(method==="tools/call") {
        const input=invocation.safeParse(params);
        if(!input.success) return error(-32602,"Invalid parameters");
        return ok(await callTool(c,user.id,user.role,input.data.name,input.data.arguments));
      }
      return error(-32601,"Method not found");
    } catch {return error(-32603,"MCP request failed. Check audit history before retrying.");}
  });
}
