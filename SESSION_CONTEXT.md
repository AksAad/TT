# Verakis session context

## Current handoff · 26 December 2026

Windows 1.1.0 d34fc9c0 is installed side by side. Desktop and Start menu target this build. Close any open earlier instance before relaunching. Code checkpoints e26308c, e4ba252 and b6b2349 cover verified updates, shared hosting, local recovery and desktop controls. Use [shared deployment](docs/SHARED_WORKSPACE.md), [backup](docs/BACKUP.md), [publishing](docs/UPDATES.md) and [QA](docs/ENTERPRISE_QA.md). The test host was disposable. No customer service or signing channel is provisioned. The prior handoff below is historical.

## Previous handoff · standalone desktop · 25 December 2026

Use the installed Desktop or Start menu shortcut. The per-user build f4a8074a starts and stops its own PostgreSQL and Fastify runtime. There is no developer startup command for end users. The first run creates a blank workspace with an administrator chosen by the user. Older external databases remain separate. The desktop installer and ZIP are unsigned and excluded from Git.

Start with [organization onboarding](specs/onboarding.md), [release instructions](specs/08-release.md), [enterprise QA](docs/ENTERPRISE_QA.md), [agent permissions](docs/AGENT_PERMISSIONS.md) and [connector coverage](docs/INTEGRATION_MATRIX.md). Source development and seeded regression checks still use a separate isolated local API. Do not seed the installed profile. Older handoffs below describe earlier checkpoints.

## Interface checkpoint · 2026-12-23

Use the current release instructions below. Run migration 019 before launching the matching API. Health weights are in Settings. Agents has four sections. Check the [QA report](QA_REPORT.md) for the current Windows artifact and verified flows. The local preview uses the built web bundle. Rebuild with `pnpm.cmd desktop:build` after web edits.

## Historical handoff · Windows evaluation build

Branch `codex/verakis-desktop`. These notes apply to the earlier external service build. Begin with AGENTS.md, the capability table in COMPLETE_PRODUCT_SHEET.md and [release instructions](specs/08-release.md). The API, PostgreSQL, connectors and scheduler run outside the packaged renderer. Use the pinned pnpm and run the compiled API against the correct database. Workspaces require migrations through 019. Site-specific credentials stay out of Git.

- Local development uses the API on 127.0.0.1 port 4000. A separate browser preview is available on port 3100. Start the desktop with `pnpm.cmd desktop` after the build.
- The latest local ZIP and digest are referenced by release/latest.txt. The binary stays local. Rebuild it from the tracked scripts on a fresh checkout.
- Verification covers 10 crews, 15 registered agents, three durable goals, 11 local manager MCP tools, account health and outcomes, inbox and calendar adapters, access boundaries, synthetic voice input and packaged restart. The production-mode tests use a temporary database and local services.
- Still outstanding are real provider acceptance, physical microphone testing, distribution signing, clean-machine validation and deployment-specific performance and accessibility checks. See FUTURE_UPDATES.md. Earlier unsuccessful Save Playbook events are historical and retained.

## Governance verification

Use the migration CLI to provision a fresh database before pinning its workspace identity. Never run the demo seeder on an organization database. The production-mode smoke runs inside the disposable journey and uses generated keys. See specs/07-governance.md.

## Memory retrieval

Ask “What do you remember about Acme?” to filter active notes by topic. Test through POST /api/v1/verakion/stream and the actor's /api/v1/verakion/memory records. Approval records never enter the search index.

## Confirmed meetings

Apply migration 016 with the full migration set. From an account, open Communication and meetings, sync a permitted contact and prepare a draft with meeting options. The scheduler monitors replies when enabled. Sync Gmail checks immediately. Booking results and private briefs appear in Goals.

## Desktop goals and account operations

Run node apps/desktop/goals.test.cjs with VERAKIS_DEMO_TEST=1 after rebuilding the API and desktop. It operates only on a seeded demo environment and saves a synthetic suppressed stakeholder. The communication worker requires SCHEDULER_ENABLED=true. See specs/06-mail.md for opt-in scopes.

## Durable specialist coordination

Phase 3 now uses the intelligence and communication services. Apply migrations 013–015 and 018. Type “Start review for Acme Robotics” in chat. Use VERAKIS_DEMO_TEST=1 with node apps/api/demo-journey.cjs against a loopback test cluster for repeatable execution coverage.

## MCP transport

Register authenticated /api/v1/mcp and /api/v1/mcp/tools. See specs/03-mcp.md for protocol, external access and idempotency.

