import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors, getSignalType } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";

export function registerAccountRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/accounts", async (req) => {
    const q = z
      .object({
        sort: z.enum(["risk","name","mrr"]).default("risk"),
        search: z.string().optional(),
        category: z.enum(["green", "amber", "red"]).optional(),
        page: z.coerce.number().min(1).default(1),
        pageSize: z.coerce.number().min(1).max(200).default(50),
      })
      .parse(req.query);

    const items = (await c.repos.accounts.all()).filter(a => !q.search || a.name.toLowerCase().includes(q.search.toLowerCase()));
    const latest = await c.repos.scores.allLatest();
    const byAccount = new Map(latest.map((s) => [s.accountId, s]));
    let joined = items.map((a) => {
      const s = byAccount.get(a.id) ?? null;
      return {
        ...a,
        latestScore: s
          ? { score: s.score, category: s.category, primaryRiskFactor: s.primaryRiskFactor, confidence: s.confidence }
          : null,
      };
    });
    if (q.category) joined = joined.filter((a) => a.latestScore?.category === q.category);
    joined.sort((a, b) => q.sort === "name" ? a.name.localeCompare(b.name)
      : q.sort === "mrr" ? b.mrr - a.mrr : (b.latestScore?.score ?? -1) - (a.latestScore?.score ?? -1));
    const start = (q.page - 1) * q.pageSize;
    return {
      items: joined.slice(start, start + q.pageSize),
      total: joined.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  });

  app.get("/api/v1/accounts/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const account = await c.repos.accounts.get(id);
    if (!account) throw Errors.notFound("Account", id);
    const [riskScore, signals, previousValues, scoreHistory, narrative, counterfactual, outreach, tasks] =
      await Promise.all([
        c.repos.scores.latest(id),
        c.repos.signals.latestForAccount(id),
        c.repos.signals.previousValuesForAccount(id),
        c.repos.scores.history(id, 60),
        c.repos.narratives.latest(id),
        c.repos.counterfactuals.latest(id),
        c.repos.outreach.latest(id),
        c.repos.tasks.list({ accountId: id }),
      ]);
    return {
      account,
      riskScore,
      signals: signals.map((s) => {
        const def = getSignalType(s.type);
        return {
          type: s.type,
          label: def?.label ?? s.type,
          category: def?.category ?? "custom",
          unit: def?.unit ?? "count",
          value: s.value,
          previousValue: previousValues[s.type] ?? null,
          observedAt: s.observedAt,
        };
      }),
      scoreHistory: scoreHistory
        .slice()
        .reverse()
        .map((s) => ({ score: s.score, category: s.category, calculatedAt: s.calculatedAt })),
      narrative,
      counterfactual,
      outreach,
      tasks,
    };
  });

  app.get("/api/v1/accounts/:id/risk", async (req) => {
    const { id } = req.params as { id: string };
    if (!(await c.repos.accounts.get(id))) throw Errors.notFound("Account", id);
    const [current, history] = await Promise.all([c.repos.scores.latest(id), c.repos.scores.history(id, 60)]);
    return { current, history };
  });

  app.post("/api/v1/accounts/:id/risk/recalculate", { preHandler: requireRole("cs_manager") }, async (req) => {
    const { id } = req.params as { id: string };
    const score = await c.services.scoring.recalculate(id);
    await c.audit.record({
      actorType: "user",
      actorId: req.user!.id,
      action: "risk.recalculated",
      trigger: "manual",
      accountId: id,
      inputs: {},
      outputs: { score: score.score, category: score.category },
      approvalDecision: "not_required",
      outcome: "success",
    });
    return score;
  });

  app.get("/api/v1/accounts/:id/narrative", async (req) => {
    const { id } = req.params as { id: string };
    if (!(await c.repos.accounts.get(id))) throw Errors.notFound("Account", id);
    const [latest, history] = await Promise.all([c.repos.narratives.latest(id), c.repos.narratives.history(id)]);
    return { latest, history };
  });

  app.post("/api/v1/accounts/:id/narrative/generate", { preHandler: requireRole("cs_manager") }, async (req) => {
    const { id } = req.params as { id: string };
    const score = await c.repos.scores.latest(id);
    if (!score) throw Errors.validation("Account has no risk score yet", { accountId: id });
    return c.services.narratives.generate(id, score.id);
  });

  app.get("/api/v1/accounts/:id/counterfactual", async (req) => {
    const { id } = req.params as { id: string };
    if (!(await c.repos.accounts.get(id))) throw Errors.notFound("Account", id);
    return (await c.repos.counterfactuals.latest(id)) ?? null;
  });
}
