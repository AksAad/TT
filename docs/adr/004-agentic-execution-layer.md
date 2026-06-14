# ADR-004: Agentic Execution Layer

- **Status:** Proposed
- **Date:** 2026-06-14
- **Owners:** Platform engineering
- **Related specs:** `docs/specs/agent-spec.md`, `docs/specs/architecture.md`, `docs/specs/plugin-spec.md`, `CLAUDE.md`

> This ADR is **design-only**. No code lands as part of this ADR. Implementation
> is sequenced across follow-up PRs, each behind its own merge gate.

---

## 1. Context

Verakis today exposes individual **agents** (Morning Briefing, Drift Monitor, Anomaly
Escalation, QBR Prep, Save Playbook, Segment Health). Each agent runs in isolation,
emits findings, and writes audit logs. There is **no layer above the agents that
decides what to do with their findings**:

- A Drift Monitor finding does not automatically lead to an outreach draft.
- A Save Playbook recommendation does not automatically book a calendar event.
- "Recommended next action" is computed and shown, but the system requires a human
  to manually trigger every follow-up action through the UI.

The product intent (CLAUDE.md, Core Product Principle question 3 — *"What should
happen next?"*) requires that Verakis not only **identify** the next best action
but also **drive its execution**, **track its status**, **measure its outcome**,
and **feed that outcome back** into future recommendations — all without
violating human-in-the-loop, RBAC, or auditability constraints.

### Hard constraints (non-negotiable, from CLAUDE.md)

1. AI outputs are **assistive, never authoritative**.
2. **Human approval is mandatory** before any externally-visible action (outreach,
   CRM writes, communications, workflow execution).
3. **Every significant action must be auditable** with trigger / actor /
   timestamp / inputs / outputs / approval decision / outcome.
4. **RBAC is enforced** at the execution boundary, not only at the API.
5. **Plugin-first**: new workflows, actions, and channels must be installable
   without modifying core domains.
6. **Domain boundaries** must remain isolated; the orchestrator may not bypass
   domain services.
7. **Failures must be visible** (no silent failure paths — see ADR-003-style
   precedent set by the Google OAuth logging fix).

---

## 2. Problem statement

Build an **agentic execution layer** that:

- (a) takes an account in a given context (risk score, signals, narratives,
  counterfactuals, history) and selects the **highest-impact next action**;
- (b) routes that action through the appropriate **workflow plugin** (outreach,
  schedule call, escalate, assign task, run save playbook, request CRM update);
- (c) gates execution on **approval mode** (manual review by default, autonomous
  only inside explicitly-allowed bounds);
- (d) **tracks execution status** end-to-end (proposed → approved → executed →
  observed → measured);
- (e) **records outcomes** against the original recommendation so future
  recommendations can be ranked by historical effect.

### Out of scope

- Replacing the existing per-agent cron scheduling (`agents/scheduler.ts`). The
  orchestrator **consumes** agent outputs; it does not replace agent execution.
- Generative AI model selection — handled by the existing `AIProvider` plugin
  contract.
- Cross-tenant policy. Verakis is single-tenant for the MVP.

---

## 3. Decision

Introduce an **Orchestrator** domain that sits **above** agents and **below** the
HTTP/UI layer. It is composed of four small, replaceable components:

```
                       ┌─────────────────────────────┐
                       │       HTTP / UI / API       │
                       └──────────────┬──────────────┘
                                      │ commands / approvals
                       ┌──────────────▼──────────────┐
                       │      Orchestrator            │
                       │  (Recommender → Planner →    │
                       │   Approval Gate → Executor)  │
                       └──┬───────┬─────────┬─────────┘
                          │       │         │
        ┌─────────────────┘       │         └────────────────┐
        │ reads                   │ writes (via plugins)     │ writes
        ▼                         ▼                          ▼
┌──────────────┐         ┌────────────────────┐     ┌─────────────────┐
│  Agent       │         │  WorkflowPlugin    │     │  Outcome Ledger │
│  outputs     │         │  (Outreach,        │     │  + Audit Log    │
│  (briefings, │         │   ScheduleCall,    │     │                 │
│  narratives, │         │   Escalate, Task,  │     │                 │
│  counter-    │         │   SavePlaybook,    │     │                 │
│  factuals,   │         │   CrmUpdate, …)    │     │                 │
│  signals)    │         └────────────────────┘     └─────────────────┘
└──────────────┘                                              ▲
                                                              │
                                                              │ feedback
                                                              │ loop
                                                              │
                                                       (re-ranking next
                                                        recommendation)
```

The four components:

| Component        | Responsibility                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| **Recommender**  | Given an `AccountContext`, produce a ranked list of candidate `ActionProposal`s with rationale + confidence |
| **Planner**      | Convert an approved `ActionProposal` into a typed `WorkflowInvocation` for a specific `WorkflowPlugin`      |
| **Approval Gate**| Apply the user/org policy that decides between manual approval, autonomous execution, or rejection         |
| **Executor**     | Invoke the workflow plugin, write audit entries on every state transition, record the result in the ledger |

These are **separate services** in the application layer; each can be tested,
replaced, or swapped without touching the others.

---
Risk Agent
 ↓
Recommender
 ↓
Proposal
 ↓
Approval
 ↓
Execution
 ↓
Outcome



## 4. Interfaces (proposed TypeScript signatures)

```ts
// packages/core/src/orchestrator.ts (proposed)

export type ActionKind =
  | "outreach.send_email"
  | "schedule.book_call"
  | "task.create"
  | "task.escalate"
  | "save.run_playbook"
  | "crm.update_field";

export interface AccountContext {
  accountId: string;
  riskScore: RiskScoreSummary;
  signals: Signal[];
  narratives: Narrative[];
  counterfactuals: Counterfactual[];
  recentActions: ExecutedAction[]; // last N actions taken on this account
}

export interface ActionProposal {
  id: string;                 // stable across the proposal's lifecycle
  kind: ActionKind;
  accountId: string;
  rationale: string;          // human-readable, AI-generated
  supportingSignals: string[]; // signal IDs that triggered this
  confidence: number;         // 0..1
  expectedImpact: {
    metric: "risk_score_delta" | "mrr_retained" | "task_closed";
    estimate: number;
    basis: "historical" | "heuristic" | "model";
  };
  payload: unknown;           // shape validated by the target WorkflowPlugin
}

export interface Recommender {
  propose(ctx: AccountContext): Promise<ActionProposal[]>;
}

// ---- Workflow plugin contract (extends the existing Plugin shape) ----

export interface WorkflowPlugin<TPayload = unknown, TResult = unknown> {
  readonly id: string;        // e.g. "outreach.send_email"
  readonly kind: ActionKind;
  readonly requiresApproval: boolean;        // default true; only false for read-only/idempotent
  readonly requiredRole: UserRole;           // RBAC floor for execution
  readonly payloadSchema: z.ZodSchema<TPayload>;

  validate(proposal: ActionProposal, ctx: AccountContext): Promise<ValidationResult>;
  preview(payload: TPayload, ctx: AccountContext): Promise<WorkflowPreview>;
  execute(payload: TPayload, ctx: ExecutionContext): Promise<TResult>;
  rollback?(result: TResult, ctx: ExecutionContext): Promise<void>;
}

// ---- Approval gate ----

export type ApprovalMode = "manual" | "autonomous" | "blocked";

export interface ApprovalPolicy {
  decide(input: {
    proposal: ActionProposal;
    plugin: WorkflowPlugin;
    actor: User;
  }): Promise<{
    mode: ApprovalMode;
    reason: string;            // recorded in audit
    requiresAdditionalApproval?: UserRole; // e.g. cs_leadership for high-MRR accounts
  }>;
}

// ---- Executor ----

export interface ExecutionContext {
  invocationId: string;
  actorId: string;
  actorType: "user" | "agent" | "system";
  approvalRecordId: string | null;
  correlationId: string;       // links proposal → approval → execution → outcome
}

export interface OrchestrationResult {
  invocationId: string;
  status: "executed" | "rejected" | "failed" | "rolled_back";
  proposalId: string;
  outcomeRecorded: boolean;
}
```

### Outcome ledger

```ts
export interface ExecutedAction {
  invocationId: string;
  accountId: string;
  kind: ActionKind;
  proposalId: string;
  approvedBy: string | null;   // null for autonomous-mode actions
  executedAt: string;
  payload: unknown;
  result: unknown;
}

export interface ActionOutcome {
  invocationId: string;
  measuredAt: string;
  metric: "risk_score_delta_7d" | "risk_score_delta_30d" | "mrr_retained" | "churn_avoided";
  value: number;
  basis: "computed" | "labelled";   // computed from telemetry, or labelled by CSM
}
```

The outcome ledger is **immutable** like the audit log. Outcomes are computed by
a scheduled job (`OutcomeMeasurementAgent`) and/or labelled by a CSM via the UI
("did this save the account?"). The Recommender reads outcomes to rank future
proposals — `propose()` may consult a history of `{kind, context_signature} →
outcome` aggregates to prefer actions that historically worked.

---

## 5. Execution modes

### 5.1 Manual approval (DEFAULT — and the only mode at launch)

```
Recommender → ActionProposal
   ↓
Approval Gate → mode="manual"
   ↓
UI renders proposal with: rationale, supporting signals, preview()
   ↓
CSM clicks Approve / Reject / Edit-and-approve
   ↓
Executor invokes plugin.execute()
   ↓
Audit + Outcome ledger entries written
```

### 5.2 Autonomous within bounds

Autonomous execution is allowed **only** when **all** of the following hold:

1. `WorkflowPlugin.requiresApproval === false` (set at plugin definition time).
2. The org-level policy `policies.autonomous_actions[kind]` is `enabled`.
3. The account's `account_tier` is at or below the configured threshold (e.g.
   `mid_market` and below; never on `enterprise`).
