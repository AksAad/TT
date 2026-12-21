# Issue register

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
| V09 | High | P1 | Send a follow-up or discover MCP tools | No production mailbox listener or MCP transport | Demo-only coverage in apps/api/demo-connectors.cjs. Production Gmail remains draft-only. |
| V10 | High | P1 | Expired Google connection or unexpected provider body | google.ts trusted malformed success data and had no timeouts | Guarded token, draft and event responses. Bounded retry only for availability. Vitest passed. |