## Workspace access

Apply migration 012. Read workspace_identity.id in the intended database and set WORKSPACE_ID in production. Sign in again after upgrading. Admins manage membership in Settings.

## Phase 3 build contract

Continue from 8861067. The agent directory contains six background agents, five registered specialists and four planned roles. Build communication, customer intelligence and MCP adapters separately to avoid competing edits. Run the verified root commands in AGENTS.md before publishing each checkpoint.

## Phase 2 acceptance

Verification included 228 package tests, Electron smoke, workspace and speech regressions, and a disposable account decline and demo connector journey. Published segment totals now use the same exposure definition as Reports. See QA_REPORT.md for limits and ISSUE_REGISTER.md for failure paths.

Branch codex/verakis-desktop. Launch with pnpm.cmd dev:desktop against the configured API on 127.0.0.1:4000. Local preview at http://127.0.0.1:3100. Use apps/desktop/README.md for demo commands. The newest results in QA_REPORT.md supersede the historical recovery checkpoints.

## Demo connectors and automatic scheduling

Google writes have a timeout, booking ID and reminder. Only availability retries a short transient failure. The demo journey includes in-process Gmail delivery, MCP-compatible list/call messages and a fake calendar. Live mail integration remains draft-only.

## Contextual help and visual consistency

Highlight text on authenticated pages. Alt + I focuses the assistant. Escape or clicking outside dismisses it. Source and recent follow-ups are posted only when asking. Demo mode uses local rules. Dashboard uses the shared neutral palette.

## Portfolio and agent operations

Added migration 011, portfolio, outcomes, delegation and saved filter endpoints. Restored event payload routing. Run the API demo journey only with VERAKIS_DEMO_TEST=1, a loopback DATABASE_URL and database creation privileges. History retains old failed runs.

## Voice input and playback

Windows .NET Framework helper compiled by desktop:build. Test with VERAKIS_DEMO_TEST=1 and node apps/desktop/voice.test.cjs. No raw audio persisted. Microphone use needs session permission.

## Verakion operations

Migration 010 adds workspace_workflows and tasks.workflow_id. Verified a saved preference in chat, task edits and workflow progress in Electron. pnpm.cmd migrate first. Run apps/desktop/workflows.test.cjs with VERAKIS_DEMO_TEST=1 only on a fresh seeded local API.

## Account navigation and desktop identity

Checked the desktop at 960 × 640. Reopen with pnpm.cmd dev:desktop against localhost API. Baseline gaps tracked in ISSUE_REGISTER.md.

## Earlier milestone, desktop foundation and first chat flows

On 2026-12-21 (workstation date), added apps/desktop/main.cjs and smoke.cjs, package scripts, Electron, Playwright Core and local Geist. Updated apps/web entry, CSS, theme, preferences, session client, Markdown, Layout, login, history, VerakionPage, pipeline and VerakisMark. Reused recovered routes and components. Superseded dark styles and removed the hardcoded login hint. A user must sign in at the start of each desktop session. The session token survives reload in sessionStorage and is cleared on logout. The first authenticated screen is Verakion. The desktop loads verakis://workspace/ with an independent API at http://127.0.0.1:4000. See apps/desktop/README.md.

Verified pnpm run build, API typecheck, 222 passing tests across nine workspaces and pnpm test:desktop using isolated PostgreSQL. Inspected Electron screenshots at default and 960 x 640. Fixed narrow history wrapping, a redundant avatar after a turn and inaccurate link labels. Checked login, briefing, persisted trace, chat, search, all nine routes, reload and logout. No renderer errors or API warnings during the final navigation pass. These checks do not verify every operation on every route.

At handoff the local demo API, disposable PostgreSQL on loopback port 54936 and preview http://127.0.0.1:3100 are running. The preview serves the latest renderer. Relaunch with pnpm desktop while that API runs. The temporary database is development-only. Its credentials are outside Git. Start a new dedicated dev stack using the instructions below after a reboot. The Impeccable updater added local .gemini/settings.json outside the delivery commits.

Next implement phase 2 speech input with an Electron-compatible recognition adapter, explicit permission and editable transcript tests, then Tasks, Memory and Workflows views. Open issues include signed packaging, external OAuth browser handoff, a large renderer chunk, unsupported live verification and organization isolation. Direct schedule_call is automatic subject to authorization. Do not restore the earlier unconditional gate.

## Revenue reconciliation during desktop verification

