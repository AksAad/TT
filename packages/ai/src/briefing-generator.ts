/**
 * Landing-page briefing generator.
 *
 * Produces a multi-section, time-aware morning brief for the Verakion landing
 * snapshot. The LLM voice is direct and operator-grade — confident, action-
 * oriented, no hedging. The deterministic fallback is structurally identical
 * (same sections, same data) so a quota outage degrades to terse facts rather
 * than a generic mail-merge greeting.
 *
 * Sections:
 *   1. Greeting       — "Good morning, Akshat. It's Wednesday, June 14."
 *                       + brief mention of a holiday or quarter-boundary
 *                         when relevant.
 *   2. State of the   — "X accounts need attention. $Y MRR at risk."
 *      world
 *   3. Already done   — list of pending actions Verakion has prepared.
 *   4. Recommendations — 2-4 specific recommendations ranked by impact,
 *                        each with account name, one-line reason, one-line
 *                        recommended action.
 *   5. Cost of        — single sentence with total MRR at risk.
 *      inaction
 */

import { AIProvider } from "@verakis/core";
import { embedContext } from "./context";
import { PROMPT_VERSIONS } from "./generators";
import type { LlmChatClient, LlmChatMessage } from "./llm-client";

export interface BriefingTopAccount {
  name: string;
  score: number;
  primaryRiskFactor: string;
  /** Optional richer fields surfaced by VerakionService.landingSnapshot. */
  mrr?: number;
  renewalDate?: string | null;
  daysToRenewal?: number | null;
  impactScore?: number;
}

/**
 * Compact "what changed since last session" digest. Optional; omitted (or
 * hasActivity=false) means the briefing skips the "Since last session" section
 * — e.g. on a first-ever login. Kept structurally minimal so @verakis/ai does
 * not depend on the API's session-digest service.
 */
export interface BriefingSessionDigest {
  /** Net change in MRR-at-risk since last session (positive = more exposed). */
  mrrDelta: number;
  /** Accounts that crossed into amber/red since last session. */
  newRisks: Array<{ name: string; currentScore: number; mrr: number }>;
  /** Accounts whose risk meaningfully improved since last session. */
  improved: Array<{ name: string; currentScore: number; delta: number }>;
  /** Operator actions Verakion ran since last session. */
  actionsTaken: Array<{ kind: string; title: string }>;
  /** True when there is anything worth surfacing. */
  hasActivity: boolean;
}

export interface BriefingGenerationInput {
  userName: string | null;
  timeOfDay: "morning" | "afternoon" | "evening";
  atRiskCount: number;
  mrrAtRisk: number;
  pendingOutreach: number;
  pendingCalls: number;
  pendingEscalations: number;
  /** Top at-risk accounts. The generator uses the first 3-4. */
  topAccounts: BriefingTopAccount[];
  /**
   * Concrete activity Verakion has already staged for this user, used by the
   * "Already prepared" section so it states actual numbers (drafts prepared,
   * scheduled call times, tasks created) rather than the pending-approval
   * counts. Optional — falls back to the pending counts when absent.
   */
  prepared?: {
    draftsPrepared: number;
    tasksCreated: number;
    /** Human-readable scheduled call times, e.g. "Tue 10:00 AM with Acme". */
    scheduledCalls: string[];
  };
  /** What changed since the user's previous session. */
  digest?: BriefingSessionDigest;
  /**
   * ISO timestamp for "now". The deterministic branch derives weekday + date
   * + holiday detection from this; the LLM branch passes it through so the
   * model anchors to the actual day. Defaults to new Date() when omitted.
   */
  now?: string;
}

export interface BriefingGenerationResult {
  /** Full multi-section briefing as markdown (FE primary content). */
  text: string;
  /** Same value as text — convenience alias for the SPA's existing `greeting` field. */
  greeting: string;
  /** YYYY-MM-DD. */
  date: string;
  /** Monday / Tuesday / ... */
  dayOfWeek: string;
  timeOfDay: "morning" | "afternoon" | "evening";
  /** Holidays / business events relevant to the date, plain English. */
  holidays: string[];
  generatedBy: string;
  promptVersion: string;
  modelVersion: string;
  source: "llm" | "deterministic";
}

