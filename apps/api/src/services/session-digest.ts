/**
 * Session digest — "what changed since last session".
 *
 * Computes a compact, revenue-aware delta of the user's portfolio between a
 * reference timestamp (`since`, typically users.last_briefed_at) and now:
 *
 *   - newRisks     accounts that crossed INTO amber/red since `since`
 *                  (were below 40 as-of `since`, are >= 40 now)
 *   - improved     accounts whose latest score dropped meaningfully since
 *                  `since` (an early "good news" signal worth surfacing)
 *   - actionsTaken operator actions that executed since `since` — the union of
 *                  agent_executions (status=executed) and the audit verbs
 *                  Verakion writes when it executes a plan
 *   - mrrDelta     net change in MRR-at-risk between `since` and now (positive
 *                  means more revenue is exposed than last session)
 *
 * This is pure read-side aggregation. It performs no writes and is safe to call
 * from the landing snapshot. When `since` is null (first-ever login) the caller
 * skips it entirely; computeDigest still returns a well-formed empty digest so
 * downstream code never has to special-case null.
 */
import type { Container } from "../container";
import { computeImpact } from "./impact-score";

/** Risk crossed up into amber/red since last session. */
export interface DigestRiskChange {
  accountId: string;
  name: string;
  previousScore: number | null;
  currentScore: number;
  mrr: number;
  /** Band the account is now in. */
  band: "amber" | "red";
}

/** An account whose risk meaningfully improved since last session. */
export interface DigestImprovement {
  accountId: string;
  name: string;
  previousScore: number;
  currentScore: number;
  delta: number; // negative; how much the score fell
  mrr: number;
}

/** An operator action that executed since last session. */
export interface DigestAction {
  at: string;
  kind: "outreach" | "call" | "task" | "other";
  title: string;
  accountId: string | null;
  accountName: string | null;
}

export interface SessionDigest {
  /** The reference timestamp the delta was computed against (echoed back). */
  since: string | null;
  /** Accounts that crossed into amber/red since `since`. */
  newRisks: DigestRiskChange[];
  /** Accounts whose risk dropped meaningfully since `since`. */
  improved: DigestImprovement[];
  /** Operator actions that ran since `since`, reverse-chron. */
  actionsTaken: DigestAction[];
  /** Net change in MRR-at-risk (now minus then). Positive = more exposure. */
  mrrDelta: number;
  /** True when there was any prior activity to summarise. */
  hasActivity: boolean;
}

const AMBER_THRESHOLD = 40;
const RED_THRESHOLD = 71;
/** A score must fall by at least this much to count as "improved". */
const IMPROVEMENT_DELTA = 8;

function band(score: number): "amber" | "red" {
  return score >= RED_THRESHOLD ? "red" : "amber";
}

/**
 * Map a Verakion/operator audit action verb to the activity-feed kind. Kept in
 * sync with the activity feed so the two surfaces classify identically.
 */
export function classifyActionKind(action: string, toolName?: string | null): DigestAction["kind"] {
  const a = action.toLowerCase();
  const t = (toolName ?? "").toLowerCase();
  if (a.includes("outreach") || t.includes("outreach")) return "outreach";
  if (a.includes("call") || a.includes("schedule") || t.includes("schedule_call")) return "call";
  if (a.includes("task") || t.includes("create_task")) return "task";
  return "other";
}

export async function computeDigest(
  c: Container,
  userId: string,
  since: string | null,
): Promise<SessionDigest> {
  const empty: SessionDigest = {
    since,
    newRisks: [],
    improved: [],
    actionsTaken: [],
    mrrDelta: 0,
    hasActivity: false,
  };
  if (!since) return empty;

  const now = new Date();
  const [latest, asOf, accountsPage] = await Promise.all([
    c.repos.scores.allLatest(),
    c.repos.scores.allLatestAsOf(since),
    c.repos.accounts.list({ pageSize: 500 }),
  ]);
  const accountById = new Map(accountsPage.items.map((a) => [a.id, a]));
  const priorScoreByAccount = new Map(asOf.map((s) => [s.accountId, s.score]));

  // MRR-at-risk now vs then.
  let mrrNow = 0;
  for (const s of latest) {
    if (s.score >= AMBER_THRESHOLD) mrrNow += Number(accountById.get(s.accountId)?.mrr ?? 0);
  }
  let mrrThen = 0;
  for (const s of asOf) {
    if (s.score >= AMBER_THRESHOLD) mrrThen += Number(accountById.get(s.accountId)?.mrr ?? 0);
  }
  const mrrDelta = mrrNow - mrrThen;

  // Risk crossings and improvements, ranked by impact so the most consequential
  // change leads.
  const newRisks: Array<DigestRiskChange & { impact: number }> = [];
  const improved: Array<DigestImprovement & { impact: number }> = [];
  for (const s of latest) {
    const prev = priorScoreByAccount.get(s.accountId) ?? null;
    const acct = accountById.get(s.accountId);
    const mrr = Number(acct?.mrr ?? 0);
    const impact = computeImpact({
      riskScore: s.score,
      mrr,
      renewalDate: acct?.renewalDate ?? null,
      now,
    }).score;

    const crossedUp = s.score >= AMBER_THRESHOLD && (prev === null || prev < AMBER_THRESHOLD);
    if (crossedUp) {
      newRisks.push({
        accountId: s.accountId,
        name: acct?.name ?? "Unknown account",
        previousScore: prev,
        currentScore: s.score,
        mrr,
        band: band(s.score),
        impact,
      });
      continue;
    }
    if (prev !== null && prev - s.score >= IMPROVEMENT_DELTA) {
      improved.push({
        accountId: s.accountId,
        name: acct?.name ?? "Unknown account",
        previousScore: prev,
        currentScore: s.score,
        delta: s.score - prev,
        mrr,
        impact,
      });
    }
  }
  newRisks.sort((a, b) => b.impact - a.impact);
  improved.sort((a, b) => a.delta - b.delta); // most-improved (most negative) first

  // Operator actions since `since`. Pull both the executed agent_executions
  // (joined to plans for tool + account) and the audit verbs Verakion writes.
  const actionsTaken = await loadActionsSince(c, userId, since);
  actionsTaken.sort((a, b) => (a.at < b.at ? 1 : -1));

  const hasActivity =
    newRisks.length > 0 ||
    improved.length > 0 ||
    actionsTaken.length > 0 ||
    Math.abs(mrrDelta) > 0;

  return {
    since,
    newRisks: newRisks.map(stripImpact),
    improved: improved.map(stripImpact),
    actionsTaken: actionsTaken.slice(0, 20),
    mrrDelta,
    hasActivity,
  };
}

