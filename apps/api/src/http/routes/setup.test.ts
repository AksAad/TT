import { randomUUID, randomBytes } from "node:crypto";
import Fastify from "fastify";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { Container } from "../../container";
import { registerSetup } from "./setup";
import { loadGoogleClient, registerGoogleClient } from "../../services/google-config";
import { verifyPassword } from "../auth";

const token = randomUUID();
const workspaceId = randomUUID();
const config = {API_HOST:"127.0.0.1", WORKSPACE_ID:workspaceId};
const origin = "verakis://workspace";
const url = "/desktop/setup";
const create = {organization:"Northwind",name:"Owner",email:"Owner@example.test",password:randomUUID()};

describe("Desktop workspace provisioning", () => {
  it("rejects untrusted origins, missing or wrong launch tokens and invalid data", async () => {
    const app = Fastify();
    registerSetup(app,{config,workspaceId} as Container,token);
    for (const [site,credential] of [["https://example.test",token],[origin,""],[origin,randomUUID()]]) {
      const res = await app.inject({method:"POST",url,headers:{origin:site},payload:{token:credential,create}});
      expect(res.statusCode).toBe(403);
    }
    for (const invalid of [{role:"admin"},{workspaceId},{password:" " .repeat(14)},{email:"bad"},{name:" "},{password:"界".repeat(30)}]) {
      const res=await app.inject({method:"POST",url,headers:{origin},payload:{token,create:{...create,...invalid}}});
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(create.password);
    }
    await app.close();
  });
  it("never enables setup with an unbound database or public listener", async () => {
    for (const overrides of [{API_HOST:"0.0.0.0"},{WORKSPACE_ID:randomUUID()}]) {
      const app = Fastify();
      registerSetup(app,{config:{...config,...overrides},workspaceId} as Container,token);
      const res=await app.inject({method:"POST",url,headers:{origin},payload:{token,create}});
      expect(res.statusCode).toBe(404);
      await app.close();
    }
  });
  it.runIf(process.env.VERAKIS_DEMO_TEST==="1" && process.env.DATABASE_URL)("creates only one owner under concurrent submissions", async () => {
    const database = new URL(process.env.DATABASE_URL!);
    expect(["localhost","127.0.0.1"]).toContain(database.hostname);
    const schema = "setup_"+randomUUID().replaceAll("-","");
    const admin = new Pool({connectionString:database.href});
    await admin.query("CREATE SCHEMA "+schema);
    const pool = new Pool({connectionString:database.href, options:"-c search_path="+schema});
    const app = Fastify();
    try {
      expect((await pool.query("SELECT current_schema() AS s")).rows[0].s).toBe(schema);
      for (const table of ["workspace_identity","users","audit_logs","churn_definitions"]) {
        await pool.query("CREATE TABLE "+table+" (LIKE public."+table+" INCLUDING ALL)");
      }
      await pool.query("INSERT INTO workspace_identity(id) VALUES($1)",[workspaceId]);
      registerSetup(app,{config,workspaceId,pool} as Container,token);
      const provision=()=>app.inject({method:"POST",url,headers:{origin},payload:{token,create}});
      const results = await Promise.all([provision(),provision()]);
      expect(results.map(r=>r.statusCode).sort()).toEqual([201,409]);
      const state=await app.inject({method:"POST",url,headers:{origin},payload:{token}});
      expect(state.json()).toEqual({required:false});
      const users=(await pool.query("SELECT * FROM users")).rows;
      expect(users).toHaveLength(1);
      expect(users[0].role).toBe("admin");
      expect(users[0].email).toBe(create.email.toLowerCase());
      expect(await verifyPassword(create.password,users[0].password_hash)).toBe(true);
      expect((await pool.query("SELECT name FROM workspace_identity")).rows[0].name).toBe(create.organization);
      expect((await pool.query("SELECT 1 FROM churn_definitions WHERE active")).rowCount).toBe(1);
      expect((await pool.query("SELECT 1 FROM audit_logs WHERE action='workspace.initialized'")).rowCount).toBe(1);
    } finally {
      await app.close();
      await pool.end();
      await admin.query("DROP SCHEMA "+schema+" CASCADE");
      await admin.end();
    }
  });
});

it("keeps Google client secrets encrypted, workspace-bound and inaccessible to viewers", async () => {
  const app=Fastify();
  let saved:unknown;
  const config={GOOGLE_CLIENT_ID:"",GOOGLE_CLIENT_SECRET:"",ENCRYPTION_KEY:randomBytes(32).toString("hex")};
  const settings={set:async (_:string,v:unknown)=>{saved=v;},get:async()=>saved};
  const c={workspaceId,config,google:{available:()=>!!config.GOOGLE_CLIENT_SECRET},
    pool:{query:async()=>({rowCount:0})},repos:{settings},audit:{record:async()=>{}}} as unknown as Container;
  app.addHook("preHandler",async req=>{req.user={id:randomUUID(),email:"owner@example.test",name:"Owner",role:req.headers.admin?"admin":"readonly"};});
  registerGoogleClient(app,c);
  const url="/api/v1/workspace/google";
  const payload={clientId:"example.apps.googleusercontent.com",clientSecret:randomUUID()};
  const denied=await app.inject({method:"PUT",url,payload});
  expect(denied.statusCode).not.toBe(200);
  expect(saved).toBeUndefined();
  const stored=await app.inject({method:"PUT",url,payload,headers:{admin:"yes"}});
  expect(stored.statusCode).toBe(200);
  expect(stored.body).not.toContain(payload.clientSecret);
  expect(JSON.stringify(saved)).not.toContain(payload.clientSecret);
  config.GOOGLE_CLIENT_ID=config.GOOGLE_CLIENT_SECRET="";
  await expect(loadGoogleClient(c.repos.settings,c.config,randomUUID())).rejects.toThrow(/different organization/);
  await loadGoogleClient(c.repos.settings,c.config,workspaceId);
  expect(config.GOOGLE_CLIENT_SECRET).toBe(payload.clientSecret);
  await app.close();
});