// ---------------------------------------------------------------------------
// System prompt — operator voice.
// ---------------------------------------------------------------------------
const BRIEFING_SYSTEM = `You are Verakion, briefing a busy Customer Success Manager at the start of
their workday. The CSM is an authority figure. Your job is to tell them what
matters in 60 seconds.

REVENUE FIRST
The VERY FIRST sentence MUST lead with the dollar figure of recurring revenue
at risk, not the account count. Use this exact shape:
  "$83K in recurring revenue is exposed across 4 accounts."
Then, and only then, give the time-aware greeting context. If nothing is at
risk, open with a single calm line saying no accounts are flagged in the available data.

Write the briefing as markdown with these sections in this order:

1. Revenue-first opener (above) immediately followed by a time-aware greeting
   clause ("Good morning, Akshat — it's Wednesday, June 14"). Address by first
   name when provided. If the date is a US federal holiday (Memorial Day,
   Independence Day, Labor Day, Thanksgiving, Christmas) or a fiscal-quarter
   boundary, mention it in one short clause.

2. **Since last session.** ONLY when prior-activity data is provided. One to
   three sentences: what changed (accounts that newly crossed into risk, the
   net change in revenue exposure), and what you already handled (drafts
   prepared, calls booked, tasks created) in the interim. Skip this section
   entirely if there was no prior session or nothing changed.

3. **Already prepared.** One sentence stating the ACTUAL specifics you have
   staged: the number of drafts prepared, the scheduled call times, the number
   of tasks created. Use the concrete numbers provided. Skip if nothing is
   prepared.

4. **What to act on next.** A numbered list of 2 to 4 accounts ranked by
   impact (risk x MRR x renewal proximity). For each: account name in bold,
   one-line reason citing a real signal, one-line recommended action ("draft
   outreach", "book a 30-min review", "escalate"). The first item is the
   highest priority.

5. **Cost of inaction.** One sentence in business terms: total MRR exposed
   and what acting today protects.

Close with exactly this line on its own:
  "Need anything changed? Tell me and I will handle it."

VOICE
Confident, commercially aware, proactive — a sharp operator who already did the
homework. Lead with money. Real numbers and dollar figures. Past tense for what
you already handled; imperative for recommendations. Professional, no gimmicks.
No hedging ("perhaps", "might", "I'd suggest"). No emoji. No exclamation
points. No buzzwords.`;

const BRIEFING_MODEL_DEFAULT = "anthropic/claude-sonnet-4.5";

export class BriefingGenerator {
  constructor(
    private readonly provider: AIProvider,
    private readonly llm: LlmChatClient | null = null,
    private readonly model: string = BRIEFING_MODEL_DEFAULT,
  ) {}

  async generate(input: BriefingGenerationInput): Promise<BriefingGenerationResult> {
    const nowDate = input.now ? new Date(input.now) : new Date();
    const dateMeta = describeDate(nowDate, input.timeOfDay);

    // Pass dateMeta into the context so the LLM anchors to the actual day +
    // surfaces the holiday clause itself. The deterministic branch builds the
    // briefing locally from the same dateMeta.
    const context: Record<string, unknown> = {
      ...input,
      currentDate: dateMeta.iso,
      dayOfWeek: dateMeta.dayOfWeek,
      monthDay: dateMeta.monthDay,
      holidays: dateMeta.holidays,
      year: dateMeta.year,
    };
    const userPrompt = `Write the morning briefing for today.\n${embedContext(context)}`;

    if (this.llm && this.llm.available()) {
      const messages: LlmChatMessage[] = [
        { role: "system", content: BRIEFING_SYSTEM },
        { role: "user", content: userPrompt },
      ];
      try {
        const res = await this.llm.chat({
          model: this.model,
          messages,
          max_tokens: 600,
          temperature: 0.5,
        });
        const text = (res.message.content ?? "").trim();
        if (text.length > 0) {
          return {
            text,
            greeting: text,
            date: dateMeta.iso,
            dayOfWeek: dateMeta.dayOfWeek,
            timeOfDay: input.timeOfDay,
            holidays: dateMeta.holidays,
            generatedBy: `${this.llm.name}:${this.model}`,
            promptVersion: PROMPT_VERSIONS.briefing,
            modelVersion: this.model,
            source: "llm",
          };
        }
      } catch {
        // Fall through to deterministic.
      }
    }

    const det = await this.provider.generate({
      purpose: "narrative",
      system: "Echo the user prompt verbatim.",
      prompt: "deterministic-briefing",
      maxTokens: 200,
    });
    const text = buildDeterministicBriefing(input, dateMeta);
    return {
      text,
      greeting: text,
      date: dateMeta.iso,
      dayOfWeek: dateMeta.dayOfWeek,
      timeOfDay: input.timeOfDay,
      holidays: dateMeta.holidays,
      generatedBy: `${this.provider.manifest.id}:${det.model || "briefing-fallback"}`,
      promptVersion: PROMPT_VERSIONS.briefing,
      modelVersion: det.model || "briefing-fallback",
      source: "deterministic",
    };
  }
}

