import { Errors } from "@verakis/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { analyzeThread, auditCommunication, contact, draftReply, processCommunicationQueue, runDelivery, syncContact } from "../../services/communication";
import { calendars, events, changeMeeting, suggestSlots, mailScope } from "../../integrations/communication-google";

const base="/api/v1/accounts/:accountId/communication";
const params=z.object({accountId:z.string().uuid()});
const guard={preHandler:requireRole("cs_manager")};
const instant=z.string().datetime({offset:true});
const recipient=z.string().email().max(254).toLowerCase();
const mailJob=z.discriminatedUnion("action",[
  z.object({action:z.literal("cancel")}),
  z.object({action:z.literal("schedule"),body:z.string().trim().min(1).max(12000),dueAt:instant,
    source:z.string().min(1),recipient,approved:z.boolean().default(false)}),
]);

export function registerCommunicationRoutes(app:FastifyInstance,c:Container) {
  if(c.config.SCHEDULER_ENABLED) {
    let running=false;
    const timer=setInterval(async()=>{
      if(running) return;
      running=true;
      try {await processCommunicationQueue(c);}
      catch {app.log.error("Communication queue failed. Review delivery history.");}
      finally {running=false;}
    },60000);
    timer.unref();
    app.addHook("onClose",async()=>{clearInterval(timer);});
  }

  app.get(base,guard,async req=>{
    const {accountId}=params.parse(req.params);
    const uid=req.user!.id;
    if(!await c.repos.accounts.get(accountId)) throw Errors.notFound("Account",accountId);
    const [contacts,threads,calls,analysis,policy,google]=await Promise.all([
      c.pool.query("SELECT name,email FROM account_stakeholders WHERE account_id=$1 AND NOT suppressed ORDER BY name",[accountId]),
      c.pool.query(`SELECT t.id,t.recipient,t.subject,t.snippet,t.direction,t.message_at,t.message_id,t.message_count,
        j.id AS job_id,j.status,j.body,j.due_at,j.reason,j.meeting_offer IS NOT NULL AS offered FROM communication_threads t
        LEFT JOIN communication_jobs j ON t.id=j.thread_id AND t.message_id=j.source_message
        WHERE t.user_id=$1 AND t.account_id=$2 ORDER BY t.message_at DESC LIMIT 50`,[uid,accountId]),
      c.pool.query(`SELECT id,start_time,end_time,agenda,attendees FROM scheduled_calls
        WHERE created_by=$1 AND account_id=$2 AND provider='google' AND canceled_at IS NULL
        AND external_event_id IS NOT NULL AND start_time>now() ORDER BY start_time LIMIT 20`,[uid,accountId]),
      analyzeThread(c,uid,accountId),c.repos.approvalPolicies.resolve(uid,"outreach.send_email",accountId),c.google.status(uid)
    ]);
    const history=await c.pool.query(`SELECT j.id,t.recipient,t.subject,j.status,j.updated_at,j.reason
      FROM communication_jobs j JOIN communication_threads t ON t.id=j.thread_id
      WHERE t.user_id=$1 AND t.account_id=$2 ORDER BY j.updated_at DESC LIMIT 20`,[uid,accountId]);
    return {contacts:contacts.rows,threads:threads.rows,calls:calls.rows,analysis,history:history.rows,
      policy:policy?.mode ?? "require_each",budget:policy?.budgetRemaining,worker:c.config.SCHEDULER_ENABLED,
      configured:c.google.available(),connected:google.connected,readable:google.scopes.includes(mailScope)};
  });

  app.post(base+"/sync",guard,async req=>{
    const {accountId}=params.parse(req.params);
    const body=z.object({recipient}).parse(req.body);
    return syncContact(c,req.user!.id,accountId,body.recipient);
  });
  app.post(base+"/draft",guard,async req=>{
    const {accountId}=params.parse(req.params);
    const {threadId,offerFrom}=z.object({threadId:z.string().uuid(),offerFrom:instant.optional()}).parse(req.body);
    return draftReply(c,req.user!.id,accountId,threadId,offerFrom);
  });
  app.post(base+"/jobs/:id",guard,async req=>{
    const {accountId,id}=params.extend({id:z.string().uuid()}).parse(req.params);
    const uid=req.user!.id;
    const body=mailJob.parse(req.body);
    if(body.action==="cancel") {
      const r=await c.pool.query(`UPDATE communication_jobs j SET status='canceled',updated_at=now(),reason='Stopped by operator'
        FROM communication_threads t WHERE t.id=j.thread_id AND j.id=$1 AND t.user_id=$2 AND t.account_id=$3
        AND j.status IN ('pending','draft')`,[id,uid,accountId]);
      if(!r.rowCount) throw Errors.validation("This follow-up cannot be canceled.");
      await auditCommunication(c,uid,accountId,"communication.stopped",{jobId:id});
      return {status:"canceled"};
    }
    const policy=await c.repos.approvalPolicies.resolve(uid,"outreach.send_email",accountId);
    const preapproved=policy?.mode==="always_approve" || (policy?.mode==="approve_once" && (policy.budgetRemaining ?? 0)>0);
    if(policy?.mode==="block" || (!body.approved && !preapproved)) throw Errors.forbidden("schedule this delivery without approval");
    if(!c.config.SCHEDULER_ENABLED && Date.parse(body.dueAt)>Date.now()) throw Errors.validation("Scheduler disabled. Use Send now.");
    await contact(c,accountId,body.recipient);
    const r=await c.pool.query(`UPDATE communication_jobs j SET status='pending',approved=$4,updated_at=now(),due_at=$5,
      body=$6,reason=NULL FROM communication_threads t WHERE j.id=$1 AND t.id=j.thread_id AND j.status='draft'
      AND t.user_id=$2 AND t.account_id=$3 AND t.recipient=$7 AND j.source_message=t.message_id AND t.message_id=$8
      AND (j.meeting_offer IS NULL OR (j.body=$6 AND j.offer_until>greatest(now(),$5::timestamptz)))`,
      [id,uid,accountId,body.approved,body.dueAt,body.body,body.recipient,body.source]);
    if(!r.rowCount) throw Errors.validation("The draft or recipient changed. Refresh before scheduling.");
    await auditCommunication(c,uid,accountId,"communication.queued",{jobId:id,dueAt:body.dueAt,approved:body.approved});
    await runDelivery(c,id);
    return (await c.pool.query("SELECT status,reason FROM communication_jobs WHERE id=$1",[id])).rows[0];
  });

  app.get(base+"/calendars",guard,async req=>{
    params.parse(req.params);
    const {id}=z.object({id:z.string().min(1).max(400).optional()}).parse(req.query);
    const token=await c.google.getAccessToken(req.user!.id);
    return id ? {events:await events(token,id)} : {calendars:await calendars(token)};
  });
  app.post(base+"/slots",guard,async req=>{
    const {accountId}=params.parse(req.params);
    const {from,email}=z.object({from:instant,email:recipient.optional()}).parse(req.body);
    if(Date.parse(from)<=Date.now()) throw Errors.validation("Select a future start time.");
    if(email) await contact(c,accountId,email);
    const token=await c.google.getAccessToken(req.user!.id);
    return {slots:await suggestSlots(token,from,email?[email]:[])};
  });

  app.post(base+"/calls/:id",guard,async req=>{
    const {id,accountId}=params.extend({id:z.string().uuid()}).parse(req.params);
    const uid=req.user!.id;
    const body=z.discriminatedUnion("action",[
      z.object({action:z.literal("cancel")}),
      z.object({action:z.literal("move"),startTime:instant,endTime:instant})
    ]).parse(req.body);
    const move=body.action==="move"?body:undefined;
    if(move && (Date.parse(move.startTime)<=Date.now() || Date.parse(move.endTime)<=Date.parse(move.startTime)))
      throw Errors.validation("Choose a future start and later end.");
    const policy=await c.repos.approvalPolicies.resolve(uid,"schedule.book_call",accountId);
    if(policy?.mode==="block") throw Errors.forbidden("change meetings under the current policy");
    const token=await c.google.getAccessToken(uid);
    const db=await c.pool.connect();
    try {
      await db.query("BEGIN");
      const {rows:[record]}=await db.query(`SELECT external_event_id,attendees FROM scheduled_calls WHERE id=$1
        AND account_id=$2 AND created_by=$3 AND provider='google' AND canceled_at IS NULL AND start_time>now() FOR UPDATE`,
        [id,accountId,uid]);
      if(!record?.external_event_id) throw Errors.notFound("Upcoming call",id);
      await changeMeeting(token,record.external_event_id,record.attendees,move);
      if(move) await db.query("UPDATE scheduled_calls SET start_time=$2,end_time=$3 WHERE id=$1",[id,move.startTime,move.endTime]);
      else await db.query("UPDATE scheduled_calls SET canceled_at=now() WHERE id=$1",[id]);
      await db.query(`UPDATE tasks SET updated_at=now(),
        status=CASE WHEN $3::timestamptz IS NULL THEN 'canceled' ELSE status END,
        due_date=COALESCE(($3::timestamptz AT TIME ZONE 'UTC')::date+1,due_date)
        WHERE account_id=$1 AND description='Record decisions and next steps for meeting ' || $2
          AND status IN ('open','in_progress')`,[accountId,id,move?.endTime ?? null]);
      await db.query("COMMIT");
    } catch(e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {db.release();}
    await auditCommunication(c,uid,accountId,move?"call.rescheduled":"call.canceled",{id,startTime:move?.startTime});
    return {status:move?"rescheduled":"canceled"};
  });
}
