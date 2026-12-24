import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import { CsvConnector, createBuiltinConnectors, csvFields, parseCsv } from "@verakis/connectors";
import type { Container } from "../../container";
import { requireRole } from "../auth";

import { protect, reveal, validateConnector } from "../../services/connector-settings";
import type { IntegrationConfig } from "@verakis/core";

function publicItem({settings: _, ...item}: IntegrationConfig & {syncCursor:string|null}) {
  const {syncCursor: __, ...safe} = item;
  return { ...safe, settings: {} };
}

export function registerIntegrationRoutes(app: FastifyInstance, c: Container): void {
  const key = c.config.ENCRYPTION_KEY;
  const seal = (connectorId:string, settings:Record<string,unknown>) =>
    protect({...settings, workspace:c.workspaceId, connectorId},key);
  const busy = new Set<string>();
  app.addHook("onReady", async () => {
    if (!key || key === "0".repeat(64)) return;
    for (const row of await c.repos.integrations.list()) {
      if (!row.settings.encrypted && Object.keys(row.settings).length)
        await c.repos.integrations.update(row.id, {settings:seal(row.connectorId,row.settings)});
    }
  });

  app.get("/api/v1/integrations", async () => {
    const items = await c.repos.integrations.list();
    const available = c.connectors.map((conn) => ({
      id: conn.manifest.id,
      name: conn.manifest.name,
      version: conn.manifest.version,
      capabilities: conn.manifest.capabilities ?? [],
    }));
    return { items: items.map(publicItem), available };
  });

  app.post("/api/v1/integrations", { preHandler: requireRole("admin") }, async (req, reply) => {
    const body = z
      .object({
        connectorId: z.string().min(1),
        name: z.string().trim().min(1).max(120),
        settings: z.record(z.unknown()).default({}),
      })
      .parse(req.body);
    const conn = c.connectors.find((x) => x.manifest.id === body.connectorId);
    if (!conn) throw Errors.notFound("Connector", body.connectorId);
    const secrets = validateConnector(body.connectorId, body.settings);
    const created = await c.repos.integrations.insert({...body, settings:seal(body.connectorId,{secrets})});
    reply.code(201);
    return publicItem(created);
  });

  app.patch("/api/v1/integrations/:id", { preHandler: requireRole("admin") }, async (req) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({ enabled: z.boolean().optional(), settings: z.record(z.unknown()).optional() })
      .parse(req.body);
    if (busy.has(id)) throw Errors.validation("Wait for the active sync before changing settings.");
    if (body.settings) {
      const row = await c.repos.integrations.get(id);
      if (!row) throw Errors.notFound("Integration", id);
      body.settings = seal(row.connectorId,{secrets:validateConnector(row.connectorId,body.settings)});
    }
    const updated = await c.repos.integrations.update(id, body);
    if (!updated) throw Errors.notFound("Integration", id);
    return publicItem(updated);
  });

  app.post("/api/v1/integrations/:id/sync", { preHandler: requireRole("cs_manager") }, async (req) => {
    const { id } = req.params as { id: string };
    const integration = await c.repos.integrations.get(id);
    if (!integration) throw Errors.notFound("Integration", id);
    if (!integration.enabled) throw Errors.validation("Enable this connector before syncing.");
    if (busy.has(id)) throw Errors.validation("This integration is already syncing.");
    const conn = createBuiltinConnectors().find((x) => x.manifest.id === integration.connectorId);
    if (!conn) throw Errors.notFound("Connector", integration.connectorId);
    busy.add(id);
    try {
      const saved = reveal(integration.settings,key);
      if (!c.workspaceId || saved.workspace !== c.workspaceId || saved.connectorId !== integration.connectorId)
        throw Errors.validation("Connection belongs to a different workspace or provider.");
      const secrets = validateConnector(integration.connectorId, saved);
      await conn.connect({ secrets, settings:{} });
      const result = await conn.sync(integration.syncCursor);
      const summary = await c.ingestion.apply(result, conn.manifest.id);
      const partial = summary.warnings.length > 0;
      await c.repos.integrations.recordSync(id, partial ? "failed" : "success",
        partial ? "Incomplete sync. Check field mappings and retry." : null, result.cursor ?? null);
      await c.audit.record({
        actorType: "user",
        actorId: req.user!.id,
        action: "integration.sync",
        trigger: "manual",
        accountId: null,
        inputs: { integrationId: id, connector: conn.manifest.id },
        outputs: { ...summary } as Record<string, unknown>,
        approvalDecision: "not_required",
        outcome: partial ? "failure" : "success",
      });
      return { ...summary };
    } catch (err) {
      const msg = /HTTP (401|403)/.test(String(err))
        ? "Authorization failed. Replace credentials and retry."
        : "Sync failed. Check credentials, access and network, then retry.";
      await c.repos.integrations.recordSync(id, "failed", msg, integration.syncCursor);
      throw Errors.integrationFailure(conn.manifest.id, msg);
    } finally {
      busy.delete(id);
      await conn.disconnect();
    }
  });

  app.post("/api/v1/integrations/csv/upload", { preHandler: requireRole("cs_manager") }, async (req) => {
    const body = z.object({ content:z.string().min(1).max(5_000_000), mapping:z.array(z.string().max(100)).max(100).optional(),
      preview:z.boolean().default(false) }).strict().parse(req.body);
    let table: string[][];
    try { table = parseCsv(body.content); }
    catch (err) { throw Errors.validation((err as Error).message); }
    if (!table.length || table.length > 5001 || table[0].length > 100 || body.content.includes("\0"))
      throw Errors.validation("Use a CSV with 1–5,000 data rows and at most 100 columns.");
    const fields = csvFields();
    const headers = table[0].map(h=>h.trim());
    const mapping = body.mapping ?? headers.map(h=>{
      const name = h.toLowerCase().replace(/[ -]+/g, "_");
      return fields.includes(name) ? name : ["company","company_name","name"].includes(name) ? "account_name" : "";
    });
    if (!body.preview && !body.mapping && mapping.includes(""))
      throw Errors.validation("Review unmapped columns in Imports before uploading.");
    const csv = new CsvConnector();
    const { rows, errors } = csv.loadCsv(body.content, mapping);
    if (body.preview) return {headers, fields, mapping, sample:table[1] ?? [], rows,
      total:table.length-1, errors:errors.slice(0,30), errorCount:errors.length};
    if (!rows || errors.length) throw Errors.validation("Correct all validation errors before importing.", {errors:errors.slice(0,30)});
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
      outcome: summary.warnings.length ? "failure" : "success",
    });
    return { rows, errors: summary.warnings, accounts: summary.accounts, signals: summary.signals };
  });
}