Opening all sections in Electron revealed that reports and dashboard counted only 40 percent of amber MRR and the report repeated a single value for 14 days. Changed briefing, dashboard, reports, scores repository, session digest, AI formatting and both report screens to show gross exposure and risk history valued at current MRR. No historical revenue records inferred. Verified SQL total $82,500 for four at-risk demo accounts, consistent across chat, dashboard and reports. The 201-account temporary-table PostgreSQL regression passed with day totals 0, 20100 and 20000. Build, existing 221 tests and Electron smoke passed. Next record and ship the desktop foundation.

## Authenticated stream and local tools

Changed Fastify CORS and auth, Verakion stream and landing, llm/local-provider, web API, execution cards and VerakionPage. Use POST /api/v1/verakion/stream with bearer header and JSON content, threadId optional. Removed query JWT path because request logging could capture private prompts. A deterministic development provider runs existing tool plans and the audited action loop when no chat keys exist. No generated model output in that mode. No cross-thread stream cancellation when adopting the server thread id. Normalized trace payload and activity dates. Upcoming calls require an external event ID. Full build and 221 tests passed. Local HTTP tests confirmed 401, 400, 404 for absent auth, blank content and missing thread, disallowed origin rejection in CORS, six saved messages, three risk trace steps, risk total, named account and disconnected scheduling. Reopened trace in Edge. Next launch desktop workspace and inspect window sizes.

## Phase 1, automatic scheduling correction

The latest user direction supersedes the interim calendar approval requirement. Explicit scheduling instructions run automatically for authorized users unless a matching policy restricts execution. Changed agent-loop, tools, specialist and coordinator instructions, plan context and Google availability handling. Mock booking, policy, viewer and conflict tests passed within 96 API tests. No live event created. Replaced capped account reads in landing and risk lookup. Isolated health, browser login and briefing verified. SQL reports four at-risk demo accounts totaling $82,500 MRR. No API warnings or exceptions observed. Next implement the desktop renderer and authenticated stream.

## Phase 1, safety and baseline

Updated apps/api/src/agents calendar metadata, agent prompts and loop tests. Calendar chat now proposes first. Fixed scheduler configuration parsing and tested false/0. Updated packages/ai briefing and tests to check revenue-first language without equating missing data with a secure portfolio. All 218 tests passed including PostgreSQL. Rebuilt API and AI, restarted the isolated API with scheduling disabled, checked health, signed in and inspected the briefing again on the same ports. No Google action tested or taken. Next add the desktop shell and authenticated chat transport.

## Recovery round, 2026-12-21 (workstation date)

Phase 0 completed on the recovered temp baseline ee5fc0c. Remote AksAad/TT has the same single commit. Work continues on codex/verakis-desktop. Both supplied briefs override historical guidance. Read COMPLETE_PRODUCT_SHEET.md for scope, specs/RECOVERY.md for evidence and apps/web/DESIGN.md for materials.

Reviewed Git history, tracked files, handover, context, claude, specs, ADR-004, workflow notes, Compose, manifests, migrations, auth, services, agents, Google and React surfaces. Added the three tracking documents, feature specs, product and design references. No initial application rewrite. Reuse Fastify, PostgreSQL, domain packages and React Router. Electron will serve built React assets in an isolated renderer.

pnpm run build succeeded on Node 25.9.0 and pnpm 11.5.3. Ran pnpm -r --no-bail test against a fresh disposable PostgreSQL instance. 214 passed, 2 failed in packages/ai/src/briefing-generator.test.ts. All 92 API tests passed, including four real database tests. Docker engine unavailable. No personal .env, existing database, provider keys, outbound messages or live Google services used. Bootstrapped all nine migrations and ran existing seed only in disposable storage. /health returned ok. Signed in via Edge and inspected the recovered workspace with 12 demo accounts. Composer below viewport at 1350 x 840. Chat requires a provider key.

Running at recovery check were http://127.0.0.1:3100 and http://127.0.0.1:4000/health. For a fresh checkout run pnpm install --frozen-lockfile, pnpm run build, set DATABASE_URL to a dedicated development database in the process environment, then pnpm migrate, pnpm seed (empty demo database only), pnpm dev:api and pnpm dev:web in separate terminals. Use Node 22.13+ compatible with pnpm 11. Never seed customer databases. Next repair the deterministic briefing contract and gate calendar execution, then implement specs/01-desktop.md and specs/02-workspace.md. Later work follows the product sheet.
