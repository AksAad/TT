# Verakis — Engineering Handover

**Date:** 2026-06-14  
**Session status:** Autopilot bug fix complete, all tests passing (92/92)

---

## What Was Built (Complete)

### Core Platform
- [x] PostgreSQL schema with 9 forward-only migrations
- [x] JWT authentication with RBAC (`admin`, `cs_manager`, `readonly`, `revops`)
- [x] AES-256-GCM refresh token encryption at rest
- [x] Google OAuth (Gmail compose + Calendar freebusy scopes)
- [x] Risk scoring engine with signal aggregation
- [x] AI narrative generation (account-level explainability)
- [x] Counterfactual recommendations
- [x] Outreach draft generation (in-app, never auto-sends)
- [x] Task creation and tracking
- [x] Audit log (immutable, every significant action)

### Verakion AI Operator
- [x] Orchestrator with 5 subagents (account intel, risk scorer, outreach, task manager, calendar)
- [x] SSE streaming with 13+ event types
- [x] Three-way dispatch: read-only / auto-execute / gated approval
- [x] Execution trace persistence (`execution_trace_steps` table)
- [x] Thread management (create, archive, list, auto-summary at 7 messages)
- [x] Agent memory (per-user key-value store for Verakion to persist context)
- [x] Session digest (diff since `last_briefed_at` — new risks, proposals, executed actions)
- [x] Revenue-first morning briefing ("$X in recurring revenue is exposed across N accounts")
- [x] Belfort-inspired operator voice — direct, confident, revenue-focused
- [x] Activity feed (`GET /verakion/activity`)
- [x] Execution trace viewer (`GET /verakion/messages/:id/trace`)

### Autopilot System
- [x] `autopilot_settings` table per user
- [x] `AutopilotService.canAutoExecute()` — 4-condition policy gate
- [x] `PUT /api/v1/verakion/autopilot` endpoint (bug fixed: `text[]` cast)
- [x] Integration test with real Postgres (`autopilot-settings.integration.test.ts`)

### LLM Provider Layer
- [x] `ProviderError` with typed kind enum (`quota_exceeded`, `rate_limited`, `transient`, etc.)
- [x] OpenRouter primary client
- [x] Gemini failover provider (`generativelanguage.googleapis.com/v1beta/openai`)
- [x] Model remapping on failover (claude → gemini-2.5-pro; haiku/flash → gemini-2.5-flash)
- [x] HTTP 402 correctly mapped to `quota_exceeded` (triggers failover)
- [x] Retry with exponential backoff (`LLM_RETRY_MAX_ATTEMPTS`, `LLM_BACKOFF_BASE_MS`)

### Frontend
- [x] Dark-first design system with CSS variables
- [x] Geist Sans + Geist Mono fonts
- [x] Morning briefing dashboard
- [x] VerakionPage with collapsible sidebar + chat panel
- [x] ExecutionPipeline (ordered stepper showing agent phases live)
- [x] ExecutionLog (expandable trace for past messages)
- [x] ActivityFeed tab
- [x] `<Markdown>` component (react-markdown + remark-gfm + rehype-highlight)
- [x] `<RejectDialog>` (replaces `window.prompt()`)
- [x] Theme-aware syntax highlighting (dark/light CSS swap)

---

## What Is Missing (MVP Gaps)

### Integrations — Connectors not fully wired
- [ ] **Salesforce connector** — schema exists, adapter shell exists, but OAuth + real data sync not implemented
- [ ] **HubSpot connector** — same state as Salesforce
- [ ] **Mixpanel connector** — schema exists, not implemented
- [ ] **Zendesk connector** — schema exists, not implemented
- [ ] **CSV upload** — endpoint exists, parsing + signal ingestion not wired to risk engine
- [ ] **Connector health polling** — `connector_health` table exists, no scheduled refresh job

