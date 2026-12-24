import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { registerMcpRoutes } from "./mcp";
import type { Container } from "../../container";
import { externalConfig, externalMcp, mcpVersion } from "../../integrations/mcp-client";

const url="/api/v1/mcp",accountId=randomUUID(),userId=randomUUID();
function fixture(role="cs_manager",mode="",paused="") {
  const app=Fastify();
  const ledger=new Map<string,{digest:string;response?:unknown}>();
  const create=vi.fn(async (t:{title:string})=>({...t,id:randomUUID()}));
  const record=vi.fn();
  const proposal=vi.fn(async()=>({id:"pending-id"}));
  const c={
    config:{WEB_BASE_URL:"http://localhost:3000",NODE_ENV:"test"},
    repos:{
      settings:{get:async(key:string)=>key!=="agent.enabled."+paused},
      users:{get:async()=>({id:userId,role,enabled:true})},
      accounts:{get:async()=>({id:accountId,name:"Demo"}),all:async()=>[{id:accountId,name:"Demo",mrr:42000}]},
      scores:{allLatest:async()=>[{accountId,score:75}]},
      approvalPolicies:{resolve:async()=>mode ? {mode} : null},
      chatThreads:{create:async()=>({id:"thread"})},agentPlans:{insert:proposal},
    },
    services:{tasks:{create}},audit:{record},
    pool:{query:async(sql:string,[actor,id,value]:string[])=>{
      const key=actor+id;
      if(sql.includes("INSERT")){
        if(ledger.has(key)) return {rowCount:0};
        ledger.set(key,{digest:value});
        return {rowCount:1};
      }
      if(sql.includes("SELECT")) return {rows:[ledger.get(key)]};
      ledger.get(key)!.response=value;
      return {rowCount:1};
    }},
  } as unknown as Container;
  // Stub identity only. Role is intentionally stale on the request object.
  app.addHook("preHandler",async req=>{req.user={role:"admin",id:userId,name:"QA",email:"demo@example.test"};});
  app.setErrorHandler((err,req,reply)=>reply.code((err as Error & {httpStatus?:number}).httpStatus || 500).send());
  registerMcpRoutes(app,c);
  const rpc=async (method:string,params:Record<string,unknown>={})=>{
    const res=await app.inject({url,method:"POST",payload:{jsonrpc:"2.0",id:1,method,params}});
    expect(res.statusCode).toBe(200);
    return res.json();
  };
  const invoke=async(name:string,args:Record<string,unknown>)=>(await rpc("tools/call",{name,arguments:args})).result;
  return {app,invoke,rpc,create,record,proposal};
}

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

describe("authenticated MCP transport and dispatch",()=>{
  it("removes paused specialists from discovery and blocks direct calls",async()=>{
    const {app,rpc,invoke,create}=fixture("admin","","task_agent");
    const tools=(await rpc("tools/list")).result.tools;
    expect(tools.some((tool:{name:string})=>tool.name==="create_task")).toBe(false);
    expect(tools.some((tool:{name:string})=>tool.name==="schedule_call")).toBe(true);
    expect((await invoke("create_task",{accountId,title:"Run",requestId:randomUUID()})).isError).toBe(true);
    expect(create).not.toHaveBeenCalled();
    await app.close();
  });
  it("negotiates tools, acknowledges notifications without writes and declines an SSE-only connection",async()=>{
    const {app,rpc,create}=fixture();
    const init=await rpc("initialize",{protocolVersion:mcpVersion,clientInfo:{name:"tests",version:"1"},capabilities:{}});
    expect(init.result.capabilities).toEqual({tools:{}});
    expect((await rpc("ping")).result).toEqual({});
    expect((await rpc("unknown")).error.code).toBe(-32601);
    const note=await app.inject({method:"POST",url,payload:{jsonrpc:"2.0",method:"notifications/initialized"}});
    expect(note.statusCode).toBe(202);
    expect((await app.inject(url)).statusCode).toBe(405);
    expect((await app.inject({method:"POST",url,payload:{jsonrpc:"2.0",method:"tools/call",
      params:{name:"create_task",arguments:{accountId,requestId:randomUUID(),title:"skip"}}}})).statusCode).toBe(202);
    expect(create).not.toHaveBeenCalled();
    await app.close();
  });
  it("rejects unexpected origins and protocol headers",async()=>{
    const {app}=fixture();
    const payload={jsonrpc:"2.0",id:1,method:"ping"};
    expect((await app.inject({url,method:"POST",headers:{origin:"https://untrusted.test"},payload})).statusCode).toBe(403);
    expect((await app.inject({url,method:"POST",headers:{"mcp-protocol-version":"invalid"},payload})).statusCode).toBe(400);
    await app.close();
  });
  it("filters discovery and checks current role even if the bearer claimed admin",async()=>{
    const {app,rpc,invoke,create,record}=fixture("readonly");
    const list=(await rpc("tools/list")).result.tools;
    expect(list.some((t:{name:string})=>t.name==="schedule_call")).toBe(false);
    expect((await invoke("list_at_risk_accounts",{})).content[0].text).toContain("Demo");
    for (const name of ["create_task","not_registered","__proto__","remote_export"]) {
      expect((await invoke(name,{accountId,requestId:randomUUID(),title:"secret"})).isError).toBe(true);
    }
    expect(create).not.toHaveBeenCalled();
    expect(JSON.stringify(record.mock.calls)).not.toContain("secret");
    await app.close();
  });
  it("executes automatic writes once and refuses a conflicting replay",async()=>{
    const {app,create,invoke}=fixture();
    const args={accountId,title:"Test due date",requestId:randomUUID(),dueDate:"2028-02-29"};
    const result=await invoke("create_task",args);
    expect(result.isError).toBe(false);
    expect(await invoke("create_task",args)).toEqual(result);
    expect((await invoke("create_task",{...args,title:"changed"})).isError).toBe(true);
    expect((await invoke("create_task",{...args,dueDate:"2027-02-29"})).isError).toBe(true);
    expect((await invoke("create_task",{...args,approvedByUser:true})).isError).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    await app.close();
  });
  it.each(["always_require","block"])("respects %s without bypassing policy",async mode=>{
    const {app,create,invoke,proposal}=fixture("cs_manager",mode);
    const args={accountId,requestId:randomUUID(),title:"Policy"};
    const result=await invoke("create_task",args);
    expect(await invoke("create_task",args)).toEqual(result);
    expect(create).not.toHaveBeenCalled();
    expect(proposal).toHaveBeenCalledTimes(mode==="always_require"?1:0);
    expect(result.isError).toBe(mode==="block");
    await app.close();
  });
});

