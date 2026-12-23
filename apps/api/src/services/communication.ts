import { Errors } from "@verakis/core";
import type { Container } from "../container";
import { confirmationCode, suggestSlots, fetchThread, mailScope, searchThreads, sendReply } from "../integrations/communication-google";
import { randomBytes } from "node:crypto";

export async function assertOperator(c:Container,userId:string) {
  const user=await c.repos.users.get(userId);
  if (!user || !user.enabled || user.role==="readonly") throw Errors.forbidden("manage account communication");
}

export async function auditCommunication(c:Container,userId:string,accountId:string,action:string,outputs:Record<string,unknown>,failure=false) {
  await c.audit.record({actorType:"user",actorId:userId,accountId,action,trigger:"communication",
    inputs:{},outputs,approvalDecision:"not_required",outcome:failure?"failure":"success"});
}

export async function contact(c:Container,accountId:string,email:string) {
  const {rows}=await c.pool.query("SELECT name FROM account_stakeholders WHERE account_id=$1 AND email=$2 AND NOT suppressed",
    [accountId,email]);
  if(!rows.length) throw Errors.validation("Select a current account contact who allows communication.");
  return rows[0].name as string;
}

export async function analyzeThread(c:Container,userId:string,accountId:string):Promise<Record<string,unknown>> {
  const {rows}=await c.pool.query(`SELECT t.id,t.subject,t.direction,t.message_at,t.message_count,t.snippet,s.name
    FROM communication_threads t JOIN account_stakeholders s ON t.account_id=s.account_id AND t.recipient=s.email
    WHERE t.user_id=$1 AND t.account_id=$2 AND NOT s.suppressed ORDER BY t.message_at DESC LIMIT 10`,[userId,accountId]);
  const latest=rows[0];
  if(!latest) return {state:"no_history",summary:"No linked conversation. Select a contact and sync Gmail in the account."};
  return {state:latest.direction==="inbound"?"customer_replied":"awaiting_reply",
    threadId:latest.id,lastActivity:latest.message_at,messageCount:latest.message_count,
    summary:latest.name+" · "+latest.subject+" · "+(latest.direction==="inbound"?"Customer replied":"Waiting for reply"),
    excerpt:latest.snippet,source:"Gmail metadata"};
}

export async function coordinateFollowUp(c:Container,userId:string,accountId:string):Promise<Record<string,unknown>> {
  await assertOperator(c,userId);
  const db=await c.pool.connect();
  try {
    await db.query("BEGIN");
    const {rows}=await db.query(`SELECT t.*,s.name FROM communication_threads t
      LEFT JOIN account_stakeholders s ON s.account_id=t.account_id AND s.email=t.recipient AND NOT s.suppressed
      WHERE t.user_id=$1 AND t.account_id=$2 ORDER BY t.id FOR UPDATE OF t`,[userId,accountId]);
    let created=0,canceled=0;
    for (const thread of rows) {
      const waiting=thread.name && thread.direction==="outbound";
      const current=waiting ? thread.message_id : null;
      const jobs=await db.query(`UPDATE communication_jobs SET status='canceled',reason='Thread changed or contact suppressed',updated_at=now()
        WHERE thread_id=$1 AND status IN ('pending','draft') AND (source_message<>$2 OR $3)`,[thread.id,thread.message_id,!thread.name]);
      const obsolete=await db.query(`UPDATE tasks t SET status='canceled',updated_at=now() FROM communication_reminders r
        WHERE r.task_id=t.id AND r.thread_id=$1 AND r.source_message IS DISTINCT FROM $2::text AND t.status IN ('open','in_progress')`,
        [thread.id,current]);
      canceled+=(jobs.rowCount ?? 0)+(obsolete.rowCount ?? 0);
      if(!waiting) continue;
      const reminder=await db.query(`WITH created AS (
        INSERT INTO tasks(account_id,title,description,priority,due_date)
        SELECT $1,$2,'Review the conversation before any outreach.','medium',greatest(current_date,$3::timestamptz::date+3)
        WHERE NOT EXISTS(SELECT 1 FROM communication_reminders WHERE thread_id=$4 AND source_message=$5)
        RETURNING id)
        INSERT INTO communication_reminders(thread_id,source_message,task_id) SELECT $4,$5,id FROM created`,
        [accountId,"Check reply from "+thread.name,thread.message_at,thread.id,current]);
      created+=reminder.rowCount ?? 0;
    }
    const result={created,canceled,threads:rows.length,delivery:"Internal reminders only"};
    if(created || canceled) await db.query(`INSERT INTO audit_logs(actor_type,actor_id,action,trigger,account_id,outputs,approval_decision,outcome)
      VALUES('agent',$1,'communication.follow_up','communication',$2,$3,'not_required','success')`,[userId,accountId,result]);
    await db.query("COMMIT");
    return result;
  } catch(e) { await db.query("ROLLBACK");throw e; }
  finally {db.release();}
}