4. The action is **reversible** OR has `rollback()` defined.
5. The proposal's `confidence >= autonomous_min_confidence` (default 0.85).
6. No conflicting action has been taken in the last `cooldown_seconds` (default
   24h per `{accountId, kind}` pair).

If any condition fails, the gate downgrades to manual. This is logged with the
specific reason ("downgrade_reason: tier_above_threshold").

Autonomous mode is **opt-in per workflow kind**, never global. The MVP launches
with autonomous-mode disabled for every kind.

### 5.3 Blocked

Used for kill-switch / compliance freeze. The gate refuses, the proposal is
still recorded for visibility, and the UI shows why.

---

## 6. Sequence — happy path, manual approval

```
HTTP                Orchestrator        Recommender   ApprovalGate   Plugin       Audit/Ledger
 │                       │                   │             │            │              │
 │ POST /accounts/:id/   │                   │             │            │              │
 │  next-action          │                   │             │            │              │
 │──────────────────────►│                   │             │            │              │
 │                       │ load context      │             │            │              │
 │                       │──┬──read agents───┘             │            │              │
 │                       │  ▼                              │            │              │
 │                       │ propose(ctx)                    │            │              │
 │                       │────────────────►                │            │              │
 │                       │ proposals[]                     │            │              │
 │                       │◄────────────────                │            │              │
 │                       │ persist proposals               │            │ proposal.created
 │                       │────────────────────────────────────────────────────────────►│
 │                       │ decide(top-1)                   │            │              │
 │                       │───────────────────────────────►│            │              │
 │                       │  mode=manual                    │            │              │
 │                       │◄───────────────────────────────│            │              │
 │ 200 { proposal,       │                                 │            │              │
 │       previewable }   │                                 │            │              │
 │◄──────────────────────│                                 │            │              │
 │                       │                                                                │
 │ POST /proposals/:id/  │                                                                │
 │  approve              │                                                                │
 │──────────────────────►│                                                                │
 │                       │ validate role >= plugin.requiredRole                           │
 │                       │ approval.recorded ────────────────────────────────────────────►│
 │                       │ execute(payload)                                                │
 │                       │────────────────────────────────────────────►                  │
 │                       │ result                                                          │
 │                       │◄────────────────────────────────────────────                  │
 │                       │ executed_action ──────────────────────────────────────────────►│
 │ 200 { result }        │                                                                │
 │◄──────────────────────│                                                                │
 │                       │                                                                │
 │ [later, scheduled]    │                                                                │
 │                       │ measure(outcome)                                                │
 │                       │ outcome.recorded ─────────────────────────────────────────────►│
```

