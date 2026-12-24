import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { Client, type Pool } from "pg";
import { expect, it, vi } from "vitest";
import type { AgentPlugin, AgentServices, AuditSink, EventBus } from "@verakis/core";
import type { Container } from "../container";
import type { AgentRunRepository } from "../repositories/agent-runs";
import { SettingsRepository } from "../repositories/settings";
import type { UserRepository } from "../repositories/users";
import { registerAgentRoutes } from "../http/routes/agents";
import { AgentRunner } from "./runner";
import { crews } from "./goals";
import { SUBAGENT_REGISTRY } from "./subagents";
import { TOOL_REGISTRY } from "./verakion-tools";
import { agentEnabled, permissionKey, toolOwners } from "./permissions";

it("assigns each registered tool to a specialist with that scope", () => {
  expect([...toolOwners.keys()].sort()).toEqual([...TOOL_REGISTRY.keys()].sort());
  for (const [tool, id] of toolOwners) expect(SUBAGENT_REGISTRY.get(id)?.toolNames).toContain(tool);
  expect(new Set(crews.flatMap(([, , ids]) => [...ids])).size).toBe(15);
});

it.each(["manual", "event", "schedule"] as const)("stops %s runs before execution, including a pause during validation", async trigger => {
  const runs = {
    isRunning: vi.fn(async()=>false),
    start: vi.fn(async()=>({ id: "run" })),
    updateProgress: vi.fn(),
    finish: vi.fn(async()=>({status:"failed"})),
  };
  const get = vi.fn().mockResolvedValue(false);
  const agent = { manifest: { id: "drift-monitor" }, validate: vi.fn(async()=>({valid:true})),
    execute: vi.fn(), audit: vi.fn() } as unknown as AgentPlugin;
  const runner = new AgentRunner(runs as unknown as AgentRunRepository, {record:vi.fn()} as AuditSink,
    {} as AgentServices, {} as EventBus, {
      settings:{get} as unknown as SettingsRepository,
      users:{get:async()=>({enabled:true,role:"readonly"})} as unknown as UserRepository,
    });
  await expect(runner.run(agent,trigger,"test")).rejects.toThrow(/paused agent/);
  expect(runs.start).not.toHaveBeenCalled();
  get.mockResolvedValueOnce(true);
  expect((await runner.run(agent,trigger,"test")).status).toBe("failed");
  expect(runs.finish).toHaveBeenCalled();
  if(trigger==="manual"){
    get.mockResolvedValue(true);
    expect((await runner.run(agent,trigger,"test")).status).toBe("failed");
    expect(runs.finish.mock.calls.at(-1)).toContain("Manual agent run requires an active workspace manager.");
  }
  expect(agent.execute).not.toHaveBeenCalled();
});

it("rejects a paused specialist before planning and before an approved write", async()=>{
  const settings={get:vi.fn().mockResolvedValue(false)};
  const ctx={c:{repos:{settings}} as unknown as Container,userId:"user",threadId:"thread",approvedByUser:true};
  const tool=TOOL_REGISTRY.get("schedule_call")!;
  await expect(tool.plan(ctx,{})).rejects.toThrow(/paused agent/);
  await expect(tool.execute(ctx,{})).rejects.toThrow(/paused agent/);
  expect(settings.get).toHaveBeenCalledWith(permissionKey("calendar_agent"),true);
  settings.get.mockRejectedValueOnce(new Error("connection lost"));
  await expect(tool.execute(ctx,{})).rejects.toThrow("connection lost");
});