// ---------------------------------------------------------------------------
// Deterministic fallback — multi-section, same shape as the LLM output. Used
// when the LLM is down or unconfigured. Pure formatting, no LLM round-trip.
// ---------------------------------------------------------------------------
export function buildDeterministicBriefing(
  input: BriefingGenerationInput,
  dateMeta: DateMeta,
): string {
  const first = (input.userName ?? "").trim().split(/\s+/)[0] || "there";
  const tod = capitalise(input.timeOfDay);
  const holidayClause = dateMeta.holidays.length > 0 ? ` (${dateMeta.holidays.join(", ")})` : "";
  const greetingClause = `Good ${tod.toLowerCase()}, ${first} — it's ${dateMeta.dayOfWeek}, ${dateMeta.monthDay}${holidayClause}.`;
  const closer = "Need anything changed? Tell me and I will handle it.";
  const lines: string[] = [];

  // 1. Revenue-first opener.
  if (input.atRiskCount === 0) {
    lines.push(`No accounts are flagged in the available data. ${greetingClause}`);
    const since = buildSinceSection(input.digest);
    if (since.length > 0) {
      lines.push("");
      lines.push(...since);
    }
    lines.push("");
    lines.push(closer);
    return lines.join("\n");
  }
  lines.push(
    `${formatMRR(input.mrrAtRisk)} in recurring revenue is exposed across ${input.atRiskCount} ${pluralise(input.atRiskCount, "account")}. ${greetingClause}`,
  );

  // 2. Since last session.
  const since = buildSinceSection(input.digest);
  if (since.length > 0) {
    lines.push("");
    lines.push(...since);
  }

  // 3. Already prepared — actual specifics when available, pending counts else.
  const preparedBits: string[] = [];
  if (input.prepared) {
    if (input.prepared.draftsPrepared > 0)
      preparedBits.push(`${input.prepared.draftsPrepared} ${pluralise(input.prepared.draftsPrepared, "outreach draft")}`);
    if (input.prepared.scheduledCalls.length > 0)
      preparedBits.push(
        `${input.prepared.scheduledCalls.length} ${pluralise(input.prepared.scheduledCalls.length, "call")} booked (${input.prepared.scheduledCalls.slice(0, 3).join("; ")})`,
      );
    if (input.prepared.tasksCreated > 0)
      preparedBits.push(`${input.prepared.tasksCreated} ${pluralise(input.prepared.tasksCreated, "follow-up task")}`);
  } else {
    if (input.pendingOutreach > 0)
      preparedBits.push(`${input.pendingOutreach} ${pluralise(input.pendingOutreach, "draft")}`);
    if (input.pendingCalls > 0)
      preparedBits.push(`${input.pendingCalls} ${pluralise(input.pendingCalls, "call")}`);
    if (input.pendingEscalations > 0)
      preparedBits.push(`${input.pendingEscalations} ${pluralise(input.pendingEscalations, "escalation")}`);
  }
  if (preparedBits.length > 0) {
    lines.push("");
    lines.push(`**Already prepared.** ${preparedBits.join(", ")}${input.prepared ? "" : " awaiting your review"}.`);
  }

  // 4. What to act on next.
  const topN = input.topAccounts.slice(0, 4);
  if (topN.length > 0) {
    lines.push("");
    lines.push("**What to act on next.**");
    topN.forEach((acct, i) => {
      const mrrPart = acct.mrr ? `${formatMRR(acct.mrr)} MRR` : "";
      const renewalPart =
        acct.renewalDate && acct.daysToRenewal !== null && acct.daysToRenewal !== undefined
          ? `renews in ${acct.daysToRenewal} days`
          : acct.renewalDate
            ? `renews ${acct.renewalDate.slice(0, 10)}`
            : "";
      const meta = [mrrPart, renewalPart].filter(Boolean).join(", ");
      const driver = acct.primaryRiskFactor || "elevated risk signals";
      const action = recommendedAction(acct);
      lines.push(
        `${i + 1}. **${acct.name}** — risk ${acct.score}${meta ? ", " + meta : ""}. Driver: ${driver}. Recommended: ${action}.`,
      );
    });
  }

  // 5. Cost of inaction.
  lines.push("");
  lines.push(
    `**Cost of inaction.** ${formatMRR(input.mrrAtRisk)} MRR sits exposed; acting today protects revenue and renewal pipeline.`,
  );

  // Closer.
  lines.push("");
  lines.push(closer);

  return lines.join("\n");
}

/**
 * Render the "Since last session" section lines from a digest, or [] when
 * there is nothing to surface (no prior session / no change).
 */