Every arrow into "Audit/Ledger" is one immutable row. The `correlationId` on
`ExecutionContext` threads the entire chain so it can be reassembled in the UI.

---

## 7. RBAC

| Action                                  | Minimum role        |
| --------------------------------------- | ------------------- |
| View proposals                          | `readonly`          |
| Trigger Recommender (propose)           | `cs_manager`        |
| Approve `outreach.send_email`           | `cs_manager`        |
| Approve `crm.update_field`              | `revops`            |
| Approve `task.escalate`                 | `cs_manager`        |
| Enable autonomous mode for a kind       | `admin`             |
| Configure `account_tier` thresholds     | `admin`             |
| Override a kill-switch                  | `admin`             |

Enforced inside `Executor.execute()` — **not only** at the HTTP layer, so a
direct domain-service call from another agent still checks the role.

---

## 8. Audit-First

Every state transition emits an immutable audit row with:

- `correlationId` (proposal → approval → execution → outcome chain)
- `actorType` + `actorId`
- `action` — one of `proposal.created`, `proposal.approved`, `proposal.rejected`,
  `proposal.downgraded`, `execution.started`, `execution.completed`,
  `execution.failed`, `execution.rolled_back`, `outcome.recorded`
- `inputs` (proposal payload, redacted of secrets)
- `outputs` (execution result, redacted of PII per channel)
- `approvalDecision` (`approved` / `rejected` / `not_required`)
- `outcome` (`success` / `failure` / `pending`)

