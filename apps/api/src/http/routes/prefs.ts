/**
 * EP8: per-user UI preferences (theme tri-state + sidebar collapsed state).
 * Kept on the server so preferences follow the user across devices.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";

export function registerPrefsRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/me/preferences", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    return c.repos.userPrefs.get(req.user.id);
  });

  app.patch("/api/v1/me/preferences", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const body = z
      .object({
        theme: z.enum(["light", "dark"]).optional(),
        sidebarCollapsed: z.boolean().optional(),
      })
      .parse(req.body);
    return c.repos.userPrefs.save(req.user.id, body);
  });
}
