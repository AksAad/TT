import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { cancelGoal, catalogue, crews, enqueueGoal, goalInput, runGoalStep } from "../../agents/goals";

export function registerGoals(app:FastifyInstance,c:Container) {
  const path="/api/v1/verakion/goals";
  const guard={preHandler:requireRole("cs_manager")};
  app.get("/api/v1/verakion/crews",async req=>{
    const {rows:active}=await c.pool.query(`SELECT g.id,a.name,g.status,g.kind,
      g.steps->jsonb_array_length(g.handoffs)->>'agent' AS agent,
      g.steps->jsonb_array_length(g.handoffs)->>'tool' AS tool,
      g.handoffs->-1->>'agent' AS sender
      FROM workspace_goals g JOIN accounts a ON a.id=g.account_id
      WHERE g.user_id=$1 AND g.status IN ('queued','running','waiting') ORDER BY g.created_at`,[req.user!.id]);
    return {crews,active};
  });
  app.get(path,async req=>{
    const {rows:items}=await c.pool.query(`SELECT g.id,g.kind,a.name,g.account_id AS "accountId",g.status,
      g.steps,g.handoffs,g.error,g.attempt,g.created_at AS "createdAt",g.plan_id AS "planId"
      FROM workspace_goals g JOIN accounts a ON a.id=g.account_id
      WHERE g.user_id=$1 ORDER BY g.created_at DESC LIMIT 60`,[req.user!.id]);
    return {items,catalogue};
  });
  app.post(path,guard,async req=>enqueueGoal(c,req.user!.id,goalInput.parse(req.body)));
  app.post(path+"/:id/cancel",guard,async req=>cancelGoal(c,req.user!.id,z.object({id:z.string().uuid()}).parse(req.params).id));

  let active:Promise<void>|undefined;
  let closed=false;
  const timer=setInterval(()=>{
    if(active || closed) return;
    active=(async()=>{
      for(let i=0; i<12 && !closed; i++) if(!await runGoalStep(c)) break;
    })().catch(()=>app.log.error("Goal worker interrupted. Check database and job history."))
      .finally(()=>{active=undefined});
  },1100);
  timer.unref();
  app.addHook("onClose",async()=>{closed=true;clearInterval(timer);await active});
}
