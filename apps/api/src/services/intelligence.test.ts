import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { Pool } from "pg";
import { describe,it,expect } from "vitest";
import type { Container } from "../container";
import { registerIntelligenceRoutes } from "../http/routes/intelligence";
import { analyzeRevenue,computeHealth,exposure,healthMap,measureOutcome,weightSchema } from "./intelligence";

const weights={adoption:20,engagement:15,support:15,sentiment:15,renewal:10,billing:10,relationship:15};
const model={version:1,weights};
describe("Account intelligence",()=>{
  it("does not invent missing inputs or credit unavailable dimensions",()=>{
    expect(computeHealth({},model)).toMatchObject({score:null,coverage:0});
    expect(computeHealth({latest_csat:5, open_ticket_count:0},model)).toMatchObject({score:100,coverage:30});
    expect(computeHealth({latest_csat:1,open_ticket_count:0},model).score).toBe(50);
    expect(computeHealth({latest_csat:5,open_ticket_count:20},{version:2,
      weights:{...weights,support:10,sentiment:20}})).toMatchObject({score:67,coverage:30});
    expect(weightSchema.safeParse({...weights,billing:20}).success).toBe(false);
    expect(weightSchema.safeParse(weights).success).toBe(true);
  });
  it("counts full exposure for both amber and red accounts",()=>{
    expect([null,39,40,70,71].map(v=>exposure(99.99,v).exposedArr)).toEqual([null,0,1199.88,1199.88,1199.88]);
  });
  it("rejects disabled identities before looking up account data",async()=>{
    const c={repos:{users:{get:async()=>({enabled:false})}}} as unknown as Container;
    await expect(analyzeRevenue(c,"u","a")).rejects.toThrow();
    await expect(measureOutcome(c,"u","a")).rejects.toThrow();
  });
});

// The single connection sees only temporary tables, even across model update transactions. No customer records are read.
it.skipIf(!process.env.DATABASE_URL)("calculates health for 201 accounts, gates writes and records measured outcomes",async()=>{
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
  const uid=randomUUID(), id=randomUUID(), aid=randomUUID();
  const app=Fastify();
  try {
    await pool.query("SET search_path TO pg_temp");
    await pool.query(`CREATE TEMP TABLE users(id uuid PRIMARY KEY,name text,enabled boolean,role text);
      CREATE TEMP TABLE accounts(id uuid PRIMARY KEY,name text,mrr numeric,renewal_date date,owner_user_id uuid,updated_at timestamptz);
      CREATE TEMP TABLE signals(id serial,account_id uuid,type text,value float8,observed_at timestamptz,ingested_at timestamptz DEFAULT now());
      CREATE TEMP TABLE risk_scores(id serial,account_id uuid,score int,calculated_at timestamptz);
      CREATE TEMP TABLE workspace_progress(id uuid,account_id uuid,kind text,status text,total int,done int,created_at timestamptz);
      CREATE TEMP TABLE audit_logs(actor_type text,actor_id text,account_id uuid,action text,trigger text,inputs jsonb,outputs jsonb,approval_decision text,outcome text,timestamp timestamptz DEFAULT now());
      CREATE TEMP TABLE agent_runs(started_at timestamptz,status text);
      CREATE TEMP TABLE scheduled_calls(account_id uuid,provider text,created_at timestamptz,external_event_id text);
      CREATE TEMP TABLE outreach_drafts(account_id uuid,created_at timestamptz,status text);
      CREATE TEMP TABLE tasks(account_id uuid,status text,due_date date,updated_at timestamptz);`);
    const migration=readFileSync(resolve(__dirname,"../db/migrations/014_intelligence.sql"),"utf8");
    await pool.query(migration.replaceAll("CREATE TABLE ","CREATE TEMP TABLE "));
    await pool.query("INSERT INTO users VALUES($1,'Analyst',true,'admin')",[uid]);
    await pool.query("INSERT INTO accounts VALUES($1,'A',10,CURRENT_DATE,$2,now())",[id,uid]);
    await pool.query("INSERT INTO accounts(id,name,mrr) SELECT gen_random_uuid(),'B',100 FROM generate_series(1,200)");
    await pool.query(`INSERT INTO signals(account_id,type,value,observed_at) VALUES
      ($1,'latest_csat',1,now()-interval '1 day'),($1,'latest_csat',5,now()),($1,'overdue_days',60,now()-interval '91 days')`,[id]);
    const h=await healthMap({pool} as Container);
    expect(h.size).toBe(201);
    expect(h.get(id)).toMatchObject({score:100,coverage:15});
    await pool.query("INSERT INTO risk_scores(account_id,score,calculated_at) VALUES($1,80,now()-interval '3 days'),($1,30,now())",[id]);
    await pool.query("INSERT INTO workspace_progress VALUES($1,$2,'recovery','completed',2,2,now()-interval '1 day')",[aid,id]);
    const c={pool,repos:{users:{get:async()=>({enabled:true})},accounts:{get:async()=>({name:"A",mrr:10,ownerUserId:uid})},scores:{latest:async()=>({score:30})}}} as unknown as Container;
    const outcome=await measureOutcome(c,uid,id);
    expect(outcome).toMatchObject({measured:1,improved:1});
    let role:"readonly"|"admin"="readonly";
    app.addHook("preHandler",async req=>{req.user={id:uid,role,email:"unit@example.test",name:"Analyst"};});
    registerIntelligenceRoutes(app,c);
    const path="/api/v1/intelligence/accounts/"+id;
    const contact={name:"Demo",role:"champion",email:"test@example.test",suppressed:true};
    expect((await app.inject({method:"POST",url:path+"/stakeholders",payload:contact})).statusCode).toBeGreaterThanOrEqual(400);
    expect((await app.inject({method:"PUT",url:"/api/v1/intelligence/model",payload:model})).statusCode).toBeGreaterThanOrEqual(400);
    expect((await pool.query("SELECT * FROM account_stakeholders")).rows).toHaveLength(0);
    role="admin";
    for(const suppressed of [true,false]) {
      expect((await app.inject({method:"POST",url:path+"/stakeholders",payload:{...contact,suppressed}})).statusCode).toBe(200);
    }
    expect((await app.inject({method:"PUT",url:path+"/owner",payload:{ownerId:uid}})).statusCode).toBe(200);
    const response=await app.inject(path);
    expect(response.json()).toMatchObject({contacts:[{email:contact.email,suppressed:true}],ownerId:uid});
    expect(response.json().history).toHaveLength(5);
    expect((await app.inject("/api/v1/intelligence/overview")).json().accounts).toHaveLength(201);
    const update={method:"PUT" as const,url:"/api/v1/intelligence/model",payload:{version:1,weights:{...weights,sentiment:20,support:10}}};
    expect((await app.inject(update)).json()).toEqual({version:2});
    expect((await app.inject(update)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await app.inject(path)).json().health).toMatchObject({version:2,coverage:20});
    expect((await pool.query("SELECT * FROM audit_logs WHERE action='health.model.updated'")).rows).toHaveLength(1);
  } finally {await app.close();await pool.end();}
},15000);
