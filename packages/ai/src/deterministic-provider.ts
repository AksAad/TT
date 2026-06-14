/**
 * Offline AI provider.
 *
 * Renders the JSON context embedded in generator prompts into specific,
 * metric-referencing English without any network access. This is the default
 * provider and the fallback when an LLM provider is unavailable, so the
 * product never degrades to generic wording.
 */

import { AIGenerateRequest, AIGenerateResponse, AIProvider, HealthCheckResult, PluginManifest } from "@verakis/core";
import { ContextContribution, extractContext, formatMetric } from "./context";

const MODEL = "deterministic-v1";

export class DeterministicProvider implements AIProvider {
  manifest: PluginManifest = {
    id: "deterministic",
    name: "Deterministic Offline Provider",
    version: "1.0.0",
    author: "Verakis",
    kind: "ai-provider",
    capabilities: ["generate"],
  };

  async generate(req: AIGenerateRequest): Promise<AIGenerateResponse> {
    const ctx = extractContext(req.prompt) ?? {};
    let text: string;
    switch (req.purpose) {
      case "narrative":
        text = renderNarrative(ctx);
        break;
      case "counterfactual":
        text = renderCounterfactual(ctx);
        break;
      case "outreach":
        text = renderOutreach(ctx);
        break;
      default:
        text = JSON.stringify(ctx);
    }
    return {
      text,
      model: MODEL,
      inputTokens: this.tokenEstimate(req.system + req.prompt),
      outputTokens: this.tokenEstimate(text),
    };
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return { healthy: true, message: "Deterministic provider requires no external service." };
  }

  tokenEstimate(text: string): number {
    return Math.ceil(text.length / 4);
  }
}

function contributions(ctx: Record<string, unknown>): ContextContribution[] {
  return Array.isArray(ctx.contributions) ? (ctx.contributions as ContextContribution[]) : [];
}

function describeMetric(c: ContextContribution): string {
  const current = `${c.label} at ${formatMetric(c.value, c.unit)}`;
  if (c.previousValue === null || c.previousValue === undefined || c.previousValue === c.value) return current;
  const direction = c.value > c.previousValue ? "up" : "down";
  return `${current} (${direction} from ${formatMetric(c.previousValue, c.unit)})`;
}

function renderNarrative(ctx: Record<string, unknown>): string {
  const name = String(ctx.accountName ?? "This account");
  const score = ctx.score as number | undefined;
  const category = String(ctx.category ?? "unknown");
  const top = contributions(ctx);

  const sentences: string[] = [];
  sentences.push(`${name} currently shows a churn risk score of ${score ?? "unknown"} (${category}).`);
  if (top.length > 0) {
    sentences.push(`The strongest contributing factor appears to be ${describeMetric(top[0])}.`);
  }
  if (top.length > 1) {
    const rest = top.slice(1, 3).map(describeMetric).join(" and ");
    sentences.push(`${rest} ${top.length > 2 ? "also add" : "also adds"} to the risk picture.`);
  }
  sentences.push(
    `Taken together, these signals suggest — though do not guarantee — elevated churn likelihood, and an intervention is likely worthwhile.`,
  );
  return sentences.join(" ");
}

function renderCounterfactual(ctx: Record<string, unknown>): string {
  if (typeof ctx.expectedImpact === "string" && ctx.expectedImpact.length > 0) {
    return ctx.expectedImpact;
  }
  const current = String(ctx.currentState ?? "the current state");
  const target = String(ctx.targetState ?? "a healthier state");
  return `Moving from ${current} to ${target} would likely reduce projected churn risk.`;
}

/**
 * Customer-facing draft.
 *
 * Variation strategy (replaces the previous fixed template):
 *
 *   • The dominant signal *category* (engagement / support / commercial /
 *     advocacy / sentiment) selects a framing — adoption vs. relationship vs.
 *     renewal vs. champion-continuity vs. satisfaction. Two accounts with
 *     totally different signal profiles get materially different emails.
 *
 *   • A stable per-account seed (FNV-1a hash of the account name) picks
 *     between equivalent openings, subjects, and closings — so the same
 *     account always reads the same way (idempotent) but a portfolio of
 *     accounts doesn't read like a mail-merge.
 *
 *   • The actual signal value is injected into the body. We never reveal the
 *     risk score, churn prediction, or that the account is being monitored.
 */
