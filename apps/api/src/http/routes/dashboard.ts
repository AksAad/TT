/**
 * EP4: Dashboard executive summary.
 * GET /api/v1/dashboard/executive-summary → returns today's cached summary if
 *   present, otherwise generates and caches.
 * POST /api/v1/dashboard/executive-summary/refresh → forces regeneration.
 */
import type { FastifyInstance } from "fastify";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";

interface SummaryInputs {
  totals: { accounts: number; red: number; amber: number; green: number; mrrAtRisk: number };
  topRisks: Array<{ name: string; score: number; primaryRiskFactor: string; mrr: number; renewalDate: string | null }>;
  anomalies: number;
  failingDealsCount: number;
  highRiskRenewals: number;
}

async function gather(c: Container): Promise<SummaryInputs> {
  const { items: accounts } = await c.repos.accounts.list({ pageSize: 100000 });
  const latest = await c.repos.scores.allLatest();
  const byAccount = new Map(latest.map((s) => [s.accountId, s]));
  let red = 0, amber = 0, green = 0, mrrAtRisk = 0;
  let highRiskRenewals = 0, failingDealsCount = 0;
  const now = Date.now();
  const sixtyDays = 60 * 86400 * 1000;
  const topRisks: SummaryInputs["topRisks"] = [];
  for (const a of accounts) {
    const s = byAccount.get(a.id);
    if (!s) continue;
    if (s.category === "red") { red++; mrrAtRisk += a.mrr; }
    else if (s.category === "amber") { amber++; mrrAtRisk += a.mrr * 0.4; }
    else green++;
    if (a.renewalDate && s.score >= 60) {
      const renewal = new Date(a.renewalDate).getTime();
      if (renewal - now <= sixtyDays && renewal >= now) highRiskRenewals++;
    }
    if (s.score >= 70) failingDealsCount++;
    if (s.category === "red" || s.score >= 60) {
      topRisks.push({
        name: a.name,
        score: s.score,
        primaryRiskFactor: s.primaryRiskFactor,
        mrr: a.mrr,
        renewalDate: a.renewalDate,
      });
    }
  }
  topRisks.sort((a, b) => b.score - a.score);
  const recentAgentRuns = await c.repos.agentRuns.list({ limit: 50 });
  const anomalies = recentAgentRuns.filter((r) => r.agentId === "anomaly-escalation" && r.status === "succeeded").length;
  return {
    totals: { accounts: accounts.length, red, amber, green, mrrAtRisk: Math.round(mrrAtRisk) },
    topRisks: topRisks.slice(0, 5),
    anomalies,
    failingDealsCount,
    highRiskRenewals,
  };
}

/**
 * Executive-level narrative (P1 #8). Reads as a board-ready briefing, not a
 * log line. Builds three sentences: (1) the headline number and what it means,
 * (2) named accounts and the pattern, (3) the recommended next move.
 */
function renderSummary(i: SummaryInputs): string {
  const totalAtRisk = i.totals.red + i.totals.amber;
  const mrrLabel = `$${(i.totals.mrrAtRisk / 1000).toFixed(0)}K`;

  let lead: string;
  if (totalAtRisk === 0) {
    lead = `The portfolio is healthy: ${i.totals.accounts} active accounts and no red or amber risk this cycle.`;
  } else {
    const accountWord = totalAtRisk === 1 ? "account" : "accounts";
    lead = `${totalAtRisk} ${accountWord} representing ${mrrLabel} of MRR require intervention.`;
  }

  const patterns: string[] = [];
  if (i.topRisks.length >= 2) {
    const named = i.topRisks.slice(0, 2).map((t) => t.name).join(" and ");
    const factor = i.topRisks[0].primaryRiskFactor.toLowerCase();
    patterns.push(`${named} show sustained ${factor.includes("session") || factor.includes("usage") || factor.includes("adoption") ? "engagement decline" : `pressure on ${factor}`}`);
  } else if (i.topRisks.length === 1) {
    const t = i.topRisks[0];
    patterns.push(`${t.name} is the lead concern, driven by ${t.primaryRiskFactor.toLowerCase()}`);
  }
  if (i.highRiskRenewals > 0) {
    const r = i.highRiskRenewals;
    patterns.push(`${r} renewal${r === 1 ? "" : "s"} within 60 days carry elevated risk`);
  } else if (totalAtRisk > 0) {
    patterns.push("no critical renewals are currently at risk");
  }
  const pattern = patterns.length > 0 ? capitalize(patterns.join(", ")) + "." : "";

  let recommendation: string;
  if (totalAtRisk === 0) {
    recommendation = "Recommended action is to continue scheduled cadence — no executive intervention required.";
  } else if (i.failingDealsCount > 0) {
    recommendation =
      `Recommended action is immediate outreach approval for the ${i.failingDealsCount} draft${i.failingDealsCount === 1 ? "" : "s"} ` +
      `awaiting review, followed by customer-success review scheduling for the named accounts.`;
  } else {
    recommendation = "Recommended action is immediate outreach generation and customer-success review scheduling for the named accounts.";
  }

  const anomalyNote = i.anomalies > 0
    ? ` ${i.anomalies} anomaly escalation${i.anomalies === 1 ? "" : "s"} raised in the last sweep — review the Agents tab.`
    : "";

  return [lead, pattern, recommendation].filter(Boolean).join(" ") + anomalyNote;
}

