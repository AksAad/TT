import { Errors } from "@verakis/core";
import { z } from "zod";
import type { Container } from "../container";

// Bounds describe a linear scale from least to most healthy. Never impute missing data.
export const dimensions = {
  adoption: ["feature_adoption_pct",0,100],
  engagement: ["days_since_last_login",30,0],
  support: ["open_ticket_count",10,0],
  sentiment: ["latest_csat",1,5],
  renewal: ["renewal_days",0,90],
  billing: ["overdue_days",60,0],
  relationship: ["champion_change",1,0],
} as const;
type Key = keyof typeof dimensions;
const keys=Object.keys(dimensions) as Key[];
const weight=z.number().int().min(0).max(100);
export const weightSchema=z.object({
  adoption:weight, engagement:weight, support:weight, sentiment:weight, renewal:weight, billing:weight, relationship:weight,
}).strict().refine(w=>keys.reduce((s,k)=>s+w[k],0)===100, "Weights must add up to 100.");
type Weights=z.infer<typeof weightSchema>;
export type Model={version:number;weights:Weights};
type Values=Partial<Record<string,number|null>>;

export function computeHealth(values:Values,model:Model) {
  let coverage=0, sum=0;
  const factors=keys.map(key=>{
    const [signal,worst,best]=dimensions[key];
    const value=values[signal];
    const weight=model.weights[key];
    const points=value==null || !Number.isFinite(value) ? null :
      Math.max(0,Math.min(100,100*(value-worst)/(best-worst)));
    if(points!==null) {coverage+=weight;sum+=weight*points;}
    return {key,signal,weight,value:value ?? null,points:points===null ? null : Math.round(points),worst,best};
  });
  return {score:coverage ? Math.round(sum/coverage) : null,coverage,version:model.version,factors};
}

export async function currentModel(c:Container):Promise<Model> {
  const {rows}=await c.pool.query<Model>("SELECT version,weights FROM health_models ORDER BY version DESC LIMIT 1");
  return rows[0];
}

const inputs=keys.map(key=>dimensions[key][0]);
export async function healthMap(c:Container,accountIds?:string[],selected?:Model) {
  const [model,{rows}]=await Promise.all([selected ?? currentModel(c),c.pool.query<{id:string;inputs:Values;lastSignal:string|null}>(`
    SELECT a.id,jsonb_object_agg(s.type,s.value) FILTER (WHERE s.type=ANY($1) AND s.observed_at>=now()-interval '90 days') AS inputs,
           max(s.observed_at) AS "lastSignal"
    FROM accounts a LEFT JOIN LATERAL (
      SELECT DISTINCT ON (type) type,value,observed_at FROM signals
      WHERE account_id=a.id AND observed_at<=now()
      ORDER BY type,observed_at DESC,ingested_at DESC,id DESC
    ) s ON true
    WHERE ($2::uuid[] IS NULL OR a.id=ANY($2))
    GROUP BY a.id`,[inputs,accountIds ?? null])]);
  return new Map(rows.map(r=>[r.id,{...computeHealth(r.inputs ?? {},model),lastSignal:r.lastSignal}]));
}

export async function healthHistory(c:Container,accountId:string,model:Model) {
  // Evaluate the same model at each cutoff to make changes comparable even after a weight edit.
  const {rows}=await c.pool.query<{at:Date;inputs:Values}>(`
    SELECT d.at,jsonb_object_agg(s.type,s.value) FILTER (WHERE s.type IS NOT NULL) AS inputs
    FROM generate_series(now()-interval '28 days',now(),interval '7 days') d(at)
    LEFT JOIN LATERAL (
      SELECT DISTINCT ON (type) type,value FROM signals
      WHERE account_id=$1 AND type=ANY($2) AND observed_at<=d.at AND observed_at>=d.at-interval '90 days'
      ORDER BY type,observed_at DESC,ingested_at DESC,id DESC
    ) s ON true GROUP BY d.at ORDER BY d.at`,[accountId,inputs]);
  return rows.map(row=>({at:row.at,score:computeHealth(row.inputs ?? {},model).score}));
}

async function verifyAccess(c:Container,userId:string,accountId:string) {
  const actor=await c.repos.users.get(userId);
  if (!actor?.enabled) throw Errors.forbidden("read this workspace");
  const account=await c.repos.accounts.get(accountId);
  if(!account) throw Errors.notFound("Account",accountId);
  return account;
}

export function exposure(mrr:number,risk:number|null) {
  const exposed=risk==null ? null : risk>=40 ? mrr : 0;
  return {mrr,arr:Math.round(mrr*1200)/100,risk,exposedMrr:exposed,exposedArr:exposed===null ? null : Math.round(exposed*1200)/100};
}

export async function analyzeRevenue(c:Container,userId:string,accountId:string):Promise<Record<string,unknown>> {
  const account=await verifyAccess(c,userId,accountId);
  const risk=await c.repos.scores.latest(accountId);
  const renewal=account.renewalDate?.slice(0,10) ?? null;
  const today=new Date().toISOString().slice(0,10);
  const days=renewal ? Math.round((Date.parse(renewal)-Date.parse(today))/86400000) : null;
  const result=exposure(account.mrr,risk?.score ?? null);
  return {accountId,name:account.name,...result,renewal,daysToRenewal:days,
    within90Days:days==null ? null : days>=0 && days<=90, asOf:risk?.calculatedAt ?? null,
    summary:account.name+" · "+result.arr.toLocaleString("en-US")+" USD ARR. "+
      (result.exposedMrr===null ? "Risk unmeasured." : result.exposedMrr.toLocaleString("en-US")+" USD MRR exposed.")};
}

export async function measureOutcome(c:Container,userId:string,accountId:string):Promise<Record<string,unknown>> {
  await verifyAccess(c,userId,accountId);
  const {rows}=await c.pool.query(`
    SELECT w.id,w.kind,w.status,w.done,w.total,w.created_at AS "startedAt",
      b.score AS baseline,a.score AS latest,a.calculated_at AS "observedAt",
      a.score-b.score AS "riskChange"
    FROM workspace_progress w
    LEFT JOIN LATERAL (SELECT score FROM risk_scores WHERE account_id=w.account_id AND calculated_at<=w.created_at
      ORDER BY calculated_at DESC,id DESC LIMIT 1) b ON true
    LEFT JOIN LATERAL (SELECT score,calculated_at FROM risk_scores WHERE account_id=w.account_id AND calculated_at>w.created_at
      ORDER BY calculated_at DESC,id DESC LIMIT 1) a ON true
    WHERE w.account_id=$1 ORDER BY w.created_at DESC`,[accountId]);
  const measured=rows.filter(w=>w.status==="completed" && w.kind==="recovery" && w.riskChange!=null);
  const improved=measured.filter(w=>w.riskChange<0).length;
  return {accountId,measured:measured.length,improved,workflows:rows.slice(0,20),workflowCount:rows.length,
    summary:measured.length ? improved+" of "+measured.length+" measured recoveries show lower risk. This does not establish causation."
      : "No completed recovery with comparable scores yet."};
}
