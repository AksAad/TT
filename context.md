# Verakis — Project Context

**Last updated:** 2026-06-14  
**Platform:** AI-Powered Customer Success Intelligence Platform  
**Stack:** pnpm monorepo · Fastify API · React 18 + Vite · PostgreSQL · OpenRouter (primary LLM) + Gemini (failover)

---

## What Verakis Is

Verakis is an intelligence and orchestration layer that sits above existing customer tools. It identifies churn risk, explains the causes, recommends interventions, and coordinates AI agents — all with human approval before any customer-facing action.

**Core product questions every feature must answer:**
1. Which account is at risk?
2. Why is it at risk?
3. What should happen next?

---

## Repository Structure

```
Verakis/
├── apps/
│   ├── api/                        Fastify backend
│   │   └── src/
│   │       ├── agents/             Orchestrator + subagents + agent-loop
│   │       ├── config.ts           All env vars
│   │       ├── container.ts        DI wiring
│   │       ├── crypto/             AES-256-GCM encryption
│   │       ├── db/
│   │       │   └── migrations/     Forward-only SQL (001–009)
│   │       ├── http/routes/        REST endpoints + SSE stream
│   │       ├── integrations/       Google OAuth + Gmail + Calendar
│   │       ├── llm/                Provider abstraction + failover
│   │       ├── repositories/       Postgres data layer
│   │       └── services/           Business logic
│   └── web/                        React 18 + Vite frontend
│       └── src/
│           ├── api/                API client + SSE stream helpers
│           ├── components/         Reusable UI components
│           ├── lib/                format helpers
│           ├── pages/              Route-level views
│           └── styles.css          Design tokens + global styles
├── docs/
│   ├── adr/004-agentic-execution-layer.md
│   └── specs/                      Product + API + architecture specs
├── packages/                       Shared domain packages
│   ├── ai/                         BriefingGenerator
│   ├── agents/
│   ├── audit/
│   ├── connectors/
│   ├── core/
│   ├── plugins/
│   └── scoring/
├── CLAUDE.md                       Engineering operating manual
├── docker-compose.yml
└── pnpm-workspace.yaml
```

---

## Key Architecture Decisions

### LLM Provider Chain
- **Primary:** OpenRouter (`OPENROUTER_API_KEY`) — serves both orchestrator and subagents
- **Failover:** Google AI Studio Gemini (`GEMINI_API_KEY`) — activated on `quota_exceeded`, `rate_limited`, `unavailable`, `auth`
- **Model mapping on failover:** `claude-sonnet-*` → `gemini-2.5-pro`; `haiku/flash` → `gemini-2.5-flash`
- HTTP 402 from OpenRouter maps to `quota_exceeded` (not `invalid_request`) — this is critical for failover to trigger correctly

### Verakion (AI Operator)
Verakion is the conversational AI interface — an orchestrator backed by 5 subagents:
- `account_intel_agent` — deep account analysis (5-section structured output)
- `risk_scorer_agent` — quantitative risk assessment
- `outreach_agent` — personalized email drafting
- `task_manager_agent` — task creation and tracking
- `calendar_agent` — call scheduling via Google Calendar

**Three-way dispatch** in `agent-loop.ts`:
1. **Read-only tools** → preview result inline, no execution record
2. **Auto-execute** (`requiresApproval: false`, autopilot enabled) → executes, writes `agent_plans` (status=`autonomous`) + `agent_executions` + `audit_logs`
3. **Gated** (`requiresApproval: true`) → writes `agent_plans` (status=`proposed`), requires explicit `/approve` or `/reject`

**Safe auto-execute tools:** `generate_outreach` (in-app draft only, never sends), `create_task`, `schedule_call`

### Autopilot System
- Table: `autopilot_settings` (per-user)
- Fields: `enabled`, `allowed_kinds TEXT[]`, `daily_action_cap`, `require_review_above_mrr`
- Service: `AutopilotService.canAutoExecute()` — checks all four conditions before auto-executing
- Default: safe-by-default OFF — everything requires approval unless explicitly enabled

