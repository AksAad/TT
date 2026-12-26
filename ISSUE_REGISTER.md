# Issue register

## 1.1.0 verification · 26 December 2026

- Resolved locally — independent desktop profiles can join the same dedicated service. Tested on one physical Windows host with two packaged clients.
- Resolved locally — backup export, portable recovery, rollback, wrong password and tamper refusal. Shared dump initially failed against PostgreSQL 19 with 18.7 tooling. Matching 18.7 server and tools passed. Require matching tools for deployment.
- Open deployment dependencies — customer service, trusted DNS and certificates, managed backup schedule, actual second machine, publisher signing and hosted update feed. Automated update tests use controlled transport and installer doubles.

Later verification supersedes baseline observations.

| ID | Severity | Priority | Module and reproduction | Source and cause | Fix and verification |
|---|---|---|---|---|---|
| V01 | High | P1 | Open filtered account and return | AccountsPage loses state on unmount, registerAccountRoutes filters capped list | Open |
| V02 | Medium | P2 | Toggle navigation, inspect numbers and window | Layout topbar, transition overrides, format helpers and missing BrowserWindow icon | Open |
| V03 | High | P1 | Dictate or listen | VerakionPage lacks speech interface | Open |
| V04 | High | P1 | Manage follow-ups and preferences | VerakionPage lacks operations views, no workflow persistence | Open |
| V05 | High | P1 | View segments, crew activity and report families | Missing data bindings in corresponding pages | Open |
| V06 | Medium | P2 | Highlight text for help | No selection handler in Layout | Open |
| V01–02 | High | P1 | Return to Accounts | List state and display precision | History restore, full set filter, compact metrics and sidebar toggle verified. Counterfactual impact missed in initial screenshot and now uses Summary too. |
| V04 | High | P1 | Tasks, workflows, memory | Missing UI and orchestration, UTC shift in mapTask | Added Operations, transactional routes and local date conversion. Electron and API passed. Live model behavior remains unverified. |
| V03 | High | P1 | Voice | Missing speech bridge | Added scoped IPC, native and browser adapters. Windows recognition can mishear phrases. Review before sending. |
| V05 | High | P1 | Segments, Reports and Agents | Pages lacked joined data | Added portfolio views and scoped traces. Electron passed. Recent agent report limited to last 50 runs. |
| V07 | High | P1 | Seed or recalculate risk, inspect Agents → Save Playbook | services/domain-services.ts publishes accountId. AgentScheduler.register nested it under event, so SavePlaybookAgent.validate rejected all 12 agent_runs before draft or task creation | Pass fields through to runner. Verified isolated decline, task, audit, portfolio change and deduplication in apps/api/demo-journey.cjs. Prior failures retained. |
| V06 | Medium | P2 | Select Sessions in Segments | Missing handler and later missing panel ref | Added SelectionAssistant in Layout, attached ref, verified positioning and follow-ups. |
| V08 | High | P1 | Book from account or bulk with unavailable calendar | schedule route swallowed freeBusy errors. Bulk skipped availability. Neither checked account blocks | Added verified availability, time and account checks, booking keys, reminders, post-call task CTE. Mock booking and replay passed. Inaccessible participant calendars prevent booking. |
| V09 | High | P1 | Inspect integration permissions | Initial recovery lacked an MCP transport and mailbox monitor | Authenticated discovery, replay checks, scoped Gmail reply polling and confirmed booking verified with isolated adapters. Live tenant verification pending. |
| V10 | High | P1 | Expired Google connection or unexpected provider body | google.ts trusted malformed success data and had no timeouts | Guarded token, draft and event responses. Bounded retry only for availability. Vitest passed. |
| V11 | High | P1 | Ask chat to act on a partial name | findAccount took first search result. Gmail mirror attempted a contact name or fallback sender | Require one matching account, reject invalid dates, require explicit Gmail recipient. Isolated task, ambiguity and draft checks passed. |
| V12 | High | P1 | Schedule a call with a toISOString() timestamp | Local regex allowed whole seconds only | Added fractional seconds and disconnected Google regression. |
| V13 | High | P1 | Agents → Segment Health → Run now, then view published Segments | packages/agents/src/segment-health.ts filtered red only before writing segment_reports. Initial observation also inferred deterioration without a baseline | Include scores above 39 and wait for a prior observation. Agent regression test and four seeded totals verified. Earlier snapshots remain historical. |
| V14 | High | P1 | Re-submit a recovery goal or claim from two workers | No durable orchestration in the earlier runtime | Scope request IDs by actor, persist handoffs and claim one step at a time. Replay and stale job tests passed. |
| V15 | High | P1 | Use an expired, disabled or different organization's session | Prior JWT validation lacked database identity | Bind tokens to workspace and membership version. Governance tests passed. |
| V16 | High | P1 | Inspect earlier Save Playbook runs | Historical event runs lacked accountId. Event payload forwarding was fixed earlier. The manual API lacked a scoped alternative. | Added account selection and strict server validation. Electron verified success, and earlier failures remain visible. |
| V17 | High | P0 | Connect a deployment to the wrong database | Workspace check originally followed migrations | Check workspace identity before any server migration. Production-mode refusal verified in the disposable journey. |
| V18 | High | P1 | Provision a new workspace without demo credentials | No first-administrator command for an empty database | Added a one-time operator command and tested workspace mismatch, initial creation and repeat refusal. |
| V19 | Medium | P1 | Open account calls and signals | Call records omitted subjects and event URLs. Signal history was incomplete. | Migration 019, historical fallback labels and paired signal observations with display tests. |
| V20 | High | P1 | Change thresholds and check background agents | Agents read deployment defaults at startup. | Load saved values and update running agent configuration. Verify role limits and persistence in release checks. |
| V21 | High | P1 | GitGuardian Generic Password on caa0e6b | The detector matched `url.port` in the meeting link validation guard at apps/web/src/pages/AccountDetailPage.tsx line 671. | Closed as a false positive. GitGuardian activity confirms Ignored. No credential was exposed by this expression. |
| V22 | High | P1 | Windows initialization | initdb opened a literal dash and pg_ctl could leave inherited handles open. | Use a named pipe and track controller exit. Packaged first launch and restart passed. |
| V23 | High | P1 | Connector settings | Returned settings could expose credentials. | Encrypted configuration, public field projection and workspace validation tested. |
| V24 | Medium | P2 | Compact sidebar | Brand spacing exceeded 960px layout budget. | Reduced compact padding and gap. All 192 layout states passed. |
