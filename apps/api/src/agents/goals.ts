import type { PoolClient } from "pg";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../container";
import { SUBAGENT_REGISTRY } from "./subagents";
import { agentEnabled } from "./permissions";
import { TOOL_REGISTRY, readOnlyTools, type ToolExecutionResult, type PlanProposal } from "./verakion-tools";

export const crews = [
  ["Portfolio","Rank revenue exposure and compare segments",["morning-briefing","segment-health"]],
  ["Monitoring","Detect signal changes and escalate anomalies",["drift-monitor","anomaly-escalation"]],
  ["Account intelligence","Review signals and prepare QBRs",["account_intel_agent","qbr-prep"]],
  ["Recovery","Prepare save plans and follow-ups",["save-playbook","task_agent"]],
  ["Outreach","Prepare customer drafts",["outreach_agent"]],
  ["Scheduling","Check availability and book requested calls",["calendar_agent"]],
  ["Connectivity","Inspect connector health",["connector_health_agent"]],
  ["Communication","Associate email threads and adjust follow-ups",["thread_analyst","follow_up_coordinator"]],
  ["Revenue","Analyse revenue and renewals",["revenue_analyst"]],
  ["Outcomes","Compare interventions with later scores",["outcome_measurement"]],
] as const;

type Step={phase:string;agent:string;tool:string};
type Receipt=Step & {from:string;summary:string;at:string;planId?:string;link?:string};
function step(phase:string,agent:string,tool:string):Step {
  if(!SUBAGENT_REGISTRY.get(agent)?.toolNames.includes(tool) || !TOOL_REGISTRY.has(tool))
    throw new Error("Invalid goal delegation to "+agent);
  return {phase,agent,tool};
}

const context=step("Intelligence","account_intel_agent","summarize_account");
const diagnosis=[
  context, step("Diagnosis","revenue_analyst","analyze_revenue"),
  step("Diagnosis","thread_analyst","analyze_thread")
];
const outcome=step("Measurement","outcome_measurement","measure_outcome");
export const catalogue={
  review:[...diagnosis,outcome],
  recovery:[...diagnosis,step("Strategy","outreach_agent","generate_outreach"),
    step("Execution","task_agent","create_task"),
    step("Execution","follow_up_coordinator","coordinate_follow_up"),outcome],
  booking:[context,step("Diagnosis","connector_health_agent","probe_connector_health"),
    step("Execution","calendar_agent","schedule_call")]
};
const ids={requestId:z.string().uuid(),accountId:z.string().uuid()};
export const goalInput=z.discriminatedUnion("kind",[
  z.object({...ids,kind:z.enum(["review","recovery"])}).strict(),
  z.object({...ids,kind:z.literal("booking"),startTime:z.string().datetime({offset:true}),
    attendees:z.array(z.string().email()).max(25).default([])}).strict()
]);
// The mail worker alone supplies this reference. Public requests use the strict schema.
type Input=z.infer<typeof goalInput> & {confirmedMailJobId?:string};
type Goal={id:string;user_id:string;account_id:string;session_version:number;thread_id:string;
  steps:Step[]; handoffs:Receipt[]; status:string; lease:string; kind:Input["kind"]; parameters:Input;
  plan_id:string|null; attempt:number; error:string|null};

async function transaction<T>(c:Container,fn:(db:PoolClient)=>Promise<T>) {
  const db=await c.pool.connect();
  try {
    await db.query("BEGIN");
    const result=await fn(db);
    await db.query("COMMIT");
    return result;
  } catch(e) {await db.query("ROLLBACK"); throw e}
  finally {db.release()}
}

async function audit(db:PoolClient,g:Goal,status:string,detail:object={}) {
  await db.query(`INSERT INTO audit_logs(actor_type,actor_id,action,trigger,account_id,inputs,outputs,approval_decision,outcome)
    VALUES ('user',$1,$2,'goal',$3,$4,$5,$6,$7)`,[g.user_id,"goal."+status,g.account_id,
    {goalId:g.id,kind:g.kind},detail,status==="rejected"?"rejected":status==="waiting"?null:"not_required",
    status==="failed"?"failure":"success"]);
}

