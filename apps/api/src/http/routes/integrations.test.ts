import Fastify from "fastify";
import {Pool} from "pg";
import {randomBytes,randomUUID} from "node:crypto";
import {it,expect,vi} from "vitest";
import {createBuiltinConnectors} from "@verakis/connectors";
import type {Container} from "../../container";
import {IntegrationRepository} from "../../repositories/integrations";
import {SignalRepository} from "../../repositories/signals";
import {AccountRepository} from "../../repositories/accounts";
import {IngestionService} from "../../services/ingestion";
import {protect,reveal,validateConnector} from "../../services/connector-settings";
import {registerIntegrationRoutes} from "./integrations";

it("protects connector settings under a workspace key and rejects unsafe destinations",()=>{
  const key=randomBytes(32).toString("hex");
  const secrets={accessToken:randomUUID()};
  const saved=protect({secrets},key);
  expect(JSON.stringify(saved)).not.toContain(secrets.accessToken);
  expect(reveal(saved,key)).toEqual({secrets});
  expect(()=>reveal(saved,randomBytes(32).toString("hex"))).toThrow();
  expect(()=>validateConnector("salesforce",{secrets:{...secrets,instanceUrl:"https://untrusted.test"}})).toThrow();
  expect(()=>validateConnector("zendesk",{secrets:{subdomain:"foreign/path",email:"test@example.test",apiToken:randomUUID()}})).toThrow();
});

it.skipIf(process.env.VERAKIS_COMM_TEST!=="1")("isolates SQL configuration, checks roles, previews CSV without writing and retries a mock sync",async()=>{
  const url=new URL(process.env.DATABASE_URL!);
  expect(["127.0.0.1","localhost"]).toContain(url.hostname);
  const pool=new Pool({connectionString:url.href,max:1});
  const app=Fastify();
  const base="/api/v1/integrations";
  const audit=vi.fn();
  const key=randomBytes(32).toString("hex");
  const token=randomUUID();
  try {
    for(const name of ["integrations","accounts","signals"])
      await pool.query("CREATE TEMP TABLE "+name+" (LIKE public."+name+" INCLUDING ALL)");
    const repo=new IntegrationRepository(pool);
    const service=new IngestionService(new AccountRepository(pool),new SignalRepository(pool),
      {recalculate:vi.fn()} as never,{publish:vi.fn()} as never);
    const context={workspaceId:randomUUID(), config:{ENCRYPTION_KEY:key},repos:{integrations:repo},connectors:createBuiltinConnectors(),
      ingestion:service,audit:{record:audit}} as unknown as Container;
    app.addHook("preHandler",async req=>{req.user={id:randomUUID(),name:"Tester",email:"user@example.test",
      role:req.headers["x-fixture"]==="viewer"?"readonly":"admin"};});
    app.setErrorHandler((_,__,reply)=>reply.code(400).send({error:true}));
    registerIntegrationRoutes(app,context);
    const file={content:"Company,Support,Revenue,Rating\nNorth,14,50,88",mapping:["account_name","zendesk_id","mrr","nps"]};
    const post=(path:string,payload:object,viewer=false)=>app.inject({method:"POST",url:base+path,payload,headers:viewer?{"x-fixture":"viewer"}:{}});
    expect((await post("/csv/upload",file,true)).statusCode).toBe(400);
    expect((await post("/csv/upload",{...file,preview:true})).json()).toMatchObject({rows:1,errorCount:0});
    expect((await post("/csv/upload",{...file,content:file.content+"\nNorth,14,invalid,18"})).statusCode).toBe(400);
    expect((await pool.query("SELECT * FROM accounts")).rowCount).toBe(0);
    expect((await post("/csv/upload",file)).json()).toMatchObject({accounts:1,signals:1});
    const created=await post("",{name:"Support",connectorId:"zendesk",settings:{secrets:{
      email:"test@example.test",subdomain:"fixture",apiToken:token}}});
    expect(created.statusCode).toBe(201);
    const id=created.json().id;
    const saved=await repo.get(id);
    expect(JSON.stringify(saved)).not.toContain(token);
    expect(saved?.settings.encrypted).toBeTruthy();
    expect(created.json().settings).toEqual({});
    expect((await app.inject({url:base})).body).not.toContain(token);
    await repo.update(id,{enabled:false});
    const sync=()=>post("/"+id+"/sync",{});
    expect((await sync()).statusCode).toBe(400);
    await repo.update(id,{enabled:true});
    await repo.update(id,{settings:protect({...reveal(saved!.settings,key),workspace:randomUUID()},key)});
    const blocked=vi.fn();
    vi.stubGlobal("fetch",blocked);
    expect((await sync()).statusCode).toBe(400);
    expect(blocked).not.toHaveBeenCalled();
    await repo.update(id,{settings:saved!.settings});
    vi.stubGlobal("fetch",vi.fn()
      .mockResolvedValueOnce(new Response(null,{status:401}))
      .mockResolvedValueOnce(Response.json({organizations:[{id:14}]}))
      .mockResolvedValueOnce(Response.json({tickets:[{status:"open"}]})));
    expect((await sync()).statusCode).toBe(400);
    expect((await repo.get(id))?.lastSyncStatus).toBe("failed");
    expect((await sync()).json()).toMatchObject({signals:1,rescored:1});
    expect((await repo.get(id))?.lastSyncStatus).toBe("success");
    expect((await pool.query("SELECT DISTINCT account_id FROM signals")).rowCount).toBe(1);
    expect(JSON.stringify(audit.mock.calls)).not.toContain(token);
  } finally {
    vi.unstubAllGlobals();
    await app.close();
    await pool.end();
  }
});