function stripImpact<T extends { impact: number }>(x: T): Omit<T, "impact"> {
  const { impact: _impact, ...rest } = x;
  return rest;
}

/**
 * Load operator actions executed since `since`. Unions agent_executions (the
 * autonomous + approved execution path) with the audit verbs the legacy
 * delivery/schedule routes write. Account names are joined in one query each —
 * no per-row lookups.
 */
async function loadActionsSince(
  c: Container,
  userId: string,
  since: string,
): Promise<DigestAction[]> {
  const out: DigestAction[] = [];

  // agent_executions joined to agent_plans for tool_name + account, filtered to
  // this user's plans and the post-`since` window.
  const execRows = await c.pool.query(
    `SELECT e.executed_at, e.result, p.tool_name, p.arguments, a.id AS account_id, a.name AS account_name
       FROM agent_executions e
       JOIN agent_plans p ON p.id = e.plan_id
       LEFT JOIN accounts a ON a.id = (p.arguments->>'accountId')::uuid
      WHERE p.user_id = $1 AND e.status = 'executed' AND e.executed_at > $2
      ORDER BY e.executed_at DESC
      LIMIT 50`,
    [userId, since],
  );
  for (const r of execRows.rows) {
    const toolName = r.tool_name as string;
    out.push({
      at: (r.executed_at as Date).toISOString(),
      kind: classifyActionKind(`verakion.plan.executed.${toolName}`, toolName),
      title: r.result?.provider === "teams_deeplink" ? "Prepared a Teams meeting link" : actionTitle(toolName, (r.account_name as string | null) ?? null),
      accountId: (r.account_id as string | null) ?? null,
      accountName: (r.account_name as string | null) ?? null,
    });
  }

  // Audit verbs from the non-orchestrator surfaces (outreach.delivered,
  // call.scheduled). verakion.plan.* audit rows duplicate the agent_executions
  // above, so they are intentionally excluded here to avoid double-counting.
  const auditRows = await c.pool.query(
    `SELECT al.timestamp, al.action, al.account_id, a.name AS account_name
       FROM audit_logs al
       LEFT JOIN accounts a ON a.id = al.account_id
      WHERE al.timestamp > $1
        AND al.outcome = 'success'
        AND (al.action = 'outreach.delivered' OR al.action LIKE 'call.%')
      ORDER BY al.timestamp DESC
      LIMIT 50`,
    [since],
  );
  for (const r of auditRows.rows) {
    const action = r.action as string;
    out.push({
      at: (r.timestamp as Date).toISOString(),
      kind: classifyActionKind(action),
      title: auditActionTitle(action, (r.account_name as string | null) ?? null),
      accountId: (r.account_id as string | null) ?? null,
      accountName: (r.account_name as string | null) ?? null,
    });
  }

  return out;
}

function actionTitle(toolName: string, accountName: string | null): string {
  const who = accountName ? ` for ${accountName}` : "";
  switch (toolName) {
    case "generate_outreach":
      return `Drafted outreach${who}`;
    case "schedule_call":
      return `Scheduled a call${who}`;
    case "create_task":
      return `Created a follow-up task${who}`;
    default:
      return `Ran ${toolName}${who}`;
  }
}

function auditActionTitle(action: string, accountName: string | null): string {
  const who = accountName ? ` for ${accountName}` : "";
  if (action === "outreach.delivered") return `Delivered outreach${who}`;
  if (action.startsWith("call.")) return `Scheduled a call${who}`;
  return `${action}${who}`;
}
