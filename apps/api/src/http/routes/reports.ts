import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../../container";

export function registerReportRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/reports/drift", async () => {
    return { items: await c.repos.reports.listDriftReports(50) };
  });

  app.get("/api/v1/reports/segments", async (req) => {
    const q = z
      .object({ dimension: z.enum(["industry", "geography", "plan_tier", "contract_size"]).optional() })
      .parse(req.query);
    return { items: await c.repos.reports.latestSegments(q.dimension) };
  });

  app.get("/api/v1/reports/mrr-at-risk", async () => {
    const accounts = await c.repos.accounts.all();
    const latest = await c.repos.scores.allLatest();
    const byAccount = new Map(latest.map((s) => [s.accountId, s]));
    let red = 0, amber = 0, green = 0;
    for (const a of accounts) {
      const s = byAccount.get(a.id);
      if (!s) continue;
      if (s.category === "red") red += a.mrr;
      else if (s.category === "amber") amber += a.mrr;
      else green += a.mrr;
    }
    const trend = await c.repos.scores.exposureHistory();
    return {
      total: Math.round(red + amber),
      byCategory: { red: Math.round(red), amber: Math.round(amber), green: Math.round(green) },
      trend,
    };
  });
}
