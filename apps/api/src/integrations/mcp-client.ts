import { z } from "zod";

export const mcpVersion = "2025-06-18";
export const versions = [mcpVersion, "2025-03-26"];
type Config = { endpoint:string; names:Set<string>; key?:string };

// Neither tool descriptions nor a model can authorize a new destination.
export function externalConfig(env:NodeJS.ProcessEnv = process.env):Config | null {
  if (!env.VERAKIS_MCP_ENDPOINT) return null;
  const url = new URL(env.VERAKIS_MCP_ENDPOINT);
  const names = new Set((env.VERAKIS_MCP_READ_TOOLS || "").split(",").map(s=>s.trim()).filter(Boolean));
  const loopback = ["127.0.0.1","[::1]"].includes(url.hostname) && url.protocol==="http:";
  if ((!loopback && url.protocol!=="https:") || url.username || url.password || url.search || url.hash ||
      !names.size || [...names].some(name=>!/^[A-Za-z0-9_.-]{1,100}$/.test(name))) throw Error("Invalid MCP configuration");
  return {endpoint:url.href,names,key:env.VERAKIS_MCP_TOKEN};
}

const tool = z.object({
  name:z.string(),description:z.string().max(2048).optional(),
  inputSchema:z.object({type:z.literal("object")}).passthrough(),
  annotations:z.object({readOnlyHint:z.boolean().optional(),destructiveHint:z.boolean().optional()}).optional(),
});
const page = z.object({tools:z.array(tool),nextCursor:z.string().optional()});
const payload = z.object({
  content:z.array(z.object({type:z.literal("text"),text:z.string()})).min(1),
  isError:z.boolean().optional(),
});
const failure=()=>new Error("MCP upstream unavailable or invalid");

// Bounded JSON or the matching response from Streamable HTTP SSE.
async function responseFor(res:Response,id:number) {
  const type=res.headers.get("content-type")?.split(";")[0].trim();
  const reader=res.body?.getReader();
  if(!reader) throw failure();
  const frame=z.object({jsonrpc:z.literal("2.0"),id:z.literal(id),result:z.record(z.unknown())});
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let data="",size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      size+=value?.byteLength ?? 0;
      if(size>524288) throw failure();
      data+=decoder.decode(value,{stream:!done});
      if(type==="application/json") {
        if(done) return frame.parse(JSON.parse(data)).result;
        continue;
      }
      if(type!=="text/event-stream") throw failure();
      const blocks=data.split(/\r?\n\r?\n/);
      data=blocks.pop()!;
      for(const block of blocks){
        const text=block.split(/\r?\n/).filter(s=>s.startsWith("data:")).map(s=>s.slice(5).trimStart()).join("\n");
        if(!text) continue;
        const event=JSON.parse(text);
        if(event.id===id && !event.method) return frame.parse(event).result;
      }
      if(done) throw failure();
    }
  } finally { await reader.cancel().catch(()=>undefined); }
}

export async function externalMcp(config:Config, call?:{name:string;args:Record<string,unknown>}) {
  if(call && !config.names.has(call.name)) throw Error("MCP tool not permitted");
  const signal=AbortSignal.timeout(10000);
  const headers:Record<string,string>={Accept:"application/json, text/event-stream","Content-Type":"application/json"};
  if(config.key) headers.Authorization="Bearer "+config.key;
  let seq=0;
  async function rpc(method:string,params:unknown={}) {
    const notify=method==="notifications/initialized";
    const id=notify ? undefined : ++seq;
    const res=await fetch(config.endpoint,{method:"POST",redirect:"error",signal,headers:{...headers},
      body:JSON.stringify({jsonrpc:"2.0",id,method,params})});
    if(!res.ok || notify) {
      await res.body?.cancel();
      if(!res.ok) throw failure();
      return {};
    }
    if(method==="initialize" && res.headers.has("mcp-session-id"))
      headers["MCP-Session-Id"]=res.headers.get("mcp-session-id")!;
    const result=await responseFor(res,id!);
    if(config.key && JSON.stringify(result).includes(config.key)) throw failure();
    return result;
  }
  const init=await rpc("initialize",{protocolVersion:mcpVersion,capabilities:{},clientInfo:{name:"Verakis",version:"1.0.0"}});
  const negotiated=z.object({protocolVersion:z.string(),capabilities:z.object({tools:z.object({})})}).parse(init);
  if(!versions.includes(negotiated.protocolVersion)) throw failure();
  headers["MCP-Protocol-Version"]=negotiated.protocolVersion;
  await rpc("notifications/initialized");
  const found=new Map<string,z.infer<typeof tool>>();
  let cursor:string|undefined;
  for(let batch=0;batch<8;batch++) {
    const result=page.parse(await rpc("tools/list",{cursor}));
    for(const item of result.tools) {
      if(!config.names.has(item.name)) continue;
      if(found.has(item.name) || !item.annotations?.readOnlyHint || item.annotations.destructiveHint) throw failure();
      found.set(item.name,item);
    }
    cursor=result.nextCursor;
    if(!cursor) break;
  }
  if(cursor) throw failure();
  const tools=[...found.values()].map(item=>({name:"remote_"+item.name,description:item.description ?? item.name,
    inputSchema:item.inputSchema,annotations:{readOnlyHint:true},source:"external"}));
  if(!call) return {tools};
  if(!found.has(call.name)) throw failure();
  const result=payload.parse(await rpc("tools/call",{name:call.name,arguments:call.args}));
  if(result.isError) throw failure();
  return {tools,result};
}