The audit table needs **one new column** — `correlation_id UUID` — and an index
on it. This is the only schema change to the existing `audit_log` table.

---

## 9. Data model additions

New tables (proposed):

```sql
-- The recommender's outputs. One row per proposal it generates.
CREATE TABLE action_proposals (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  rationale       TEXT NOT NULL,
  supporting      JSONB NOT NULL,
  confidence      NUMERIC(4,3) NOT NULL,
  expected_impact JSONB NOT NULL,
  payload         JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_by   UUID REFERENCES action_proposals(id)
);

CREATE TABLE proposal_approvals (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id      UUID NOT NULL REFERENCES action_proposals(id) ON DELETE CASCADE,
  decided_by       UUID REFERENCES users(id),    -- NULL on autonomous
  decision         TEXT NOT NULL CHECK (decision IN ('approved','rejected','autonomous','blocked')),
  reason           TEXT NOT NULL,
  decided_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE executed_actions (
  invocation_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id      UUID NOT NULL REFERENCES action_proposals(id),
  approval_id      UUID REFERENCES proposal_approvals(id),
  status           TEXT NOT NULL CHECK (status IN ('executed','failed','rolled_back')),
  payload          JSONB NOT NULL,
  result           JSONB NOT NULL,
  correlation_id   UUID NOT NULL,
  executed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON executed_actions (correlation_id);

CREATE TABLE action_outcomes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invocation_id    UUID NOT NULL REFERENCES executed_actions(invocation_id) ON DELETE CASCADE,
  metric           TEXT NOT NULL,
  value            NUMERIC NOT NULL,
  basis            TEXT NOT NULL CHECK (basis IN ('computed','labelled')),
  measured_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE audit_log ADD COLUMN correlation_id UUID;
CREATE INDEX ON audit_log (correlation_id);
```

---

## 10. Failure modes & visibility

Per CLAUDE.md "Failures must be visible":

| Failure                                            | Visibility                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------- |
| Recommender produces zero proposals                | Returned as `{ proposals: [], reason: string }` — UI explains why             |
| Plugin `validate()` fails                          | Proposal marked `validation_failed`, with structured error and recovery hint  |
| Plugin `execute()` throws                          | Audit row `execution.failed`; UI shows actionable error; rollback if defined  |
| Approval gate downgrades autonomous → manual       | Audit row `proposal.downgraded` with `downgrade_reason`; UI shows the reason  |
| Outcome cannot be measured                         | Outcome marked `pending`; never silently dropped                              |
| Plugin rollback fails                              | Audit row `execution.rollback_failed`; manual remediation task created        |

The orchestrator **never** drops a proposal or execution silently — there is
always a row.

---

## 11. Plugin-first extensibility

Following `docs/specs/plugin-spec.md`, the orchestrator depends on
`WorkflowPlugin` (interface), not concrete implementations. The MVP ships these
built-in workflow plugins, each in its own package or module:

- `outreach.send_email` — wraps existing `OutreachApplicationService`
- `schedule.book_call` — wraps existing scheduled-calls + Google Calendar path
- `task.create` / `task.escalate` — wraps `TaskApplicationService`
- `save.run_playbook` — wraps Save Playbook Agent's execution body

External plugins (Stripe action, Snowflake update, custom HTTP webhook) install
via `loadPlugins(registry, ...)` in `container.ts` exactly like
`ConnectorPlugin` and `AgentPlugin` do today. **No core change is required** to
add a new workflow kind — only registering the plugin and a UI handler for its
preview.

---

## 12. Migration plan

Phased, each phase independently shippable behind a feature flag
`ORCHESTRATOR_ENABLED`:

| Phase | Scope                                                                                                          | Reversibility               |
| ----- | -------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1     | Schema migration (new tables + `audit_log.correlation_id`); no code change                                     | Drop tables; column nullable |
| 2     | `Recommender` + `ActionProposal` storage; UI shows proposals but no Approve button                             | Read-only; safe              |
| 3     | `ApprovalGate` (manual mode only) + Approve/Reject UI; wraps existing `outreach.send_email` as the first plugin| Pause flag; existing flows unchanged |
| 4     | Add remaining built-in WorkflowPlugins (schedule, task, escalate, save)                                       | Per-plugin flag             |
| 5     | Outcome ledger + scheduled `OutcomeMeasurementAgent`; UI shows historical outcomes                            | Read-only addition          |
| 6     | Recommender re-ranking uses outcomes; A/B against baseline                                                    | Switchable to baseline      |
| 7     | Autonomous-mode opt-in for low-risk workflow kinds + tier-bounded accounts                                    | Per-kind kill switch        |

