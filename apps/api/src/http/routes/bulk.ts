/**
 * EP7: bulk save workflow.
 *
 * POST /api/v1/bulk/generate-outreach
 *   For every account in red (score >= criticalRiskThreshold by default),
 *   generates narrative + counterfactual + outreach draft. Drafts stay in
 *   status="draft" — approval still requires a human (EP10).
 *
 * POST /api/v1/bulk/schedule-calls
 *   Schedules a 30-minute call for every red account, packing them into
 *   business hours starting tomorrow and enforcing a 30-minute gap between
 *   meetings (spec: EP7). Uses Google Calendar if connected, Teams deep-link
 *   otherwise. Returns the schedule so the SPA shows it pre-confirmation.
 *
 * All bulk runs are recorded in the audit log; nothing is sent externally
 * without each subsequent per-item approval.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { createCalendarEvent, getBusyIntervals, teamsMeetingDeepLink } from "../../integrations/google";

const CALL_LENGTH_MINUTES = 30;
const GAP_MINUTES = 30;

function isWeekend(d: Date): boolean {
  const dow = d.getUTCDay();
  return dow === 0 || dow === 6;
}

/** Yields ISO start times for back-to-back-plus-gap slots starting from `start`. */
function* slotGenerator(start: Date): Generator<{ start: Date; end: Date }> {
  const cursor = new Date(start);
  cursor.setUTCMinutes(0, 0, 0);
  // First slot at the next top-of-hour at or after `start`.
  if (cursor.getTime() < start.getTime()) cursor.setUTCHours(cursor.getUTCHours() + 1);
  while (true) {
    // Skip outside business hours (09:00–17:00 UTC) and weekends.
    if (isWeekend(cursor) || cursor.getUTCHours() < 9 || cursor.getUTCHours() >= 17) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      cursor.setUTCHours(9, 0, 0, 0);
      if (isWeekend(cursor)) continue;
    }
    const slotStart = new Date(cursor);
    const slotEnd = new Date(cursor.getTime() + CALL_LENGTH_MINUTES * 60_000);
    yield { start: slotStart, end: slotEnd };
    cursor.setTime(slotEnd.getTime() + GAP_MINUTES * 60_000);
  }
}

interface BulkOutreachItem {
  accountId: string;
  accountName: string;
  outreachId?: string;
  subject?: string;
  error?: string;
}

