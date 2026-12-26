# Verakis product and delivery register

## Desktop 1.1.0 · 26 December 2026

A workstation can run its own offline organization or connect to a [dedicated organization host](docs/SHARED_WORKSPACE.md) after identity verification and restart. Members share customer records through HTTPS, retain private agent memory and use individual permissions. Local administrators have seven rotating cold snapshots, portable encrypted export and recovery. Shared deployments use a separate encrypted PostgreSQL backup utility. Settings shows publisher status. Automatic Windows installation requires a release with a trusted update policy. See [acceptance evidence](docs/ENTERPRISE_QA.md). Earlier version descriptions follow.

Windows packaging now embeds the Verakis name and logo, ships a companion ICO and supports per-user installation with Desktop and Start menu shortcuts. Standalone build f4a8074a bundles Fastify and PostgreSQL 18.7. The offline installer supports one workspace per Windows profile. Setup provisions the organization and administrator, then links membership, CSV mapping, connector configuration, health and risk settings and agent permissions. See [acceptance results](docs/ENTERPRISE_QA.md).

## Workspace navigation

Dashboard uses the shared neutral palette. Health bands open matching accounts. Account pages show current and previous signal values, meeting details and a compact outcomes preview with a link to the full log. Agents separates Crews, Background agents, Recent runs, Delegations and Permissions. Settings separates Organization, Health weights, Risk & churn and Connections.

## Release scope

The capability table reflects the local Windows candidate. Historical notes below it record earlier recovery checkpoints. The packaged runtime uses a private loopback API and data directory. Development uses a separate database. Authorization, monitoring and live delivery depend on the workspace configuration. The development environment uses local rules and isolated providers. No external provider acceptance is implied.

Memory search uses local sparse TF-IDF embeddings and cosine similarity. The model receives relevant notes and preferences as untrusted context. Approval rules are evaluated separately.

Integrated recovery supports risk detection, internal drafts, authorized Gmail replies with meeting options, customer confirmation, automatic booking within policy, a private meeting brief and a follow-up task. Verified with isolated adapters.

Verakis helps a Customer Success manager find likely churn, identify causes and revenue exposure, prepare an intervention, authorize execution and measure recovery. Verakion coordinates Intelligence → Diagnosis → Strategy → Execution. Customers retain control over consequential actions. Source of truth is the supplied recovery brief with its Liquid Glass addendum. Status is scoped to each row. PARTIAL includes recovered code awaiting verification. BLOCKED requires a dependency.