Phases 1–4 deliver the immediate product win ("system identifies AND drives the
next action, with HITL"). Phases 5–7 close the learning loop and unlock the
"continuously improve" requirement from the prompt.

---

## 13. Alternatives considered

1. **Use a generic workflow engine (Temporal/Camunda)** — Rejected for the MVP:
   too much operational complexity for a modular monolith, and the workflow set
   is small and well-typed enough that in-process composition wins on simplicity
   and auditability.
2. **Extend `AgentRunner` to dispatch actions** — Rejected: agents and
   orchestration are different concerns. Agents observe and recommend; the
   orchestrator decides and executes. Conflating them produces the "god object"
   the manual forbids.
3. **Skip the Recommender; let each agent emit `ActionProposal`s directly** —
   Rejected: ranking across multiple agents' proposals requires a centralised
   step. The Recommender is also the point where outcome history feeds back in;
   pushing that to every agent duplicates the learning loop.
4. **No outcome ledger; rely on the audit log** — Rejected: audit answers
   "what happened"; outcomes answer "did it work". Mixing the two makes both
   harder to query.

---

## 14. Open questions (deferred to implementation PRs)

- **Recommender implementation**: heuristic (deterministic, rules-driven over
  signals) vs. LLM-as-ranker vs. small classifier trained on outcomes? MVP
  proposal: heuristic + LLM rationale, leave room for the model path in phase 6.
- **Idempotency keys** for `execute()`: per `proposalId` is the obvious choice,
  but cross-channel idempotency (don't send the same outreach twice via two
  channels) needs a deduper. Punt to plugin-by-plugin design.
- **Multi-step workflows** (e.g. "draft outreach → schedule call → create
  follow-up task" as one approved bundle). MVP keeps each step as a separate
  proposal; sequencing UX is a follow-on ADR.
- **Conflict resolution** when two proposals on the same account fire from
  different agents. MVP: most recent supersedes via `superseded_by` column;
  history preserved. Future: ranking by expected impact.

---

## 15. Risks

| Risk                                                                  | Mitigation                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Autonomous mode mis-triggers on a high-value account                  | Tier-bounded; off-by-default; kill-switch; rollback contract enforced   |
| Recommender produces overconfident proposals (LLM hallucination)      | `confidence` thresholds for autonomous; manual approval forces review   |
| Outcome ledger grows unbounded                                        | Partition by month; outcome rows are small; ledger is bounded by accounts × actions  |
| Performance regression on Morning Briefing                            | Recommender runs async via the event bus; UI reads cached proposals     |
| Plugin author bypasses approval gate by calling domain services directly | Gate enforcement lives in `Executor`, not at the HTTP layer; domain services accept `ExecutionContext` only via the executor |

---


SAVE
GROW
MAINTAIN
ACCELERATE

for every account.

Then:

SAVE
 → Outreach Agent
 → Meeting Agent

GROW
 → Expansion Agent
 → CRM Agent

ACCELERATE
 → Executive Review
 → Expansion Playbook

Without account states, all actions are reactive.



Current ADR is still heavily churn-oriented.

The highest-value customers are not the ones you're saving.

They're the ones you're expanding.

Add:

Expansion Agent

Detect:
- Seat saturation
- Feature saturation
- Adoption growth
- Champion activity

Output:
- Upsell opportunity
- Revenue estimate
- Expansion plan

This moves Verakis from retention platform to revenue platform.



Current model:

One proposal
→ One action

Real CS workflows are:

Risk detected

1. Draft outreach
2. Create task
3. Schedule call
4. Escalate manager
5. Track response

I would introduce:

ActionPlan {
  actions: ActionProposal[]
}

instead of only individual proposals.



Currently:

Expected Impact

exists technically.

But it should become a first-class feature.

Every recommendation should answer:

Revenue at risk: $12,000

Recommended action:
Executive review

Probability of success:
67%

Expected revenue saved:
$8,040

That's what executives buy.

Not risk scores.



Add an Executive Agent:

Input:

All accounts
All proposals
All outcomes

Output:

Revenue At Risk
Revenue Saved
Top Opportunities
Top Risks
Actions Required

This becomes the CEO/CRO dashboard.





## 16. Definition of done (for the design)

This ADR is **done** when it has been reviewed and either accepted (status →
Accepted) or replaced (status → Superseded). Implementation tickets cite this
ADR by id (`adr/004`) in their description.