### Agent Execution Layer (ADR-004 — partially implemented)
- [ ] **Formal Recommender component** — `ActionProposal` generation from account context is done ad-hoc inside Verakion; the structured `Recommender` service from ADR-004 is not built
- [ ] **WorkflowPlugin registry** — interface defined in spec, not implemented as a formal plugin system
- [ ] **Outcome ledger** — `action_outcomes` table not created; no `OutcomeMeasurementAgent`; recommendations do not improve from historical outcomes
- [ ] **Multi-step ActionPlan** — current system handles one proposal at a time; ADR-004 notes need for `ActionPlan { actions: ActionProposal[] }`
- [ ] **Proposal confidence thresholds** — `confidence` field exists in spec but not computed or displayed

### Scheduled Agents (cron jobs defined, agents not functional)
- [ ] **Morning Briefing Agent** — cron defined (`MORNING_BRIEFING_CRON`), but automated briefing generation is not running; Verakion landing briefing is request-time only
- [ ] **Drift Monitor Agent** — no implementation
- [ ] **Anomaly Escalation Agent** — no implementation  
- [ ] **QBR Prep Agent** — no implementation
- [ ] **Save Playbook Agent** — no implementation
- [ ] **Segment Health Agent** — no implementation

### Reporting
- [ ] **Portfolio dashboard** — MRR at risk aggregate, risk distribution chart, segment health
- [ ] **Segment reports** (`segment_reports` table exists, no generation)
- [ ] **Drift reports** (`drift_reports` table exists, no generation)
- [ ] **Executive / CRO dashboard** — noted in ADR-004 as high-value; not started

### Outreach Sending
- [ ] **Gmail send** — `createGmailDraft` is implemented; sending from draft (requires user approval + action) is not wired to the UI approval flow end-to-end
- [ ] **Approval flow UI** — plan approval/rejection works for Verakion-proposed plans; the formal `POST /proposals/:id/approve` endpoint from ADR-004 is not built

### Tasks
- [ ] **CRM task sync** — tasks created internally are not synced to Salesforce/HubSpot
- [ ] **Task list view** — no dedicated tasks page in the frontend

### Calendar
- [ ] **Google Calendar event creation** — `schedule_call` tool defined; actual Calendar API write not implemented (only `freebusy` read scope is authorized)

### Security & Operations
- [ ] **ENCRYPTION_KEY rotation procedure** — no tooling to re-encrypt existing tokens after key rotation
- [ ] **Rate limiting** — no per-user or per-IP rate limiting on the API
- [ ] **Webhook ingestion** — no inbound webhooks for real-time Salesforce/HubSpot signal push
- [ ] **Multi-tenant RBAC** — current RBAC is per-user role; org-level isolation not implemented
- [ ] **Observability** — logs/metrics/traces requirement from CLAUDE.md not implemented (no Datadog/OpenTelemetry wiring)

---

## What Could Be Added (Product Opportunities)

### High value, near-term
1. **Expansion Agent** (noted in ADR-004) — detect seat saturation, feature saturation, champion activity; output upsell opportunity + revenue estimate. Moves Verakis from retention → revenue platform.
2. **Revenue impact on every recommendation** — "Revenue at risk: $12,000 / Probability of success: 67% / Expected revenue saved: $8,040" — executives buy this, not risk scores
3. **Slack integration** — real-time risk alerts + Verakion slash commands in Slack channels; already listed as future integration in CLAUDE.md
4. **Account lifecycle states** — `SAVE / GROW / MAINTAIN / ACCELERATE` classification per account (noted in ADR-004); all current logic is churn-focused
5. **QBR Prep package UI** — CSMs have QBRs constantly; a dedicated prep view (usage trends, support history, risk trajectory, discussion points) is a daily-use feature