function capitalize(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}

/**
 * P1 #18: lightweight header metrics. Lives off the dashboard route family
 * because it derives the same primitives as the exec summary. Cached by the
 * SPA on a short interval (the frontend polls every 30s).
 */
async function headerMetrics(c: Container): Promise<{
  accountsAtRisk: number;
  mrrAtRisk: number;
  agentsActive: number;
}> {
  const { items: accounts } = await c.repos.accounts.list({ pageSize: 100000 });
  const latest = await c.repos.scores.allLatest();
  const byAccount = new Map(latest.map((s) => [s.accountId, s]));
  let atRisk = 0, mrrAtRisk = 0;
  for (const a of accounts) {
    const s = byAccount.get(a.id);
    if (!s) continue;
    if (s.category === "red") { atRisk++; mrrAtRisk += a.mrr; }
    else if (s.category === "amber") { atRisk++; mrrAtRisk += a.mrr * 0.4; }
  }
  const runs = await c.repos.agentRuns.list({ limit: 50 });
  const agentsActive = runs.filter((r) => r.status === "running").length;
  return { accountsAtRisk: atRisk, mrrAtRisk: Math.round(mrrAtRisk), agentsActive };
}

/**
 * P1 #14: MRR-at-risk forecast across 30 / 60 / 90 day windows.
 * Sums weighted MRR-at-risk for every account whose renewal_date falls
 * within each window. Accounts without a renewal date are excluded — they
 * contribute to current MRR-at-risk but not to a forecast window.
 */
async function mrrForecast(c: Container): Promise<{
  windows: Array<{ days: number; mrrAtRisk: number; accounts: number }>;
  total: number;
}> {
  const { items: accounts } = await c.repos.accounts.list({ pageSize: 100000 });
  const latest = await c.repos.scores.allLatest();
  const byAccount = new Map(latest.map((s) => [s.accountId, s]));
  const now = Date.now();
  const windows = [30, 60, 90].map((days) => {
    const horizon = now + days * 86400 * 1000;
    let mrr = 0, count = 0;
    for (const a of accounts) {
      if (!a.renewalDate) continue;
      const r = new Date(a.renewalDate).getTime();
      if (r < now || r > horizon) continue;
      const s = byAccount.get(a.id);
      if (!s) continue;
      if (s.category === "red") { mrr += a.mrr; count++; }
      else if (s.category === "amber") { mrr += a.mrr * 0.4; count++; }
    }
    return { days, mrrAtRisk: Math.round(mrr), accounts: count };
  });
  return { windows, total: windows[windows.length - 1].mrrAtRisk };
}

export function registerDashboardRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/dashboard/header-metrics", async () => headerMetrics(c));
  app.get("/api/v1/dashboard/mrr-forecast", async () => mrrForecast(c));

  app.get("/api/v1/dashboard/executive-summary", async () => {
    const today = await c.repos.dashboardSummaries.getForDay();
    if (today) return today;
    // No cached summary — generate one with the scheduled label.
    const inputs = await gather(c);
    const saved = await c.repos.dashboardSummaries.save(renderSummary(inputs), inputs as unknown as Record<string, unknown>, {
      userId: null,
      label: "auto",
    });
    return saved;
  });

  app.post(
    "/api/v1/dashboard/executive-summary/refresh",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      if (!req.user) throw Errors.unauthorized();
      const inputs = await gather(c);
      const summary = renderSummary(inputs);
      const saved = await c.repos.dashboardSummaries.save(summary, inputs as unknown as Record<string, unknown>, {
        userId: req.user.id,
        label: "manual_refresh",
      });
      await c.audit.record({
        actorType: "user",
        actorId: req.user.id,
        action: "dashboard.summary_refreshed",
        trigger: "manual",
        accountId: null,
        inputs: { day: saved.day },
        outputs: { summaryLength: summary.length },
        approvalDecision: "not_required",
        outcome: "success",
      });
      return saved;
    }
  );
}
