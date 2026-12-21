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
