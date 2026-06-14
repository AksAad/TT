import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import { CsvConnector } from "@verakis/connectors";
import type { Container } from "../../container";
import { requireRole } from "../auth";

export function registerIntegrationRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/integrations", async () => {
    const items = await c.repos.integrations.list();
    const available = c.connectors.map((conn) => ({
      id: conn.manifest.id,
      name: conn.manifest.name,
      version: conn.manifest.version,
      capabilities: conn.manifest.capabilities ?? [],
    }));
    return { items, available };
  });

  app.post("/api/v1/integrations", { preHandler: requireRole("admin") }, async (req, reply) => {
    const body = z
      .object({
        connectorId: z.string().min(1),
        name: z.string().min(1),
        settings: z.record(z.unknown()).default({}),
      })
      .parse(req.body);
    const conn = c.connectors.find((x) => x.manifest.id === body.connectorId);
    if (!conn) throw Errors.notFound("Connector", body.connectorId);
    const created = await c.repos.integrations.insert(body);
    reply.code(201);
    return created;
  });

  app.patch("/api/v1/integrations/:id", { preHandler: requireRole("admin") }, async (req) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({ enabled: z.boolean().optional(), settings: z.record(z.unknown()).optional() })
      .parse(req.body);
    const updated = await c.repos.integrations.update(id, body);
    if (!updated) throw Errors.notFound("Integration", id);
    return updated;
  });

  app.post("/api/v1/integrations/:id/sync", { preHandler: requireRole("cs_manager") }, async (req) => {
    const { id } = req.params as { id: string };
    const integration = await c.repos.integrations.get(id);
    if (!integration) throw Errors.notFound("Integration", id);
    const conn = c.connectors.find((x) => x.manifest.id === integration.connectorId);
    if (!conn) throw Errors.notFound("Connector", integration.connectorId);
    try {
      await conn.connect({
        secrets: (integration.settings.secrets as Record<string, string>) ?? {},
        settings: integration.settings,
      });
      const result = await conn.sync(integration.syncCursor);
      const summary = await c.ingestion.apply(result, conn.manifest.id);
      await c.repos.integrations.recordSync(id, "success", null, result.cursor ?? null);
      await c.audit.record({
        actorType: "user",
        actorId: req.user!.id,
        action: "integration.sync",
        trigger: "manual",
        accountId: null,
        inputs: { integrationId: id, connector: conn.manifest.id },
        outputs: { ...summary } as Record<string, unknown>,
        approvalDecision: "not_required",
        outcome: "success",
      });
      return { ...summary };
    } catch (err) {
      const msg = (err as Error).message;
      await c.repos.integrations.recordSync(id, "failed", msg, null);
      throw Errors.integrationFailure(conn.manifest.id, msg);
    }
  });

  app.post("/api/v1/integrations/csv/upload", { preHandler: requireRole("cs_manager") }, async (req) => {
    const body = z.object({ content: z.string().min(1) }).parse(req.body);
    const csv = new CsvConnector();
    const { rows, errors } = csv.loadCsv(body.content);
    await csv.connect({ secrets: {}, settings: {} });
    const result = await csv.sync(null);
    const summary = await c.ingestion.apply(result, "csv");
    await c.audit.record({
      actorType: "user",
      actorId: req.user!.id,
      action: "integration.csv_upload",
      trigger: "manual",
      accountId: null,
      inputs: { rows },
      outputs: { ...summary, parseErrors: errors.length },
      approvalDecision: "not_required",
      outcome: "success",
    });
    return { rows, errors, accounts: summary.accounts, signals: summary.signals };
  });
}