export function enqueueGoal(c:Container,userId:string,input:Input,existingThread?:string) {
  return transaction(c,async db=>{
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",[userId]);
    const {rows:[prior]}=await db.query<Goal & {same:boolean}>(
      "SELECT *,parameters=$3::jsonb AS same FROM workspace_goals WHERE user_id=$1 AND request_id=$2",[userId,input.requestId,input]);
    if(prior) {
      if(!prior.same) throw Errors.validation("Request ID was used for a different goal.");
      return {id:prior.id,status:prior.status};
    }
    const {rows:[account]}=await db.query("SELECT name FROM accounts WHERE id=$1",[input.accountId]);
    if(!account) throw Errors.notFound("Account",input.accountId);
    if(input.kind==="booking" && Date.parse(input.startTime)<=Date.now()) throw Errors.validation("Choose a future time.");
    const {rows:[actor]}=await db.query("SELECT session_version FROM users WHERE id=$1 AND enabled AND role<>'readonly'",[userId]);
    if(!actor) throw Errors.forbidden("run goals");
    const thread=existingThread ?? (await db.query("INSERT INTO chat_threads(user_id,title,archived) VALUES($1,$2,true) RETURNING id",
      [userId,account.name+" · "+input.kind])).rows[0].id;
    const {rows:[g]}=await db.query<Goal>(`INSERT INTO workspace_goals(user_id,session_version,account_id,thread_id,request_id,kind,parameters,steps)
      SELECT $1,$2,$3,id,$5,$6,$7,$8 FROM chat_threads WHERE id=$4 AND user_id=$1 RETURNING *`,
      [userId,actor.session_version,input.accountId,thread,input.requestId,input.kind,input,JSON.stringify(catalogue[input.kind])]);
    if(!g) throw Errors.forbidden("use this conversation");
    await audit(db,g,"queued");
    return {id:g.id,status:g.status};
  });
}

export async function cancelGoal(c:Container,userId:string,id:string) {
  return transaction(c,async db=>{
    const {rows:[g]}=await db.query<Goal>(`UPDATE workspace_goals SET status='canceled',updated_at=now()
      WHERE id=$1 AND user_id=$2 AND status IN ('queued','waiting') RETURNING *`,[id,userId]);
    if(!g) throw Errors.validation("Goal has already advanced. Refresh its history.");
    if(g.plan_id) {
      const r=await db.query("UPDATE agent_plans SET status='cancelled',decided_at=now(),decided_by=$2 WHERE id=$1 AND status='proposed'",[g.plan_id,userId]);
      if(!r.rowCount) throw Errors.validation("Decision already recorded.");
    }
    await audit(db,g,"canceled");
    return {status:g.status};
  });
}

const current=(g:Goal)=>g.steps[g.handoffs.length];
async function owned(db:PoolClient,g:Goal) {
  const r=await db.query("SELECT id FROM workspace_goals WHERE id=$1 AND lease=$2 AND status='running' FOR UPDATE",[g.id,g.lease]);
  if(!r.rowCount) throw new Error("Lease expired.");
}

