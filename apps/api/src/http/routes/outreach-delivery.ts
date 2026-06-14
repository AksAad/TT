/**
 * EP2: deliver an approved outreach into the user's mail client.
 * - When Google is connected: creates a Gmail DRAFT (never sends) and returns
 *   the openUrl so the SPA can open Gmail with the draft loaded.
 * - Otherwise returns a mailto: link the SPA opens in the OS default mail app.
 *
 * Either way the audit log captures that the user chose to deliver via Gmail
 * or via mailto, but the act of *sending* always remains a human action inside
 * Gmail / Outlook.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { createGmailDraft, outlookMailtoLink } from "../../integrations/google";

export function registerOutreachDeliveryRoutes(app: FastifyInstance, c: Container): void {
  app.post(
    "/api/v1/outreach/:id/deliver",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      const { id } = req.params as { id: string };
      if (!req.user) throw Errors.unauthorized();
      const body = z
        .object({
          channel: z.enum(["gmail", "outlook_mailto"]).default("gmail"),
          to: z.string().email(),
        })
        .parse(req.body);

      const outreach = await c.repos.outreach.get(id);
      if (!outreach) throw Errors.notFound("OutreachDraft", id);
      if (outreach.status !== "approved") {
        throw Errors.validation(
          `Outreach must be approved before delivery (current: ${outreach.status})`,
          { id, status: outreach.status }
        );
      }

      if (body.channel === "gmail") {
        const token = await c.google.getStoredToken(req.user.id);
        if (!token) {
          throw Errors.validation("Google account is not connected", {
            recovery: "Connect your Google account in Settings, then retry.",
          });
        }
        const accessToken = await c.google.getAccessToken(req.user.id);
        const fromEmail = token.email ?? req.user.email;
        const draft = await createGmailDraft(
          accessToken,
          fromEmail,
          body.to,
          outreach.subject,
          outreach.body,
          c.config.AI_EMAIL_SIGNATURE,
        );
        await c.audit.record({
          actorType: "user",
          actorId: req.user.id,
          action: "outreach.delivered",
          trigger: "manual",
          accountId: outreach.accountId,
          inputs: { outreachId: id, channel: "gmail", to: body.to },
          outputs: { draftId: draft.draftId, openUrl: draft.openUrl },
          approvalDecision: "approved",
          outcome: "success",
        });
        return { channel: "gmail" as const, draftId: draft.draftId, openUrl: draft.openUrl };
      }

      const link = outlookMailtoLink(body.to, outreach.subject, outreach.body, c.config.AI_EMAIL_SIGNATURE);
      await c.audit.record({
        actorType: "user",
        actorId: req.user.id,
        action: "outreach.delivered",
        trigger: "manual",
        accountId: outreach.accountId,
        inputs: { outreachId: id, channel: "outlook_mailto", to: body.to },
        outputs: { openUrl: link },
        approvalDecision: "approved",
        outcome: "success",
      });
      return { channel: "outlook_mailto" as const, openUrl: link };
    }
  );
}