|Phase and capability|Status|Contract and remaining scope|
|---|---|---|
|0 Recovery|IMPLEMENTED|Audit, baseline build, isolated DB, tests, sign-in, visual inspection, feature specs and decision record.|
|1 API and persistence|IMPLEMENTED (local)|Fastify REST /api/v1, Swagger, PostgreSQL repositories, typed validation, migrations, event bus, graceful shutdown and scheduler. Verify full authorization and failure paths.|
|1 Desktop|IMPLEMENTED (Windows)|Secure Electron launch into Verakion, login when necessary, local preferences, reliable close, resize, navigation, light-only materials, keyboard and reduced motion.|
|1 Sign-in|IMPLEMENTED|Password login verified using the isolated fixture.|
|2 Chat|PARTIAL|New, list, archive, search, reload threads, context summaries, structured streaming, account references, live tool steps, past trace, errors and retries. Ask about risk, reasons, exposure, next actions, recent communications and pending approvals.|
|2 Desktop workspace|IMPLEMENTED|Chat-first signed-in route, light materials, visible composer, briefing disclosure, account suggestions, title and summary search, restored threads, recorded execution details and links to all nine areas. Tested in Electron.|
|2 Voice|IMPLEMENTED (Windows demo)|Permission, editable interim and final transcript, stop, errors and unsupported states via replaceable speech adapter.|
|2 Verakion operations|IMPLEMENTED (demo)|Eight views, including goals, tasks, automated playbooks, progress, approval decisions, memory and tool execution.|
|3 Agent directory and crews|IMPLEMENTED|Ten crews and fifteen agents in specs/03-crews.md. Directory, detail, capabilities, tools, status, history and observability must reflect actual runs.|
|3 Coordination|IMPLEMENTED (local)|Delegation, persistent shared context, memory, goals, A2A, events, trace, retries, approval and failure handling.|
|3 MCP and goal engine|IMPLEMENTED (local)|Authenticated JSON-RPC discovery and calls, 11 local tools for managers, allowlisted upstream reads and three fixed goal workflows.|
|3 AI providers|PARTIAL|Deterministic development provider, live provider selection, streaming, structured results, calls, agent execution, embeddings and speech. Server keys only.|
|4 Accounts|PARTIAL|ID, name, MRR, renewal date, industry, plan, health score, CS owner, champion, decision maker, last activity. Search, sort, filter, segment. Detail combines revenue, contacts, stakeholders, usage, engagement, support, communications, meetings, diagnosis, next actions, playbooks, tasks, workflows, timeline and audit.|
|4 Risk engine|IMPLEMENTED|Weighted product, support and relationship contributions, missing-signal normalization, category boundaries and counterfactuals. Tested in packages/scoring.|
|4 Health and revenue|IMPLEMENTED (local)|Configurable health distinct from risk. Include usage, engagement, support, sentiment, renewal, billing, stakeholders and history. Explain missing inputs. Sum actual MRR, annualize recurring MRR by 12, separate exposure from measured recovery.|
|4 Segments|IMPLEMENTED|Dynamic criteria, custom filters, saved definitions, distribution of revenue and risk.|
|5 Dashboard|IMPLEMENTED (local)|Executive summary, health distribution, ranked risks, ARR at risk, renewals, recovery, agent and workflow activity.|
|5 Reports|IMPLEMENTED (demo)|Executive, churn, risk, revenue, health, agent performance, workflow effectiveness, drift and measured recovery outcomes.|
|5 Operations|IMPLEMENTED (local)|Approval inbox, tasks, reminders, activity timelines and ownership. No synthetic activity.|
|6 Integrations|PARTIAL|Google consent/callback, encrypted tokens, refresh, reconnect, disconnect/revoke, scope management. CSV and extensible CRM, usage and support adapters.|
|6 Live Google and model validation|BLOCKED|Authorized test accounts and provider configuration required for live verification. Local adapters must identify themselves.|
|6 Gmail|IMPLEMENTED (isolated adapters)|Thread retrieval, search, account matching, summaries, personalized drafting, recipient validation, scheduling, conditional sequences, reminders, delivery, reply cancellation and retries. Draft only, explicit approval or authorized automatic.|
|6 Calendar|IMPLEMENTED (isolated adapters)|Discover calendars, read events, availability, conflicts, invitations, time zones, create, move, cancel, reminders, account history, briefing and post-meeting tasks.|
|6 Integrated recovery|IMPLEMENTED (isolated adapters)|Detect decline or unanswered thread, diagnose, draft, authorize outreach, propose slots, confirm, automatically book within policy, update timeline, brief and schedule follow-up. Deduplicate, suppress, cancel, retry within limits and audit each step.|
|7 Audit|IMPLEMENTED (local)|Agent actions, executions, approvals, workflow, integration and security events with tamper protection.|
|7 Settings|PARTIAL|Organization, roles, users, permissions, provider, autonomy, integrations and application preferences.|
|7 Security|PARTIAL|Authentication, server RBAC, token protection, input validation, safe tools and secrets. Verify authorization at execution time and bounded failure recovery.|
|7 Tenant isolation|IMPLEMENTED (database per organization)|Separate the database, signing keys and API per organization. Pin workspace identity before production startup. Shared-database tenancy is unsupported.|
|8 Delivery|UNSIGNED WINDOWS CANDIDATE|Installer, offline services, setup, restart and 192 layout checks passed. External provider acceptance, distributed deployment, signing, clean-host testing and recovery validation remain open.|

## Roles, architecture and journeys

The existing rank order is readonly, cs_manager, cs_leadership or revops, then admin. Viewers inspect scoped evidence. Managers review accounts, draft, propose, approve within policy and track tasks. Leadership and RevOps review portfolio results and policy effectiveness. Admins configure users, connectors and guardrails. Rank alone never authorizes external communication.

React presents server results. Fastify authenticates requests and invokes domain services through the existing container and plugin contracts. PostgreSQL records users, accounts, signals, scores, narratives, counterfactuals, outreach, tasks, proposals, approvals, executions, outcomes, audit logs, integrations, meetings, threads, messages, plans, memory and traces. Add organizations, contact and message links, saved segments, workflows, goals, jobs and idempotency keys. Keep provider credentials outside the renderer. A user can move from a ranked risk to account evidence, challenge a recommendation, approve or reject a specific action, inspect execution history and compare the observed outcome with the original score.