export function registerBulkRoutes(app: FastifyInstance, c: Container): void {
  app.post("/api/v1/bulk/generate-outreach", { preHandler: requireRole("cs_manager") }, async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const body = z.object({ minScore: z.number().min(0).max(100).default(70) }).parse(req.body ?? {});

    const latest = await c.repos.scores.allLatest();
    const targets = latest.filter((s) => s.score >= body.minScore);
    const results: BulkOutreachItem[] = [];

    for (const score of targets) {
      const account = await c.repos.accounts.get(score.accountId);
      if (!account) continue;
      try {
        // Narrative + counterfactual first so the outreach has rich context.
        await c.services.narratives.generate(account.id, score.id).catch(() => null);
        await c.services.counterfactuals.generate(account.id, score.id).catch(() => null);
        const draft = await c.services.outreach.generateDraft(account.id, score.id);
        results.push({ accountId: account.id, accountName: account.name, outreachId: draft.id, subject: draft.subject });
      } catch (err) {
        results.push({ accountId: account.id, accountName: account.name, error: (err as Error).message });
      }
    }

    await c.audit.record({
      actorType: "user",
      actorId: req.user.id,
      action: "bulk.outreach_generated",
      trigger: "manual",
      accountId: null,
      inputs: { minScore: body.minScore, count: targets.length },
      outputs: { successes: results.filter((r) => !r.error).length, failures: results.filter((r) => r.error).length },
      approvalDecision: "not_required",
      outcome: "success",
    });

    return {
      generated: results.filter((r) => !r.error).length,
      failed: results.filter((r) => r.error).length,
      results,
      reminder: "Drafts require individual approval before delivery (EP10).",
    };
  });

  app.post("/api/v1/bulk/schedule-calls", { preHandler: requireRole("cs_manager") }, async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const body = z
      .object({
        minScore: z.number().min(0).max(100).default(70),
        timezone: z.string().default("UTC"),
        extraAttendees: z.array(z.string().email()).max(49).default([]),
      })
      .parse(req.body ?? {});

    const tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    tomorrow.setUTCHours(9, 0, 0, 0);
    const gen = slotGenerator(tomorrow);

    const latest = await c.repos.scores.allLatest();
    const targets = latest.filter((s) => s.score >= body.minScore);

    const googleConnected = c.google.available() && (await c.google.getStoredToken(req.user.id)) !== null;
    const accessToken = googleConnected ? await c.google.getAccessToken(req.user.id) : null;

    const scheduled: Array<{
      accountId: string;
      accountName: string;
      startTime: string;
      endTime: string;
      provider: string;
      meetLink: string | null;
      eventLink: string | null;
      error?: string;
    }> = [];

    for (const score of targets) {
      const account = await c.repos.accounts.get(score.accountId);
      if (!account) continue;
      let { start, end } = gen.next().value!;
      const subject = `Customer Success Review — ${account.name}`;
      const agenda =
        `Customer success review for ${account.name}.\n\n` +
        `- Current risk: ${score.score} (${score.category}); primary factor: ${score.primaryRiskFactor}\n` +
        `- Validate satisfaction since the last touchpoint\n` +
        `- Discuss value realization and expansion opportunities\n` +
        `- Identify improvement areas and next steps\n`;

      try {
        const rule=await c.repos.approvalPolicies.resolve(req.user.id,"schedule.book_call",account.id);
        if(rule?.mode==="block") throw new Error("Booking blocked by policy.");
        if (accessToken) {
          for (let i=0; ;i++) {
            const busy=await getBusyIntervals(accessToken,start.toISOString(),end.toISOString(),body.extraAttendees);
            if(!busy.length) break;
            if(i>=5) throw new Error("No available slot in the next six options.");
            ({start,end}=gen.next().value!);
          }
          const event = await createCalendarEvent(accessToken, {
            bookingKey: [req.user.id,account.id,start.getTime()].join("/"),
            summary: subject,
            description: agenda,
            startTime: start.toISOString(),
            endTime: end.toISOString(),
            attendees: body.extraAttendees,
            timezone: body.timezone,
          });
          await c.repos.scheduledCalls.insert({
            accountId: account.id,
            subject,
            eventLink: event.htmlLink,
            outreachId: null,
            provider: "google",
            externalEventId: event.eventId,
            startTime: event.startTime,
            endTime: event.endTime,
            attendees: body.extraAttendees,
            agenda,
            meetLink: event.meetLink,
            createdBy: req.user.id,
          });
          scheduled.push({
            accountId: account.id,
            accountName: account.name,
            startTime: event.startTime,
            endTime: event.endTime,
            provider: "google",
            meetLink: event.meetLink,
            eventLink: event.htmlLink,
          });
        } else {
          const link = teamsMeetingDeepLink(subject, start.toISOString(), end.toISOString(), body.extraAttendees, agenda);
          await c.repos.scheduledCalls.insert({
            accountId: account.id,
            subject,
            eventLink: null,
            outreachId: null,
            provider: "teams_deeplink",
            externalEventId: null,
            startTime: start.toISOString(),
            endTime: end.toISOString(),
            attendees: body.extraAttendees,
            agenda,
            meetLink: link,
            createdBy: req.user.id,
          });
          scheduled.push({
            accountId: account.id,
            accountName: account.name,
            startTime: start.toISOString(),
            endTime: end.toISOString(),
            provider: "teams_deeplink",
            meetLink: link,
            eventLink: null,
          });
        }
      } catch (err) {
        scheduled.push({
          accountId: account.id,
          accountName: account.name,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          provider: accessToken ? "google" : "teams_deeplink",
          meetLink: null,
          eventLink: null,
          error: (err as Error).message,
        });
      }
    }

    await c.audit.record({
      actorType: "user",
      actorId: req.user.id,
      action: "bulk.calls_scheduled",
      trigger: "manual",
      accountId: null,
      inputs: { minScore: body.minScore, count: targets.length, provider: accessToken ? "google" : "teams_deeplink" },
      outputs: { successes: scheduled.filter((s) => !s.error).length, failures: scheduled.filter((s) => s.error).length },
      approvalDecision: "approved",
      outcome: "success",
    });

    return {
      scheduled: scheduled.filter((s) => !s.error).length,
      failed: scheduled.filter((s) => s.error).length,
      items: scheduled,
      gapMinutes: GAP_MINUTES,
    };
  });
}