function renderOutreach(ctx: Record<string, unknown>): string {
  const name = String(ctx.accountName ?? "your team");
  const champion = typeof ctx.championName === "string" && ctx.championName ? ctx.championName : null;
  const top = contributions(ctx);
  const cf = ctx.counterfactual as { targetState?: string; expectedImpact?: string } | undefined;
  const seed = hash32(name);

  const focus = top[0];
  const framing = pickFraming(top);

  const subject = pick(SUBJECT_BY_FRAMING[framing], seed, name, focus?.label ?? "your outcomes");
  const greeting = champion ? `Hi ${champion},` : pick(GREETINGS, seed + 1, name, "");
  const opening = pick(OPENING_BY_FRAMING[framing], seed + 2, name, focus?.label ?? "");

  const lines: string[] = [];
  lines.push(greeting);
  lines.push("");
  lines.push(opening);

  if (focus) {
    lines.push("");
    lines.push(FOCUS_BY_FRAMING[framing](focus, name));
  }

  const support = top.find((c) => c.category === "support");
  if (support && support !== focus && framing !== "relationship") {
    lines.push("");
    lines.push(
      `I also noticed ${describeMetric(support).toLowerCase()} on the support side. I'd rather get ahead of that with you than let it pile up.`,
    );
  }

  if (cf?.expectedImpact) {
    lines.push("");
    lines.push(pick(IMPACT_LINES, seed + 3, name, cf.expectedImpact));
  } else if (cf?.targetState) {
    lines.push("");
    lines.push(`Specifically, the goal would be to move ${cf.targetState.toLowerCase()} — I have a concrete play in mind.`);
  }

  lines.push("");
  lines.push(pick(CLOSINGS_BY_FRAMING[framing], seed + 4, name, ""));
  lines.push("");
  lines.push(pick(SIGN_OFFS, seed + 5, "", ""));
  lines.push("Your Customer Success partner");

  return `Subject: ${subject}\n\n${lines.join("\n")}`;
}

type Framing = "adoption" | "relationship" | "renewal" | "champion" | "satisfaction" | "general";

/**
 * Pick the framing from the dominant contributor's category. The signal-types
 * file uses categories like "engagement", "support", "commercial", "advocacy".
 * Champion-change shows up under "commercial" but we detect it by signal name.
 */
function pickFraming(top: ContextContribution[]): Framing {
  if (top.length === 0) return "general";
  const lead = top[0];
  if (/champion/i.test(lead.signalType)) return "champion";
  if (/nps|csat|sentiment/i.test(lead.signalType)) return "satisfaction";
  if (lead.category === "support") return "relationship";
  if (lead.category === "commercial" || /renewal/i.test(lead.signalType)) return "renewal";
  if (lead.category === "engagement") return "adoption";
  return "general";
}

const SUBJECT_BY_FRAMING: Record<Framing, string[]> = {
  adoption: [
    "{name} — one number jumped out this week",
    "Quick read on how your team is using {focus}",
    "{name}: where the next round of ROI sits",
  ],
  relationship: [
    "{name} — checking in on what's coming through support",
    "Want to take a few things off your plate, {name}",
    "{name}: let's make sure the small things don't pile up",
  ],
  renewal: [
    "{name} — let's get ahead of the next review cycle",
    "30 minutes before renewal? {name}",
    "{name}: the conversation worth having before the contract date",
  ],
  champion: [
    "{name} — making sure the handoff lands cleanly",
    "A short intro from your CS team, {name}",
    "{name}: continuity plan for your account",
  ],
  satisfaction: [
    "{name} — I read your latest feedback",
    "{name}: closing the loop on what you told us",
    "Following up on {name}'s recent score",
  ],
  general: [
    "{name} — a 30-minute conversation worth booking",
    "Quick check-in, {name}",
    "{name}: an opportunity I think you'll want to see",
  ],
};

const OPENING_BY_FRAMING: Record<Framing, string[]> = {
  adoption: [
    "I was looking at how {name} is using the product this quarter, and a clear pattern jumped out that I want to walk you through.",
    "Two minutes of context: I dug into {name}'s usage this morning and there's a specific lever worth a conversation.",
    "Hope your week's off to a strong start. I noticed something in your usage I'd like to surface before it compounds.",
  ],
  relationship: [
    "I wanted to reach out personally — the rhythm of what's coming through support tells me there's a conversation we should have.",
    "Quick note: I've been keeping an eye on the support side of your account, and I think we can make things smoother together.",
    "I'd rather get ahead of what I'm seeing than have it land as a surprise — that's why I'm reaching out today.",
  ],
  renewal: [
    "With your renewal window approaching, I want to make sure we go into that conversation on the front foot — together.",
    "I'm reaching out ahead of the renewal cycle so we have time to do this thoughtfully instead of reactively.",
    "Worth a 30-minute conversation before your review — there's value I'd like to make sure we capture.",
  ],
  champion: [
    "I noticed there's been some change on your side, and I want to make sure the relationship stays as strong as it's been.",
    "When ownership shifts, I like to introduce myself early and make sure nothing falls through the cracks.",
    "Just reaching out to formally re-introduce myself and make sure the handoff is well supported.",
  ],
  satisfaction: [
    "I read your most recent feedback carefully, and I don't want to leave that signal sitting unanswered.",
    "Your last score caught my attention — and I'd rather act on it than file it away.",
    "Thanks for being honest in your feedback. I want to use this as a chance to actually move on it.",
  ],
  general: [
    "I wanted to reach out directly — I think there's value we can unlock together in a short conversation.",
    "A quick note that I think is worth your time: there's an opportunity here I'd like to make sure you don't leave on the table.",
    "Reaching out because I think a focused 30-minute conversation now is worth more than three reactive ones later.",
  ],
};