### SSE Streaming
- Endpoint: `GET /api/v1/verakion/stream?token=<jwt>`
- JWT in query param (EventSource can't set headers)
- Manual CORS headers injected (`Access-Control-Allow-Origin`) — Fastify CORS plugin doesn't apply to raw `writeHead`
- 13+ event types: `token`, `thinking`, `tool_invoke`, `tool_result`, `delegate`, `execution_result`, `run`, `error`, `done`

### Google OAuth
- Callback route: `/api/v1/integrations/google/callback`
- Scopes: `gmail.compose`, `calendar.freebusy`, `userinfo.email`, `userinfo.profile`
- Refresh tokens: AES-256-GCM encrypted at rest (`ENCRYPTION_KEY` = 64 hex chars)
- Concurrent refresh coalescing: per-user in-flight `Map` prevents token thrashing

### Session Digest
- `computeDigest(userId, since)` — diffs risk scores, new proposals, executed actions, at-risk crossings since `users.last_briefed_at`
- Powers the "Since last session" section in Verakion's morning briefing

---

## Database Migrations (applied in order)

| # | Description |
|---|-------------|
| 001 | Users, accounts, signals |
| 002 | Risk scores, narratives, counterfactuals |
| 003 | Outreach drafts, tasks |
| 004 | Agent runs, audit logs |
| 005 | Integrations, connector health |
| 006 | Reporting tables |
| 007 | Verakion chat (threads, messages, memory) |
| 008 | Agent plans, executions |
| 009 | Execution trace steps, `run_id` on messages, `last_briefed_at` on users, autopilot settings |

---

## Environment Variables (`.env`)

```
DATABASE_URL
JWT_SECRET / JWT_EXPIRES_IN
OPENROUTER_API_KEY
VERAKION_ORCHESTRATOR_MODEL    (default: anthropic/claude-sonnet-4.5)
VERAKION_SUBAGENT_MODEL        (default: anthropic/claude-haiku-4.5)
VERAKION_FALLBACK_MODEL        (default: google/gemini-2.5-flash)
GEMINI_API_KEY
LLM_RETRY_MAX_ATTEMPTS / LLM_BACKOFF_BASE_MS
ENCRYPTION_KEY                  (64 hex chars, required in production)
GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
AI_EMAIL_SIGNATURE
OUTREACH_RISK_THRESHOLD / CRITICAL_RISK_THRESHOLD
```

---

## Design System

- **Dark-first:** `#0e0e0e` background, `#18181a` raised surfaces, `#232327` overlays
- **Light mode:** `#f8f7f4` warm off-white
- **Fonts:** Geist Sans + Geist Mono (Google Fonts)
- **Risk colors:** Green 0–39 / Amber 40–70 / Red 71–100 (never change these)
- **No emojis, no decorative icons, no glassmorphism, no excessive animation**

---

## Frontend Pages

| Route | Component | Purpose |
|-------|-----------|---------|
| `/` | Dashboard | Morning briefing — accounts at risk, MRR exposure |
| `/verakion` | VerakionPage | Conversational AI operator |
| `/accounts/:id` | AccountDetail | Account-level risk, signals, narratives |
| `/integrations` | Integrations | Connect Salesforce, HubSpot, etc. |
| `/settings` | Settings | User preferences, autopilot config |
| `/audit` | AuditLog | Immutable action history |

---

## Critical Business Rules

1. **Human approval is mandatory** before sending outreach, updating CRM, triggering communications
2. **AI outputs are assistive, never authoritative** — always show confidence, always allow editing
3. **Audit logs are immutable** — never update or delete rows
4. **Autopilot is safe-by-default OFF** — user must explicitly enable per action kind
5. **Never hardcode secrets** — all keys via environment variables
6. **Domain boundaries are strict** — no cross-domain direct calls, use services/events

---

## Known Bugs Fixed (this session history)

| Bug | Root cause | Fix |
|-----|-----------|-----|
| Google OAuth never marked connected | Route path mismatch (`/auth/google/callback` vs `/integrations/google/callback`) | Renamed route in API + docker-compose |
| HTTP 402 not triggering Gemini failover | 402 classified as `invalid_request` not `quota_exceeded` | Explicit `if (status === 402)` in `provider.ts` |
| Gemini 404 on model name | OpenRouter model names (e.g. `anthropic/claude-sonnet-4.5`) passed directly to Gemini | `mapModelForFallback` option in `FailoverProvider` |
| Briefing rendered as giant `<h1>` with asterisks | Full markdown briefing put inside `<h1>` tag | `<Markdown>` component inside `.verakion-briefing.chat-md` div |
| `PUT /verakion/autopilot` HTTP 500 on all payloads | `COALESCE($3,'{}')` resolves to `text` not `text[]` (SQLSTATE 42804) | Cast: `COALESCE($3::text[], '{}'::text[])` in both VALUES and DO UPDATE |
| Auto-executed plans invisible in `/plans?status=executed` | Used status `autonomous` not included in filter | Filter now queries `status = ANY(['executed','autonomous'])` |
| SSE CORS blocked | `writeHead` bypasses Fastify CORS plugin | Manual `Access-Control-Allow-Origin` header injection |
