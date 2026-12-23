/**
 * EP3: Schedule Call (Google Calendar primary, Teams deep-link fallback).
 *
 * POST /api/v1/accounts/:id/schedule-call
 *   Inputs: { startTime, endTime, attendees, agenda, provider? }
 *   - When the user has connected Google AND provider !== "teams_deeplink":
 *     creates a real Calendar event with a Meet link, persists to scheduled_calls,
 *     records audit. Returns the event details + meetLink.
 *   - Otherwise returns a Teams deep-link the SPA opens — still persists the
 *     scheduled_calls row marked provider="teams_deeplink".
 *
 * Require verified availability before writing a Google event.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { createCalendarEvent, getBusyIntervals, teamsMeetingDeepLink } from "../../integrations/google";

export function registerScheduleRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/accounts/:id/calls", async (req) => {
    const { id } = z.object({id:z.string().uuid()}).parse(req.params);
    if (!(await c.repos.accounts.get(id))) throw Errors.notFound("Account", id);
    return { items: await c.repos.scheduledCalls.listForAccount(id) };
  });

  app.post(
    "/api/v1/accounts/:id/schedule-call",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      const { id } = z.object({id:z.string().uuid()}).parse(req.params);
      if (!req.user) throw Errors.unauthorized();
      const account = await c.repos.accounts.get(id);
      if (!account) throw Errors.notFound("Account", id);

      const body = z
        .object({
          startTime: z.string().datetime({offset:true}),
          endTime: z.string().datetime({offset:true}),
          attendees: z.array(z.string().email()).max(49).default([]),
          agenda: z.string().min(1),
          subject: z.string().min(1).default(`Customer Success Review — ${account.name}`),
          provider: z.enum(["google", "teams_deeplink"]).optional(),
          outreachId: z.string().uuid().optional(),
        })
        .parse(req.body);

      if (Date.parse(body.startTime)<=Date.now() || Date.parse(body.endTime)<=Date.parse(body.startTime))
        throw Errors.validation("Choose a future time and a later end time.");
      if (body.outreachId && (await c.repos.outreach.get(body.outreachId))?.accountId!==id)
        throw Errors.validation("Outreach does not belong to this account.");
      const policy=await c.repos.approvalPolicies.resolve(req.user.id,"schedule.book_call",id);
      if (policy?.mode==="block") throw Errors.forbidden("book this call under the current policy");
      const preferGoogle = body.provider !== "teams_deeplink" && c.google.available();
      const googleConnected = preferGoogle && (await c.google.getStoredToken(req.user.id)) !== null;

      if (googleConnected) {
        const accessToken = await c.google.getAccessToken(req.user.id);
        const busy = await getBusyIntervals(accessToken, body.startTime, body.endTime, body.attendees)
          .catch(()=>{throw Errors.validation("Could not verify availability. Check calendar permissions.");});
        if (busy.length) throw Errors.validation("Calendar conflict. Choose a different slot.");
        const event = await createCalendarEvent(accessToken, {
          bookingKey: [req.user.id,id,Date.parse(body.startTime)].join("/"),
          summary: body.subject,
          description: body.agenda,
          startTime: body.startTime,
          endTime: body.endTime,
          attendees: body.attendees,
        });
        const stored = await c.repos.scheduledCalls.insert({
          accountId: id,
          subject: body.subject,
          eventLink: event.htmlLink,
          outreachId: body.outreachId ?? null,
          provider: "google",
          externalEventId: event.eventId,
          startTime: event.startTime,
          endTime: event.endTime,
          attendees: body.attendees,
          agenda: body.agenda,
          meetLink: event.meetLink,
          createdBy: req.user.id,
        });
        await c.audit.record({
          actorType: "user",
          actorId: req.user.id,
          action: "call.scheduled",
          trigger: "manual",
          accountId: id,
          inputs: { provider: "google", subject: body.subject, attendees: body.attendees },
          outputs: { eventId: event.eventId, meetLink: event.meetLink, conflicts: busy.length },
          approvalDecision: "approved",
          outcome: "success",
        });
        return {
          ...stored,
          eventLink: event.htmlLink,
          conflictsDetected: busy.length,
          deepLink: null as string | null,
        };
      }

      // Fallback: Teams deep-link. We still persist the intent for the audit trail.
      const link = teamsMeetingDeepLink(body.subject, body.startTime, body.endTime, body.attendees, body.agenda);
      const stored = await c.repos.scheduledCalls.insert({
        accountId: id,
        subject: body.subject,
        eventLink: null,
        outreachId: body.outreachId ?? null,
        provider: "teams_deeplink",
        externalEventId: null,
        startTime: body.startTime,
        endTime: body.endTime,
        attendees: body.attendees,
        agenda: body.agenda,
        meetLink: link,
        createdBy: req.user.id,
      });
      await c.audit.record({
        actorType: "user",
        actorId: req.user.id,
        action: "call.scheduled",
        trigger: "manual",
        accountId: id,
        inputs: { provider: "teams_deeplink", subject: body.subject },
        outputs: { deepLink: link },
        approvalDecision: "approved",
        outcome: "success",
      });
      return { ...stored, eventLink: null, conflictsDetected: 0, deepLink: link };
    }
  );
}
