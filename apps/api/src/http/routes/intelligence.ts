import { Errors } from "@verakis/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { analyzeRevenue,computeHealth,currentModel,healthHistory,healthMap,measureOutcome,weightSchema } from "../../services/intelligence";

const prefix="/api/v1/intelligence";
const account=z.object({accountId:z.string().uuid()});
const manager={preHandler:requireRole("cs_manager")};

export function registerIntelligenceRoutes(app:FastifyInstance,c:Container) {
  app.get(prefix+"/overview",async()=>{
    const model=await currentModel(c);
    const [health,{rows:accounts},{rows:activity}]=await Promise.all([
      healthMap(c,undefined,model),c.pool.query(`SELECT a.id,a.name,a.mrr::float8 AS mrr,u.name AS owner,a.renewal_date::text AS renewal,
        s.score AS risk FROM accounts a LEFT JOIN users u ON u.id=a.owner_user_id
        LEFT JOIN LATERAL (SELECT score FROM risk_scores WHERE account_id=a.id ORDER BY calculated_at DESC,id DESC LIMIT 1) s ON true
        ORDER BY s.score DESC NULLS LAST,a.name`),
      c.pool.query(`SELECT (SELECT count(*)::int FROM tasks WHERE status IN ('open','in_progress') AND due_date<CURRENT_DATE) AS overdue,
        (SELECT count(*)::int FROM workspace_progress WHERE status='active') AS active,
        (SELECT count(*)::int FROM workspace_progress WHERE status='completed' AND kind='recovery') AS recoveries,
        (SELECT count(*)::int FROM agent_runs WHERE started_at>=now()-interval '24 hours') AS "agentRuns",
        (SELECT count(*)::int FROM agent_runs WHERE started_at>=now()-interval '24 hours' AND status='failed') AS failures`),
    ]);
    return {model,activity:activity[0],accounts:accounts.map(a=>({
      ...a,health:health.get(a.id)?.score ?? null,coverage:health.get(a.id)?.coverage ?? 0,lastSignal:health.get(a.id)?.lastSignal ?? null,
    }))};
  });

  app.put(prefix+"/model",{preHandler:requireRole("admin")},async req=>{
    const {weights,version}=z.object({version:z.number().int().positive(),weights:weightSchema}).parse(req.body);
    const db=await c.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("LOCK TABLE health_models IN SHARE ROW EXCLUSIVE MODE");
      const {rows}=await db.query(`INSERT INTO health_models(weights,created_by)
        SELECT $1,$2 WHERE (SELECT max(version) FROM health_models)=$3 RETURNING version`,[weights,req.user!.id,version]);
      if(!rows.length) throw Errors.validation("A newer model exists. Refresh and reapply your weights.");
      await db.query(`INSERT INTO audit_logs(actor_type,actor_id,action,trigger,inputs,outputs,approval_decision,outcome)
        VALUES('user',$1,'health.model.updated','manual',$2,$3,'not_required','success')`,[req.user!.id,{weights,version},rows[0]]);
      await db.query("COMMIT");
      return rows[0];
    } catch(e) {await db.query("ROLLBACK");throw e;} finally {db.release();}
  });

  app.get(prefix+"/accounts/:accountId",async req=>{
    const {accountId:id}=account.parse(req.params);
    const model=await currentModel(c);
    const [revenue,outcome,history,health,contacts,timeline,owners]=await Promise.all([
      analyzeRevenue(c,req.user!.id,id),measureOutcome(c,req.user!.id,id),healthHistory(c,id,model),healthMap(c,[id],model),
      c.pool.query("SELECT id,name,email,role,suppressed FROM account_stakeholders WHERE account_id=$1 ORDER BY role,name",[id]),
      c.pool.query(`SELECT * FROM (
        SELECT action AS event,timestamp AS at,outcome AS status FROM audit_logs WHERE account_id=$1
        UNION ALL SELECT 'risk.score',calculated_at,score::text FROM risk_scores WHERE account_id=$1
        UNION ALL SELECT 'call.'||provider,created_at,CASE WHEN external_event_id IS NULL THEN 'link' ELSE 'booked' END FROM scheduled_calls WHERE account_id=$1
        UNION ALL SELECT 'outreach',created_at,status FROM outreach_drafts WHERE account_id=$1
        UNION ALL SELECT 'task',updated_at,status FROM tasks WHERE account_id=$1
      ) activity ORDER BY at DESC LIMIT 40`,[id]),
      c.pool.query(`SELECT id,name FROM users WHERE enabled AND role<>'readonly' ORDER BY name`),
    ]);
    return {revenue,outcome,history,health:health.get(id) ?? computeHealth({},model),contacts:contacts.rows,timeline:timeline.rows,owners:owners.rows,
      ownerId:(await c.repos.accounts.get(id))?.ownerUserId ?? null};
  });

  app.put(prefix+"/accounts/:accountId/owner",manager,async req=>{
    const {accountId:id}=account.parse(req.params);
    const {ownerId}=z.object({ownerId:z.string().uuid().nullable()}).parse(req.body);
    const result=await c.pool.query(`WITH changed AS (
      UPDATE accounts SET owner_user_id=$1,updated_at=now() WHERE id=$2 AND
        ($1::uuid IS NULL OR EXISTS(SELECT FROM users WHERE id=$1 AND enabled AND role<>'readonly')) RETURNING id,owner_user_id
      ) INSERT INTO audit_logs(actor_type,actor_id,account_id,action,trigger,outputs,approval_decision,outcome)
        SELECT 'user',$3,id,'account.owner.changed','manual',jsonb_build_object('ownerId',owner_user_id),'not_required','success'
        FROM changed`,[ownerId,id,req.user!.id]);
    if(!result.rowCount) throw Errors.validation("Account or owner is unavailable.");
    return {ok:true};
  });

  app.post(prefix+"/accounts/:accountId/stakeholders",manager,async req=>{
    const {accountId:id}=account.parse(req.params);
    if(!await c.repos.accounts.get(id)) throw Errors.notFound("Account",id);
    const s=z.object({name:z.string().trim().min(1).max(120),email:z.string().trim().email().max(254).toLowerCase(),
      role:z.enum(["champion","decision_maker","contact"]),suppressed:z.boolean().default(false)}).parse(req.body);
    await c.pool.query(`WITH saved AS (
      INSERT INTO account_stakeholders(account_id,name,email,role,suppressed) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT(account_id,email) DO UPDATE SET name=excluded.name,role=excluded.role,updated_at=now(),
        suppressed=account_stakeholders.suppressed OR excluded.suppressed RETURNING id,account_id,role,suppressed
    ) INSERT INTO audit_logs(actor_type,actor_id,account_id,action,trigger,outputs,approval_decision,outcome)
       SELECT 'user',$6,account_id,'stakeholder.saved','manual',jsonb_build_object('id',id,'role',role,'suppressed',suppressed),
         'not_required','success' FROM saved`,[id,s.name,s.email,s.role,s.suppressed,req.user!.id]);
    return {ok:true};
  });
}