### Phase 1 evidence

IMPLEMENTED for deterministic briefing behavior, scheduler opt-out and automatic scheduling dispatch on an instructed call with account policy checks. Approval through live Google remains PARTIAL.

IMPLEMENTED for authenticated POST event transport, no-key tool dispatch for risk, exposure, account summaries and explicit ISO-time scheduling, persisted messages and trace reopening. Saved memory and Windows voice verified with fixtures. Live model and physical mic checks remain outstanding.

IMPLEMENTED for gross exposure in chat, briefing, dashboard and reports. Amber and red each contribute full MRR. The 14-day series uses the last recorded score per UTC day at current MRR, omitting days without any prior scores. Historical contract values and recovery attribution remain NOT IMPLEMENTED.



### Account navigation and desktop identity

Account history preserves search, risk, page, order and vertical position. Direct visits return to Accounts. Shared motion respects reduced motion. Browser and desktop icons use the existing folded V.

### Verakion operations

Tasks support search, filters, edits, dates, priority and status. Recovery and renewal create two internal follow-ups in one audited transaction. Progress uses task states. Cancellation preserves completed tasks. No external calls. Memory is scoped by login, excludes approvals, supports explicit local recall and adds recent context to configured orchestration. No live inference test.

### Voice input and playback

Dictate up to one minute, stop, edit, then send. Start Listen on any saved assistant reply. Stop or switch replies to interrupt. Windows Speech runs locally. Web uses available browser speech services which can process audio remotely.

### Portfolio and agent operations

Segments computes membership at request time, using 100 minus risk for health, $10k for high MRR, a 90-day renewal horizon and <30 sessions for low engagement. Reports compare observed scores without inferring causation. Crews show registered agents and user-owned traces. All nine specialists are now registered and tested.

### Contextual help and visual consistency

Selection explanations reuse the configured Verakion model without tools, or show local rules and saved account data. General pages use neutral glass with semantic risk indicators.

### Demo connectors and automatic scheduling

Authorized schedule_call stays automatic. Google checks primary and supplied calendars before booking. Failures stop the write. A confirmed Google meeting also creates an internal follow-up due the next UTC day. A Teams deep link alone does not create a meeting or follow-up.

### Phase 2 acceptance

Local chat handles task creation and draft preparation without a second click. Unclear account matches cause no write. The Tools view shows the action policy. A confirmed Google booking generates a task, while offline scheduling prepares a link. Memory recall is scoped to the user. Review eligibility for task and calendar actions comes from explicit account policies.

### Phase 3 build contract

Use persistent, owner-scoped goals with request IDs, a fixed workflow catalogue and typed handoffs between registered agents. Preserve progress on restart. Reads retry within a limit. A failed or interrupted write must never silently repeat. Approval applies only to explicit review rules. Scheduling requires an authorized booking instruction and an unambiguous time. A proposed role counts as implemented only after a real tool is registered and exercised.

### Workspace access

One organization per PostgreSQL database and API deployment. A workspace-bound token, current membership and session version govern access. Role, password and enablement changes invalidate prior sessions. Admins can rename the workspace and manage members. Specialist calls are scoped to their registered tools.

### MCP transport

MCP exposes authorized tools through JSON-RPC. Persisted write request identities guard against replay. Optional external read tools use a server-side allowlist.

### Durable specialist coordination

Ten crews include six background agents and nine specialists. GET /api/v1/verakion/crews returns the directory and active handoffs. POST /api/v1/verakion/goals accepts kind review, recovery or booking with accountId and requestId. Booking takes startTime with zone and optional attendees. Recovery saves a draft and a task and reconciles internal reminders. A disconnected booking produces a Teams link with state prepared. Goal execution stays independent of scheduled reports. Workers lease one step for five minutes and retry reads up to three times. They never replay an interrupted write. Review policies use Approvals. Handoffs persist sender, tool, time, plan and evidence on private runs. A previous completed goal supplies context.

### Desktop goals and account operations

Verakion has eight views. Goals displays progress, per-agent evidence and cancellation. Agents reads registered crews and active handoffs. Save Playbook accepts an explicit account and checks its actual risk. Tools lists the role-filtered MCP catalogue. Versioned health, stakeholder suppression, ARR exposure, communication, meeting controls and timeline are available in the desktop. Default health weights are heuristic. Outcome comparisons describe observed changes without assigning cause.
