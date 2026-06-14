/**
 * Phase A — Connector health HTTP surface.
 *
 *   GET  /api/v1/connector-health         all connectors for current user
 *   POST /api/v1/connector-health/probe   re-run probes synchronously
 *
 * Output is intentionally flat so the Settings page can render a status pill
 * + recovery hint without extra round-trips. Each connector returns:
 *   { connectorId, state, latencyMs, detail, recovery, metadata }
 */
import type { FastifyInstance } from "fastify";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";

export function registerConnectorHealthRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/connector-health", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const items = await c.health.listLatest(req.user.id);
    return { items };
  });

  app.post("/api/v1/connector-health/probe", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const google = await c.health.probeGoogle(req.user.id);
    const integrations = await c.health.probeIntegrations(req.user.id);
    return { items: [google, ...integrations] };
  });
}