it("rechecks membership before executing a previously authorized write",async()=>{
  const users={get:vi.fn().mockResolvedValue({enabled:true,role:"readonly"})};
  const settings={get:vi.fn().mockResolvedValue(true)};
  const ctx={c:{repos:{settings,users}} as unknown as Container,userId:"user",threadId:"thread"};
  await expect(TOOL_REGISTRY.get("create_task")!.execute(ctx,{})).rejects.toThrow(/access changed/);
  users.get.mockResolvedValue({enabled:false,role:"admin"});
  await expect(TOOL_REGISTRY.get("generate_outreach")!.execute(ctx,{})).rejects.toThrow(/access changed/);
  settings.get.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(TOOL_REGISTRY.get("summarize_account")!.plan({...ctx,delegateId:"calendar_agent"},{}))
    .rejects.toThrow(/paused agent/);
});

// Pin the physical sessions even when the audit failure is injected. A pool
// would discard the failed connection and lose its temporary schema.
it.skipIf(!process.env.DATABASE_URL)("isolates overlapping actor IDs, rejects stale roles and audits policy changes atomically",async()=>{
  const user=randomUUID();
  const pools=[0,1].map(()=>new Client({connectionString:process.env.DATABASE_URL}));
  const apps=[Fastify(),Fastify()];
  const settings=pools.map(pool=>new SettingsRepository(pool as unknown as Pool));
  let role:"admin"|"cs_manager"="admin";
  const resource="/api/v1/agents/permissions";
  const change=(enabled:boolean)=>apps[0].inject({url:resource+"/calendar_agent",method:"PATCH",payload:{enabled}});
  try {
    for (const [index,pool] of pools.entries()) {
      await pool.connect();
      const workspaceId=randomUUID();
      await pool.query(`SET search_path TO pg_temp;
        CREATE TEMP TABLE users(id uuid,role text,enabled boolean);
        CREATE TEMP TABLE workspace_identity(id uuid);
        CREATE TEMP TABLE app_settings(key text primary key,value jsonb);
        CREATE TEMP TABLE audit_logs(actor_type text,actor_id text,action text,trigger text,inputs jsonb,outputs jsonb,approval_decision text,outcome text);`);
      await pool.query("INSERT INTO workspace_identity VALUES($1)",[workspaceId]);
      await pool.query("INSERT INTO users VALUES($1,'admin',true)",[user]);
      const app=apps[index];
      app.addHook("preHandler",async req=>{req.user={id:user,role,name:"Admin",email:"admin@example.test"};});
      app.setErrorHandler((err,_req,reply)=>reply.code((err as {httpStatus?:number}).httpStatus || 500).send());
      registerAgentRoutes(app,{workspaceId,pool,repos:{settings:settings[index]},agents:[]} as unknown as Container);
      expect((await app.inject(resource)).json().items).toHaveLength(15);
    }
    role="cs_manager";
    expect((await change(false)).statusCode).toBe(403);
    role="admin";
    expect((await change(false)).statusCode).toBe(200);
    expect(await agentEnabled(settings[0],"calendar_agent")).toBe(false);
    expect(await agentEnabled(settings[1],"calendar_agent")).toBe(true);
    const paused = (await apps[0].inject(resource)).json().items.filter((item:{enabled:boolean})=>!item.enabled);
    expect(paused).toEqual([expect.objectContaining({id:"calendar_agent",tools:["schedule_call"]})]);
    expect((await pools[0].query("SELECT outputs FROM audit_logs")).rows).toEqual([{outputs:{enabled:false}}]);
    expect((await pools[1].query("SELECT * FROM audit_logs")).rows).toHaveLength(0);
    await pools[0].query("UPDATE users SET enabled=false");
    expect((await change(true)).statusCode).toBe(403);
    await pools[0].query("UPDATE users SET enabled=true; ALTER TABLE audit_logs ADD CONSTRAINT no_writes CHECK(false) NOT VALID");
    expect((await change(true)).statusCode).toBe(500);
    expect(await agentEnabled(settings[0],"calendar_agent")).toBe(false);
    await pools[0].query("UPDATE workspace_identity SET id=$1",[randomUUID()]);
    expect((await change(true)).statusCode).toBe(403);
  } finally {
    await Promise.all(apps.map(app=>app.close()));
    await Promise.all(pools.map(pool=>pool.end()));
  }
});
