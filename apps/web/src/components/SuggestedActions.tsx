/**
 * SuggestedActions — dynamic follow-up chips rendered after an assistant turn
 * completes. Clicking a chip sends it as the next message.
 *
 * The suggestions are *derived from the turn that just completed* so they feel
 * contextual:
 *   - account summarized → Draft outreach / Schedule a call / Create a task
 *   - outreach drafted    → Open the draft / Schedule a call too / Brief me on
 *                           another account
 *   - generic             → Show at-risk accounts / What changed today
 *
 * Styling reuses the landing suggestion-chip language (quiet, soft-tinted) so
 * the page reads as one system.
 */

export interface TurnContext {
  /** Final assistant message text for the completed turn. */
  assistantText: string;
  /** Tool names that executed during the turn (from execution_result events). */
  executedTools: string[];
  /** Whether a plan/approval was proposed in the turn. */
  hadPlan?: boolean;
}

/**
 * Derive 2–4 follow-up suggestions from the completed turn. Pure function so it
 * is trivially testable.
 */
export function deriveSuggestions(ctx: TurnContext): string[] {
  const text = (ctx.assistantText ?? "").toLowerCase();
  const tools = ctx.executedTools.map((t) => t.toLowerCase());
  const has = (re: RegExp) => re.test(text);
  const ranTool = (re: RegExp) => tools.some((t) => re.test(t));

  // Outreach was drafted (or the turn is clearly about a drafted email).
  if (ranTool(/outreach|email|send_email|draft/) || has(/draft(ed)?\b.*(outreach|email)|subject:/)) {
    return [
      "Open the draft",
      "Schedule a call too",
      "Brief me on another at-risk account",
    ];
  }

  // A call was scheduled.
  if (ranTool(/schedule|book_call|calendar|meet/) || has(/scheduled a call|calendar invite|meet link/)) {
    return [
      "Draft a follow-up email",
      "Create a prep task for this call",
      "Show me other accounts to schedule",
    ];
  }

  // A task was created.
  if (ranTool(/task|escalat/) || has(/created a (follow-up )?task|task for/)) {
    return [
      "Draft outreach for this account",
      "Schedule a call",
      "What else is at risk this week?",
    ];
  }

  // An account was summarized / reviewed (mentions risk, renewal, MRR, churn).
  if (has(/at risk|risk score|renewal|churn|mrr|exposure|why .* at risk/)) {
    return [
      "Draft outreach",
      "Schedule a call",
      "Create a follow-up task",
    ];
  }

  // Generic fallback.
  return ["Show at-risk accounts", "What changed today?"];
}

export interface SuggestedActionsProps {
  ctx: TurnContext;
  /** Send the chip text as the next user message. */
  onPick: (text: string) => void;
}

export function SuggestedActions({ ctx, onPick }: SuggestedActionsProps) {
  const suggestions = deriveSuggestions(ctx);
  if (suggestions.length === 0) return null;
  return (
    <div className="suggested-actions" aria-label="Suggested follow-up actions">
      {suggestions.map((s) => (
        <button
          key={s}
          type="button"
          className="suggestion suggested-action-chip"
          onClick={() => onPick(s)}
        >
          {s}
        </button>
      ))}
    </div>
  );
}
