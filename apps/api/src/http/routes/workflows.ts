import { Errors } from "@verakis/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../../container";
import { requireRole } from "../auth";

const path = "/api/v1/verakion/workflows";
const guard = { preHandler: requireRole("cs_manager") };

export function registerWorkflows(app: FastifyInstance, c: Container) {
  app.get(path, async () => ({
    items: (await c.pool.query(`SELECT id, account_id AS "accountId", kind, evidence, status,
      created_at AS "createdAt", total, done FROM workspace_progress ORDER BY created_at DESC`)).rows,
  }));

  app.post(path, guard, async req => {
    const {accountId, kind, requestId} = z.object({
      accountId: z.string().uuid(), kind: z.enum(["recovery","renewal"]), requestId: z.string().uuid(),
    }).parse(req.body);
    const account = await c.repos.accounts.get(accountId);
    if (!account) throw Errors.notFound("Account",accountId);
    const [score, target] = await Promise.all([
      c.repos.scores.latest(accountId), c.repos.counterfactuals.latest(accountId),
    ]);
    const risk = score ? "Risk " + Math.round(score.score) + "/100 · " + score.primaryRiskFactor : "No score yet";
    const evidence = kind === "recovery"
      ? risk + (target ? ". " + target.expectedImpact : "")
      : "Renewal " + (account.renewalDate?.slice(0,10) ?? "date unknown") + " · " + risk;
    const steps = kind === "recovery"
      ? ["Review " + (score?.primaryRiskFactor || "missing risk signals"), "Agree on a recovery target with " + (account.championName || "the account owner")]
      : ["Review renewal terms and usage", "Prepare renewal brief for " + (account.championName || "the decision maker")];
    const db = await c.pool.connect();
    try {
      await db.query("BEGIN");
      // Serialise simultaneous launches for the same account, including requests from different managers.
      await db.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE",[accountId]);
      const prior = await db.query(`SELECT id FROM workspace_progress WHERE account_id=$1 AND kind=$2
        AND (status='active' OR request_id=$3) ORDER BY created_at DESC LIMIT 1`,[accountId,kind,requestId]);
      if (prior.rowCount) {
        await db.query("COMMIT");
        return { id: prior.rows[0].id, reused: true };
      }
      const actor = req.user!.id;
      const {rows:[{id}]} = await db.query(`INSERT INTO workspace_workflows
        (account_id,actor_id,kind,evidence,request_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [accountId,actor,kind,evidence,requestId]);
      const tasks = await db.query(`INSERT INTO tasks(account_id,workflow_id,title,description,priority,due_date)
        SELECT $1,$2,title,$3,$4,CURRENT_DATE + days FROM (VALUES ($5::text,1),($6::text,3)) s(title,days) RETURNING id`,
        [accountId,id,evidence,(score?.score ?? 0)>70 ? "critical" : "high", ...steps]);
      await db.query(`INSERT INTO audit_logs(actor_type,actor_id,action,trigger,account_id,inputs,outputs,approval_decision,outcome)
        VALUES ('user',$1,'workflow.started','verakion',$2,$3,$4,'not_required','success')`,
        [actor,accountId,{kind,requestId},{id,taskIds:tasks.rows.map(t=>t.id)}]);
      await db.query("COMMIT");
      return { id, reused: false };
    } catch (err) {
      await db.query("ROLLBACK");
      throw err;
    } finally { db.release(); }
  });

  app.post(path + "/:id/cancel",guard,async req => {
    const {id} = z.object({id:z.string().uuid()}).parse(req.params);
    const result = await c.pool.query(`WITH stopped AS (
      UPDATE workspace_workflows SET canceled_at=now() WHERE id=$1 AND canceled_at IS NULL
        AND EXISTS (SELECT FROM workspace_progress p WHERE p.id=$1 AND p.status='active') RETURNING account_id
    ), closed AS (
      UPDATE tasks SET status='canceled', updated_at=now() WHERE workflow_id=$1
        AND status IN ('open','in_progress') AND EXISTS (SELECT FROM stopped) RETURNING id
    ) INSERT INTO audit_logs(actor_type,actor_id,action,trigger,account_id,inputs,outputs,approval_decision,outcome)
      SELECT 'user',$2,'workflow.canceled','verakion',account_id,jsonb_build_object('id',$1::uuid),
        jsonb_build_object('closed',(SELECT count(*) FROM closed)),'not_required','success' FROM stopped`,[id,req.user!.id]);
    return { canceled: !!result.rowCount };
  });
}