function buildSinceSection(digest: BriefingSessionDigest | undefined): string[] {
  if (!digest || !digest.hasActivity) return [];
  const bits: string[] = [];
  if (digest.newRisks.length > 0) {
    const names = digest.newRisks.slice(0, 3).map((r) => r.name).join(", ");
    bits.push(
      `${digest.newRisks.length} ${pluralise(digest.newRisks.length, "account")} crossed into risk (${names})`,
    );
  }
  if (Math.abs(digest.mrrDelta) >= 1) {
    bits.push(
      digest.mrrDelta > 0
        ? `revenue exposure rose ${formatMRR(digest.mrrDelta)}`
        : `revenue exposure fell ${formatMRR(Math.abs(digest.mrrDelta))}`,
    );
  }
  if (digest.actionsTaken.length > 0) {
    bits.push(`I handled ${digest.actionsTaken.length} ${pluralise(digest.actionsTaken.length, "action")} in the interim`);
  }
  if (digest.improved.length > 0) {
    bits.push(`${digest.improved.length} ${pluralise(digest.improved.length, "account")} improved`);
  }
  if (bits.length === 0) return [];
  return [`**Since last session.** ${capitalise(bits.join("; "))}.`];
}

function recommendedAction(acct: BriefingTopAccount): string {
  if (acct.score >= 71) return "escalate and book a save call";
  if (acct.score >= 55) return "draft outreach and schedule a 30-min review";
  return "open the account and run a deep-dive";
}

// ---------------------------------------------------------------------------
// Date / holiday helpers.
// ---------------------------------------------------------------------------
export interface DateMeta {
  iso: string; // YYYY-MM-DD
  dayOfWeek: string;
  monthDay: string;
  year: number;
  holidays: string[];
}

export function describeDate(d: Date, _timeOfDay: BriefingGenerationInput["timeOfDay"]): DateMeta {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  // Use local date components so the briefing matches the user's clock.
  const dayOfWeek = days[d.getDay()];
  const monthDay = `${months[d.getMonth()]} ${d.getDate()}`;
  const iso = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const holidays = detectHolidays(d);
  return { iso, dayOfWeek, monthDay, year: d.getFullYear(), holidays };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Detect a small set of US federal holidays + fiscal-quarter boundaries that
 * are worth a single-clause mention. We deliberately do NOT enumerate every
 * possible holiday — the LLM branch handles that. This list is the offline
 * fallback's safety net.
 */
export function detectHolidays(d: Date): string[] {
  const out: string[] = [];
  const month = d.getMonth() + 1;
  const day = d.getDate();

  // Independence Day (Jul 4) and Christmas (Dec 25) are fixed-date.
  if (month === 7 && day === 4) out.push("Independence Day");
  if (month === 12 && day === 25) out.push("Christmas Day");

  // Memorial Day — last Monday of May.
  if (month === 5 && d.getDay() === 1) {
    // Last Monday: day + 7 > 31 means there is no Monday next week in May.
    const next = new Date(d.getTime() + 7 * 24 * 3600 * 1000);
    if (next.getMonth() + 1 !== 5) out.push("Memorial Day");
  }
  // Labor Day — first Monday of September.
  if (month === 9 && d.getDay() === 1 && day <= 7) out.push("Labor Day");
  // Thanksgiving — fourth Thursday of November.
  if (month === 11 && d.getDay() === 4 && day >= 22 && day <= 28) out.push("Thanksgiving");

  // Fiscal-calendar markers. CSMs care about these even though they are not
  // holidays.
  if (day === 1 && (month === 1 || month === 4 || month === 7 || month === 10)) {
    out.push("start of quarter");
  }
  // Last day of March / June / September / December — fiscal quarter ends.
  if ((month === 3 || month === 6 || month === 9 || month === 12) && day === lastDayOfMonth(d)) {
    out.push("end of quarter");
  }
  if (month === 12 && day === 31) out.push("end of fiscal year");

  return out;
}

function lastDayOfMonth(d: Date): number {
  // Day 0 of next month = last day of current month.
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

// ---------------------------------------------------------------------------
// Small string helpers.
// ---------------------------------------------------------------------------
function capitalise(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}

function pluralise(n: number, word: string): string {
  return n === 1 ? word : `${word}s`;
}

function formatMRR(mrr: number): string {
  if (!Number.isFinite(mrr) || mrr <= 0) return "$0";
  if (mrr >= 1_000_000) return `$${(mrr / 1_000_000).toFixed(1)}M`;
  if (mrr >= 1_000) return `$${Number((mrr / 1_000).toFixed(1))}K`;
  return `$${Math.round(mrr)}`;
}