describe("external MCP client using a test transport",()=>{
  it("accepts only operator-configured destinations and exact tool names",async()=>{
    expect(externalConfig({})).toBeNull();
    for (const endpoint of ["http://remote.test","https://user:password@host","https://host/?token=123"])
      expect(()=>externalConfig({VERAKIS_MCP_ENDPOINT:endpoint,VERAKIS_MCP_READ_TOOLS:"lookup"})).toThrow();
    const mock=vi.fn();vi.stubGlobal("fetch",mock);
    const config=externalConfig({VERAKIS_MCP_ENDPOINT:"https://demo.test/mcp",VERAKIS_MCP_READ_TOOLS:"lookup"})!;
    await expect(externalMcp(config,{name:"delete",args:{}})).rejects.toThrow();
    expect(mock).not.toHaveBeenCalled();
  });
  it("performs initialize, paged discovery and text calls with session and version propagation",async()=>{
    const mock=vi.fn(async (_url:string,init:RequestInit)=>{
      const {method,id,params}=JSON.parse(String(init.body));
      const json=(result:unknown)=>Response.json({jsonrpc:"2.0",id,result},{headers:{"MCP-Session-Id":"demo-id"}});
      if(method==="initialize") return json({protocolVersion:mcpVersion,capabilities:{tools:{}}});
      expect(init.redirect).toBe("error");
      expect(init.headers).toMatchObject({"MCP-Session-Id":"demo-id","MCP-Protocol-Version":mcpVersion});
      if(method==="notifications/initialized") return new Response(null,{status:202});
      if(method==="tools/list") {
        if(!params.cursor) return json({tools:[],nextCursor:"page2"});
        return json({tools:[{name:"lookup",inputSchema:{type:"object"},annotations:{readOnlyHint:true}}]});
      }
      const result={content:[{type:"text",text:"fixture"}]};
      return new Response("data: "+JSON.stringify({jsonrpc:"2.0",id,result})+"\n\n",{headers:{"content-type":"text/event-stream"}});
    });
    vi.stubGlobal("fetch",mock);
    const r=await externalMcp({endpoint:"https://demo.test",names:new Set(["lookup"])},{name:"lookup",args:{}});
    expect(r.result?.content[0].text).toBe("fixture");
    expect(r.tools[0].name).toBe("remote_lookup");
    expect(mock).toHaveBeenCalledTimes(5);
  });
  it("keeps local discovery available when an external service fails",async()=>{
    vi.stubEnv("VERAKIS_MCP_ENDPOINT","https://demo.test");
    vi.stubEnv("VERAKIS_MCP_READ_TOOLS","lookup");
    vi.stubGlobal("fetch",vi.fn(async()=>new Response("secret",{status:503})));
    const {app,invoke}=fixture("admin");
    const catalog=(await app.inject(url+"/tools")).json();
    expect(catalog.external).toBe("unavailable");
    expect(catalog.tools.length).toBeGreaterThan(0);
    const result=await invoke("remote_lookup",{});
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain("secret");
    await app.close();
  });
});
