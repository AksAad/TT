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
      .strict().parse(req.body);
    const current={...c.thresholds};
    const next=z.object({
      outreachRiskThreshold:z.number().min(0).max(100),
      criticalRiskThreshold:z.number().min(0).max(100),
    }).refine(v=>v.criticalRiskThreshold>=v.outreachRiskThreshold,
      "Critical risk must be at least the outreach threshold.").parse({...current,...body});
    await c.repos.settings.set(SETTINGS_KEY,next);
    Object.assign(c.thresholds,next);
    await c.audit.record({actorType:"user",actorId:req.user!.id,action:"settings.thresholds_changed",
      trigger:"manual",accountId:null,inputs:current,outputs:next,approvalDecision:"not_required",outcome:"success"});
    return {
      ...next,
      aiProvider: c.config.AI_PROVIDER,
      churnDefinitions: await c.repos.settings.listChurnDefinitions(),
    };
  });
}
