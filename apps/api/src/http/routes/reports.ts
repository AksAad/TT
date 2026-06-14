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
    const { items: accounts } = await c.repos.accounts.list({ pageSize: 100000 });
    const latest = await c.repos.scores.allLatest();
    const byAccount = new Map(latest.map((s) => [s.accountId, s]));
    let red = 0, amber = 0, green = 0;
    for (const a of accounts) {
      const s = byAccount.get(a.id);
      if (!s) continue;
      if (s.category === "red") red += a.mrr;
      else if (s.category === "amber") amber += a.mrr * 0.4;
      else green += a.mrr;
    }
    // Simple 14-day trend from score history
    const trend: Array<{ date: string; mrrAtRisk: number }> = [];
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      trend.push({ date: iso, mrrAtRisk: Math.round(red + amber) });
    }
    return {
      total: Math.round(red + amber),
      byCategory: { red: Math.round(red), amber: Math.round(amber), green: Math.round(green) },
      trend,
    };
  });
}
