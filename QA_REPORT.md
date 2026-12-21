# Verakis functional QA

Baseline f20e301 on Windows, Electron separate profile, built React, loopback API and isolated seeded PostgreSQL. No live sends.

| Test | Expected behavior | Actual behavior | Result | Failure location |
|---|---|---|---|---|
| Open at 960 × 640 | Composer accessible | Within viewport | Pass | — |
| Open Segments | Membership | Empty | Fail | SegmentsPage |
| Visit Verakion | Voice, tasks, workflows, memory | Only chat, activity, approvals, tools | Fail | VerakionPage |
| Inspect accounts | Return to sorted list | Transient filters and no back action | Fail | AccountsPage |
| Agents and Reports | Crews and report families | Partial run list and analytics | Partial | AgentsPage / ReportsPage |
| Select text | Contextual follow-up | No helper mounted | Fail | Layout |

| V01–02 | Restore name sorting and toggle navigation | Electron returned to sorted rows and toggled both ways, 16 web tests passed | Pass | No signed installer tested |