### Medium-term
6. **Learning flywheel** — outcome ledger + `OutcomeMeasurementAgent` + Recommender re-ranking from historical `{kind, context_signature} → outcome` data; this is the long-term competitive moat from the product spec
7. **Stripe integration** — MRR data from the source of truth, not CRM estimates
8. **Snowflake / BigQuery connector** — enterprise data warehouse signal ingestion
9. **Intercom / Zendesk sentiment analysis** — support ticket tone as a leading churn signal
10. **Mobile-responsive briefing** — CLAUDE.md calls for mobile responsive; current design is desktop-first

### Architecture
11. **Formal WorkflowPlugin registry** — implement the ADR-004 `WorkflowPlugin` interface so new action kinds (Stripe downgrade warning, Snowflake query, custom HTTP webhook) install without modifying core domains
12. **Event bus** — agents currently communicate through shared DB rows; a lightweight in-process event bus (`agents.communicate through events` — CLAUDE.md) would decouple them cleanly
13. **OpenTelemetry tracing** — CLAUDE.md requires traces on every major workflow; nothing is instrumented yet
14. **Feature flags** — `ORCHESTRATOR_ENABLED` and per-plugin flags from ADR-004 migration plan are not implemented

---

## Immediate Next Steps (Prioritized)

1. **Run `docker compose build api web && docker compose up -d`** — pick up migration 009 (execution trace, autopilot_settings, run_id) and all operator-os frontend changes
2. **Wire at least one real connector** — Salesforce or HubSpot OAuth + signal ingestion; without real data the risk engine scores everything deterministically from seed data
3. **Build the formal approval flow UI** — `POST /proposals/:id/approve` + approval modal with rationale display; this completes the ADR-004 manual-approval path
4. **Activate scheduled agents** — even the Morning Briefing Agent running on cron would make the dashboard live vs. on-demand
5. **Add ENCRYPTION_KEY to production env** — `.env` shows it missing; production will refuse to start without it (the `config.ts` guard requires 64 hex chars in `NODE_ENV=production`)

---

## Test Coverage

| Area | Status |
|------|--------|
| `AutopilotService.canAutoExecute` | 7 unit tests — all pass |
| `AutopilotSettingsRepository.upsert` | 4 integration tests (real Postgres) — all pass |
| LLM provider error classification | Unit tests — all pass |
| Gemini failover model mapping | Unit tests — all pass |
| Risk scoring engine | Unit tests — pass |
| **Total** | **92/92 passing** |
| Agent loop | No tests |
| Orchestrator | No tests |
| SSE stream | No tests |
| Google OAuth flow | No tests |
| Integration connectors | No tests |

The biggest testing gap is the agent system — orchestrator, subagents, and the three-way dispatch in `agent-loop.ts` have zero test coverage.

---

## Files to Know

| File | Why it matters |
|------|---------------|
| `apps/api/src/agents/agent-loop.ts` | Three-way dispatch — the heart of Verakion execution |
| `apps/api/src/agents/orchestrator.ts` | Orchestrator system prompt + subagent delegation |
| `apps/api/src/agents/verakion-tools.ts` | All 7 tools with `requiresApproval` flags |
| `apps/api/src/llm/index.ts` | `buildLlmProvider()` — where OpenRouter+Gemini wiring lives |
| `apps/api/src/llm/provider.ts` | ProviderError taxonomy — critical for failover correctness |
| `apps/api/src/repositories/verakion.ts` | All Verakion DB repositories including the fixed `AutopilotSettingsRepository` |
| `apps/api/src/services/autopilot.ts` | `canAutoExecute()` policy gate |
| `apps/api/src/http/routes/verakion-stream.ts` | SSE endpoint with manual CORS headers |
| `packages/ai/src/briefing-generator.ts` | Revenue-first morning briefing generation |
| `apps/web/src/pages/VerakionPage.tsx` | Main Verakion UI — ExecutionPipeline, ChatPanel, ActivityFeed |
| `apps/web/src/styles.css` | Design tokens — change here propagates everywhere |
| `CLAUDE.md` | Engineering operating manual — read before touching anything |
| `docs/adr/004-agentic-execution-layer.md` | Architecture spec for the full orchestration layer |