async function gmail(c:Container,userId:string) {
  const status=await c.google.status(userId);
  if(!status.connected || !status.email || !status.scopes.includes(mailScope))
    throw Errors.validation("Connect Google with conversation permissions.");
  return {mailbox:status.email.toLowerCase(),token:await c.google.getAccessToken(userId)};
}

type Thread = NonNullable<Awaited<ReturnType<typeof fetchThread>>>;
async function merge(c:Container,userId:string,accountId:string,mailbox:string,recipient:string,t:Thread) {
  await c.pool.query(`INSERT INTO communication_threads(user_id,account_id,mailbox,recipient,provider_thread,
      subject,snippet,message_id,message_at,direction,message_count)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(user_id,mailbox,provider_thread) DO UPDATE
    SET subject=excluded.subject,snippet=excluded.snippet,message_id=excluded.message_id,message_at=excluded.message_at,
      direction=excluded.direction,message_count=excluded.message_count,updated_at=now()
    WHERE communication_threads.account_id=excluded.account_id AND communication_threads.recipient=excluded.recipient
      AND communication_threads.message_at<=excluded.message_at`,
    [userId,accountId,mailbox,recipient,t.providerId,t.subject,t.snippet,t.id,t.date,t.direction,t.count]);
}

type Option={code:string;startTime:string};
type Offer={options:Option[];version:number};

async function confirmOffer(c:Container,userId:string,accountId:string,mailbox:string,recipient:string,t:Thread,token:string) {
  if(t.direction!=="inbound" || !t.parent || !t.gmailId || t.automatic) return;
  const {rows:[job]}=await c.pool.query<{id:string;meeting_offer:Offer}>(`SELECT j.id,j.meeting_offer
    FROM communication_jobs j JOIN communication_threads x ON x.id=j.thread_id
    WHERE x.user_id=$1 AND x.account_id=$2 AND x.mailbox=$3 AND x.recipient=$4 AND x.provider_thread=$5
      AND j.delivery_id=$6 AND j.status='sent' AND j.offer_until>now() AND x.message_id=$7`,
    [userId,accountId,mailbox,recipient,t.providerId,t.parent,t.id]);
  if(!job) return;
  const actor=await c.repos.users.get(userId);
  if(!actor?.enabled || actor.sessionVersion!==job.meeting_offer.version) return;
  await contact(c,accountId,recipient);
  const code=await confirmationCode(token,t.gmailId,t.providerId);
  const slot=job.meeting_offer.options.find(o=>o.code===code);
  const valid=slot && Date.parse(slot.startTime)>Date.now();
  if(valid) {
    const {enqueueGoal}=await import("../agents/goals.js");
    // The same ID is reused if a process stops between enqueue and close.
    await enqueueGoal(c,userId,{kind:"booking",accountId,attendees:[recipient],startTime:slot.startTime,
      requestId:job.id,confirmedMailJobId:job.id});
  }
  await c.pool.query("UPDATE communication_jobs SET offer_until=NULL WHERE id=$1",[job.id]);
  await auditCommunication(c,userId,accountId,valid?"meeting.confirmed":"meeting.unconfirmed",{jobId:job.id});
}

export async function checkMeetingOffer(c:Container,userId:string,accountId:string,jobId:string,attendees:string[],startTime:string) {
  const {rows:[row]}=await c.pool.query(`SELECT t.mailbox,t.recipient,j.meeting_offer FROM communication_jobs j
    JOIN communication_threads t ON j.thread_id=t.id WHERE j.id=$1 AND t.user_id=$2 AND t.account_id=$3 AND j.status='sent'`,
    [jobId,userId,accountId]);
  const actor=await c.repos.users.get(userId);
  const google=await c.google.status(userId);
  if(!row || !actor?.enabled || actor.sessionVersion!==row.meeting_offer?.version ||
    !row.meeting_offer.options.some((o:Option)=>o.startTime===startTime) ||
    attendees.length!==1 || attendees[0]!==row.recipient || !google.connected || google.email?.toLowerCase()!==row.mailbox)
    throw Errors.validation("Booking authorization changed.");
  await contact(c,accountId,row.recipient);
}

