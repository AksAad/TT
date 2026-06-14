import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../../container";
import { requireRole } from "../auth";

const SETTINGS_KEY = "thresholds";

export function registerSettingsRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/settings", async () => {
    const overrides = await c.repos.settings.get<{
      outreachRiskThreshold?: number;
      criticalRiskThreshold?: number;
    }>(SETTINGS_KEY, {});
    return {
      outreachRiskThreshold: overrides.outreachRiskThreshold ?? c.config.OUTREACH_RISK_THRESHOLD,
      criticalRiskThreshold: overrides.criticalRiskThreshold ?? c.config.CRITICAL_RISK_THRESHOLD,
      aiProvider: c.config.AI_PROVIDER,
      churnDefinitions: await c.repos.settings.listChurnDefinitions(),
    };
  });

  app.patch("/api/v1/settings", { preHandler: requireRole("admin") }, async (req) => {
    const body = z
      .object({
        outreachRiskThreshold: z.number().min(0).max(100).optional(),
        criticalRiskThreshold: z.number().min(0).max(100).optional(),
      })
      .parse(req.body);
    const current = await c.repos.settings.get<Record<string, unknown>>(SETTINGS_KEY, {});
    await c.repos.settings.set(SETTINGS_KEY, { ...current, ...body });
    return {
      outreachRiskThreshold: body.outreachRiskThreshold ?? c.config.OUTREACH_RISK_THRESHOLD,
      criticalRiskThreshold: body.criticalRiskThreshold ?? c.config.CRITICAL_RISK_THRESHOLD,
      aiProvider: c.config.AI_PROVIDER,
      churnDefinitions: await c.repos.settings.listChurnDefinitions(),
    };
  });
}