const FOCUS_BY_FRAMING: Record<Framing, (c: ContextContribution, name: string) => string> = {
  adoption: (c, _n) => `Specifically: ${describeMetric(c).toLowerCase()}. That number is the clearest signal of whether the platform is paying off the way you bought it to.`,
  relationship: (c, _n) => `What I'm seeing: ${describeMetric(c).toLowerCase()}. Individually each item is small; the pattern is what I want to address before it shapes the rest of the quarter.`,
  renewal: (c, n) => `Concretely: ${describeMetric(c).toLowerCase()}. That's the line item I want to be able to point at and say "${n} fixed this" by the time we sit down for the review.`,
  champion: (c, _n) => `One thing that does need a quick check-in: ${describeMetric(c).toLowerCase()}. With the team change happening, I want to make sure the context doesn't get lost.`,
  satisfaction: (c, _n) => `The data point I'm anchoring on: ${describeMetric(c).toLowerCase()}. I want to understand whether that lines up with what you're actually experiencing.`,
  general: (c, _n) => `The clearest place to start: ${describeMetric(c).toLowerCase()}. That's where I think the highest-leverage conversation is.`,
};

const IMPACT_LINES = [
  "If we got this right, the picture changes meaningfully — {impact} That's the headline I'd like us to write together.",
  "Here's the upside if we move: {impact} It's a believable result, not a stretch one — but it does require us to act this quarter, not next.",
  "What this looks like on the other side: {impact} I've seen this play work for teams that look a lot like {name}'s today.",
];

const CLOSINGS_BY_FRAMING: Record<Framing, string[]> = {
  adoption: [
    "Block 30 minutes with me this week — I'll bring the analysis, you bring whoever owns the outcome.",
    "Reply with two windows that work and I'll put time on the calendar. No slides; just a working session.",
    "I'd rather we talk in person than trade emails. Pick a slot, I'll be there.",
  ],
  relationship: [
    "Even a quick 20-minute call this week would let me get ahead of it. Pick a time, I'll work around you.",
    "If a call is too much, a five-bullet reply is fine — but a conversation will be faster.",
    "Let's get a slot on the calendar this week so this doesn't drift.",
  ],
  renewal: [
    "Let's get a working session on the books well before the renewal window closes — 30 minutes, no slides.",
    "Two time options from me would unblock everything. Send them over and I'll grab whichever works.",
    "I'd like the renewal conversation to start with progress on the table, not anxiety. Block 30 minutes with me.",
  ],
  champion: [
    "A 30-minute kickoff with whoever now owns the account on your side would set us up well. Send two slots.",
    "Happy to come to your team — even informally — to make sure the handoff lands cleanly.",
    "Let's get an intro call on the books in the next week. I'll bring the context, you bring the new owner.",
  ],
  satisfaction: [
    "A 20-minute conversation is the right next step. I won't ask you to repeat yourself — I just want to act on what you said.",
    "Pick a time that works and I'll be there. The goal is to leave you with one or two concrete things changing.",
    "Let me close the loop properly. Send a slot and I'll work around it.",
  ],
  general: [
    "Send me two windows this week and I'll get time on the calendar. 30 minutes, focused.",
    "Pick a slot, I'll be there. The goal is to leave with two clear next moves.",
    "Reply with a time and I'll come prepared.",
  ],
};

const GREETINGS = [
  "Hi {name} team,",
  "Hi {name},",
  "Hello {name} team,",
];

const SIGN_OFFS = [
  "Looking forward to it,",
  "Talk soon,",
  "Speak soon,",
  "Best,",
];

function pick(pool: string[], seed: number, name: string, slot: string): string {
  const value = pool[seed % pool.length];
  return value
    .replaceAll("{name}", name)
    .replaceAll("{focus}", slot)
    .replaceAll("{impact}", slot);
}

/** FNV-1a 32-bit. Deterministic per account, cheap, no crypto needed. */
function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