export async function syncContact(c:Container,userId:string,accountId:string,recipient:string) {
  await assertOperator(c,userId);
  await contact(c,accountId,recipient);
  const {token,mailbox}=await gmail(c,userId);
  const threads=await searchThreads(token,mailbox,recipient);
  for(const t of threads) {
    await merge(c,userId,accountId,mailbox,recipient,t);
    await confirmOffer(c,userId,accountId,mailbox,recipient,t,token);
  }
  const result=await coordinateFollowUp(c,userId,accountId);
  await auditCommunication(c,userId,accountId,"communication.synced",{count:threads.length});
  return {...result,received:threads.length};
}

export async function draftReply(c:Container,userId:string,accountId:string,threadId:string,offerFrom?:string) {
  const {rows:[thread]}=await c.pool.query("SELECT * FROM communication_threads WHERE id=$1 AND user_id=$2 AND account_id=$3",
    [threadId,userId,accountId]);
  if(!thread) throw Errors.notFound("Thread",threadId);
  const name=await contact(c,accountId,thread.recipient);
  const account=await c.repos.accounts.get(accountId);
  const greeting=thread.direction==="inbound" ? "Thank you for your note about " : "I wanted to follow up on ";
  let body="Hi "+name+",\n\n"+greeting+thread.subject.replace(/^re:\s*/i,"")+
    ". Would a short review of your goals for "+account?.name+" this week be useful?\n\nBest,\n"+(await c.repos.users.get(userId))?.name;
  let offer:Offer|null=null;
  if(offerFrom) {
    if(Date.parse(offerFrom)<=Date.now()) throw Errors.validation("Select a future meeting window.");
    const {token,mailbox}=await gmail(c,userId);
    if(thread.mailbox!==mailbox) throw Errors.validation("Mailbox changed. Sync the conversation.");
    const actor=await c.repos.users.get(userId);
    if(!actor?.enabled || actor.role==="readonly") throw Errors.forbidden("propose a meeting");
    const slots=await suggestSlots(token,offerFrom,[thread.recipient]);
    if(!slots.length) throw Errors.validation("No shared availability. Choose a different start time.");
    const options=slots.map(({startTime})=>({startTime,code:randomBytes(8).toString("hex").toUpperCase()}));
    offer={version:actor.sessionVersion,options};
    body+="\n\nFor a 30-minute meeting, reply with just one CONFIRM line below. Remove quoted text and signatures. Times are UTC."+
      options.map(o=>"\n\n"+o.startTime.slice(0,16).replace("T"," ")+" UTC\nCONFIRM "+o.code).join("");
  }
  const {rows}=await c.pool.query(`INSERT INTO communication_jobs(thread_id,source_message,body,due_at,status,meeting_offer,offer_until)
    VALUES($1,$2,$3,now()+interval '1 day','draft',$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
    [thread.id,thread.message_id,body,offer,offer?.options.at(-1)?.startTime]);
  if(!rows.length) throw Errors.validation("A follow-up for this message already exists.");
  await auditCommunication(c,userId,accountId,"communication.drafted",{jobId:rows[0].id});
  return rows[0];
}

export async function runDelivery(c:Container,id:string) {
  // Claim with a conditional update. Ambiguous write outcomes are never retried.
  const {rows:[job]}=await c.pool.query(`UPDATE communication_jobs j SET status='dispatching',attempts=attempts+1,
    updated_at=now() FROM communication_threads t WHERE j.id=$1 AND j.thread_id=t.id AND j.status='pending'
    AND j.due_at<=now() RETURNING t.*,j.body,j.source_message,j.approved,j.attempts`,[id]);
  if(!job) return;
  const {user_id:userId,account_id:accountId}=job;
  const finish=async(status:string,reason:string|null,deliveryId?:string)=>{
    await c.pool.query(`UPDATE communication_jobs SET status=$2,reason=$3,delivery_id=$4,updated_at=now(),
      due_at=CASE WHEN $2='pending' THEN now()+interval '5 minutes' ELSE due_at END WHERE id=$1 AND status='dispatching'`,
      [id,status,reason,deliveryId ?? null]);
    await auditCommunication(c,userId,accountId,"communication."+status,{jobId:id,deliveryId},["failed","uncertain"].includes(status));
  };
  let attempted=false;
  try {
    const user=await c.repos.users.get(userId);
    if(!user?.enabled || user.role==="readonly") return finish("canceled","Operator no longer authorized.");
    if(!(await c.google.status(userId)).connected) return finish("canceled","Google disconnected.");
    const {token,mailbox}=await gmail(c,userId);
    if(mailbox!==job.mailbox) return finish("canceled","Connected mailbox changed.");
    const latest=await fetchThread(token,job.provider_thread,mailbox,job.recipient);
    if(!latest || latest.id!==job.source_message || job.message_id!==job.source_message) {
      if(latest) await merge(c,userId,accountId,mailbox,job.recipient,latest);
      await finish("canceled","Conversation changed before delivery.");
      await coordinateFollowUp(c,userId,accountId);
      return;
    }
    await assertOperator(c,userId);
    const eligible=await c.pool.query("SELECT 1 FROM account_stakeholders WHERE account_id=$1 AND email=$2 AND NOT suppressed",
      [accountId,job.recipient]);
    if(!eligible.rowCount) return finish("canceled","Contact removed or suppressed.");
    const policy=await c.repos.approvalPolicies.resolve(userId,"outreach.send_email",accountId);
    if(policy?.mode==="block") return finish("canceled","Delivery blocked by policy.");
    if(!job.approved && policy?.mode!=="always_approve" &&
      !(policy?.mode==="approve_once" && await c.repos.approvalPolicies.consumeBudget(policy.id)!==null))
      return finish("draft","Approval required by current policy.");
    attempted=true;
    const messageId=await sendReply(token,job,c.config.AI_EMAIL_SIGNATURE);
    await finish("sent",null,messageId);
  } catch {
    if(attempted) await finish("uncertain","Verify delivery in Gmail. Automatic retry disabled.");
    else await finish(c.config.SCHEDULER_ENABLED && job.attempts<3?"pending":"failed","Could not verify permissions, contact or thread.");
  }
}

export async function processCommunicationQueue(c:Container) {
  await c.pool.query(`UPDATE communication_jobs SET status='uncertain',reason='Interrupted dispatch. Verify in Gmail.'
    WHERE status='dispatching' AND updated_at<now()-interval '15 minutes'`);
  const due=await c.pool.query("SELECT id FROM communication_jobs WHERE status='pending' AND due_at<=now() ORDER BY due_at LIMIT 20");
  for(const {id} of due.rows) await runDelivery(c,id);

  // Poll only conversations with active follow-ups. Claim a short lease so
  // concurrent API processes do not repeatedly scan the same Gmail thread.
  const watched=await c.pool.query(`UPDATE communication_threads t SET updated_at=now() WHERE t.id IN (
    SELECT x.id FROM communication_threads x WHERE x.updated_at<now()-interval '5 minutes'
    AND (EXISTS (SELECT 1 FROM communication_jobs j WHERE j.thread_id=x.id AND j.status='sent' AND j.offer_until>now())
      OR EXISTS (SELECT 1 FROM communication_jobs j WHERE j.thread_id=x.id AND j.source_message=x.message_id
        AND (j.status IN ('pending','draft') OR (j.status='sent' AND j.updated_at>now()-interval '1 day')))
      OR EXISTS (SELECT 1 FROM communication_reminders r JOIN tasks a ON a.id=r.task_id
        WHERE r.thread_id=x.id AND a.status IN ('open','in_progress')))
    ORDER BY x.updated_at LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING t.*`);
  for(const thread of watched.rows) {
    const {user_id:userId,account_id:accountId}=thread;
    try {
      await assertOperator(c,userId);
      await coordinateFollowUp(c,userId,accountId);
      await contact(c,accountId,thread.recipient);
      const {token,mailbox}=await gmail(c,userId);
      if(mailbox!==thread.mailbox) continue;
      const latest=await fetchThread(token,thread.provider_thread,mailbox,thread.recipient);
      if(latest && latest.id!==thread.message_id) {
        await merge(c,userId,accountId,mailbox,thread.recipient,latest);
        await coordinateFollowUp(c,userId,accountId);
      }
      if(latest) await confirmOffer(c,userId,accountId,mailbox,thread.recipient,latest,token);
    } catch {
      await auditCommunication(c,userId,accountId,"communication.watch_skipped",{threadId:thread.id},true);
    }
  }
}