async function finish(db:PoolClient,g:Goal,status:string,summary:string,result?:ToolExecutionResult) {
  const s=current(g);
  const from=g.handoffs.at(-1)?.agent ?? "Verakion";
  const receipt:Receipt={...s,from,at:new Date().toISOString(),summary:summary.slice(0,1200),
    planId:g.plan_id ?? undefined,link:result?.links?.event ?? undefined};
  const advance=["completed","prepared","queued"].includes(status);
  await db.query(`UPDATE workspace_goals SET status=$2,lease=NULL,updated_at=now(),ready_at=now(),
    handoffs=handoffs || $3::jsonb, attempt=0,plan_id=NULL,error=$4 WHERE id=$1`,
    [g.id,status,JSON.stringify(advance?[receipt]:[]),advance?null:summary]);
  await db.query(`INSERT INTO execution_trace_steps(run_id,thread_id,user_id,seq,kind,subagent,tool_name,summary,detail)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[g.id,g.thread_id,g.user_id,g.handoffs.length,
    !advance?"error":result?"execution_result":"tool_result",s.agent,s.tool,receipt.summary,{from,phase:s.phase,planId:g.plan_id}]);
  await audit(db,g,status,{from,to:s.agent,tool:s.tool,planId:g.plan_id});
}

function success(db:PoolClient,g:Goal,preview:string,r?:ToolExecutionResult) {
  const prepared=r?.provider==="teams_deeplink";
  const summary=prepared?"Teams link prepared. No invitation was sent.":
    r?.provider==="google"?"Google Calendar event booked. Meeting brief · "+
      g.handoffs[0]?.summary.slice(0,380)+"\nReview adoption, agree on the next action and record the owner.":
    r?.threads!==undefined?String(r.threads)+" threads · "+r.created+" reminders created · "+r.canceled+" canceled":
    r?.taskId?"Created task · "+r.title:r?.outreachId?"Draft saved · "+r.subject:String(r?.summary ?? preview);
  return finish(db,g,prepared?"prepared":g.handoffs.length+1===g.steps.length?"completed":"queued",summary,r);
}

export function nextAction(read:boolean,attempt:number) {
  return read && attempt<3 ? "retry" : "failed";
}

async function failure(db:PoolClient,g:Goal,message:string) {
  if(nextAction(readOnlyTools().has(current(g).tool),g.attempt)==="retry") {
    await db.query(`UPDATE workspace_goals SET status='queued',lease=NULL,updated_at=now(),
      ready_at=now()+attempt*interval '2 seconds',error=$2 WHERE id=$1`,[g.id,message]);
    await audit(db,g,"retry",{attempt:g.attempt});
    return;
  }
  if(g.plan_id) {
    const r=await db.query("UPDATE agent_plans SET status='failed',decision_reason=$2 WHERE id=$1 AND status='executing'",[g.plan_id,message]);
    if(r.rowCount) await db.query("INSERT INTO agent_executions(plan_id,status,error) VALUES($1,'failed',$2)",[g.plan_id,message]);
  }
  await finish(db,g,"failed",message);
}

async function claim(c:Container) {
  return transaction(c,async db=>{
    const {rows:[g]}=await db.query<Goal>(`SELECT g.* FROM workspace_goals g
      LEFT JOIN agent_plans p ON p.id=g.plan_id
      WHERE (g.status IN ('queued','running') AND ready_at<=now())
        OR (g.status='waiting' AND p.status IN ('rejected','failed','executed','cancelled','blocked')
          AND (p.status<>'executed' OR EXISTS (SELECT 1 FROM agent_executions WHERE plan_id=p.id)))
      ORDER BY ready_at LIMIT 1 FOR UPDATE OF g SKIP LOCKED`);
    if(!g) return;
    if(g.status==="waiting") {
      const {rows:[p]}=await db.query(`SELECT p.status,e.result FROM agent_plans p LEFT JOIN agent_executions e ON p.id=e.plan_id
        WHERE p.id=$1 AND p.user_id=$2`,[g.plan_id,g.user_id]);
      if(p.status==="executed") await success(db,g,"Approved action completed.",p.result);
      else await finish(db,g,p.status==="rejected"?"rejected":"failed","Plan "+p.status);
      return;
    }
    if(g.status==="running") {
      await failure(db,g,"Step interrupted. Check recorded activity before starting again.");
      return;
    }
    return (await db.query<Goal>(`UPDATE workspace_goals SET status='running',lease=gen_random_uuid(),
      ready_at=now()+interval '5 minutes',attempt=attempt+1,updated_at=now(),error=NULL WHERE id=$1 RETURNING *`,[g.id])).rows[0];
  });
}

async function reserve(c:Container,g:Goal,p:PlanProposal,review:boolean) {
  return transaction(c,async db=>{
    await owned(db,g);
    const {rows:[plan]}=await db.query(`INSERT INTO agent_plans
      (thread_id,user_id,tool_name,arguments,preview,rationale,supporting,expected_impact,status,confidence)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,0) RETURNING id`,
      [g.thread_id,g.user_id,current(g).tool,p.arguments,p.preview,p.rationale,JSON.stringify(p.supporting),p.expectedImpact,review?"proposed":"executing"]);
    await db.query(`UPDATE workspace_goals SET plan_id=$2,status=$3,updated_at=now() WHERE id=$1`,[g.id,plan.id,review?"waiting":"running"]);
    if(review) await audit(db,g,"waiting",{planId:plan.id});
    return plan.id as string;
  });
}

export async function runGoalStep(c:Container) {
  const g=await claim(c);
  if(!g) return false;
  const s=current(g);
  try {
    const actor=await c.repos.users.get(g.user_id);
    if(!actor?.enabled || actor.role==="readonly" || actor.sessionVersion!==g.session_version)
      return transaction(c,async db=>{
        await owned(db,g);
        await finish(db,g,"failed","Membership changed. Start a new goal if authorized.");
        return true;
      });
    if (!await agentEnabled(c.repos.settings, s.agent))
      return transaction(c,async db=>{
        await owned(db,g);
        await finish(db,g,"failed","Specialist paused by the workspace administrator. Review activity before restarting.");
        return true;
      });
    const tool=TOOL_REGISTRY.get(s.tool);
    if(!tool || !SUBAGENT_REGISTRY.get(s.agent)?.toolNames.includes(tool.name)) throw new Error("Unavailable specialist");
    const ctx={c,userId:g.user_id,threadId:g.thread_id};
    const args:Record<string,unknown>={accountId:g.account_id};
    if(s.tool==="create_task") {
      const risk=await c.repos.scores.latest(g.account_id);
      const account=await c.repos.accounts.get(g.account_id);
      args.title=("Review recovery draft for "+account?.name).slice(0,250);
      args.priority=risk && risk.score>=71?"high":"medium";
      // Never copy a private mailbox subject to a workspace-visible task.
      args.description=g.handoffs.map(h=>h.phase+" · "+
        (h.tool==="analyze_thread"?"Review the linked conversation privately.":h.summary.slice(0,300))).join("\n");
    }
    if(s.tool==="schedule_call" && g.parameters.kind==="booking") {
      args.startTime=g.parameters.startTime;
      args.attendees=g.parameters.attendees;
    }
    const p=await tool.plan(ctx,args);
    if(s.tool==="schedule_call" && g.parameters.confirmedMailJobId)
      p.arguments.confirmedMailJobId=g.parameters.confirmedMailJobId;
    if(readOnlyTools().has(s.tool)) {
      if(s.tool==="summarize_account") {
        const previous=await c.pool.query(`SELECT kind,updated_at FROM workspace_goals
          WHERE user_id=$1 AND account_id=$2 AND status='completed' AND id<>$3 ORDER BY updated_at DESC LIMIT 1`,
          [g.user_id,g.account_id,g.id]);
        const last=previous.rows[0];
        if(last) p.preview="Last completed "+last.kind+" · "+last.updated_at.toISOString().slice(0,10)+"\n"+p.preview;
      }
      await transaction(c,async db=>{await owned(db,g);await success(db,g,p.preview)});
      return true;
    }
    const review=tool.requiresApproval || !!p.needsReview;
    g.plan_id=await reserve(c,g,p,review);
    if(review) return true;
    const result=await tool.execute(ctx,p.arguments);
    await transaction(c,async db=>{
      await owned(db,g);
      await db.query("UPDATE agent_plans SET status='autonomous',decided_at=now(),decided_by=$2 WHERE id=$1",[g.plan_id,g.user_id]);
      await db.query("INSERT INTO agent_executions(plan_id,status,result) VALUES($1,'executed',$2)",[g.plan_id,result]);
      await success(db,g,p.preview,result);
    });
  } catch(e) {
    const msg=e instanceof Error && /blocked by policy|conflict|not available|already busy|no longer available/i.test(e.message)
      ? "Policy or availability prevents this action. Check the account and time."
      : s.tool+" failed. Review activity before starting again.";
    await transaction(c,async db=>{await owned(db,g);await failure(db,g,msg)});
  }
  return true;
}
