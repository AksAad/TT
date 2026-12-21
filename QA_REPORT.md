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
| V04 | Persist tasks and recall memory | Electron created, edited and removed task, preserved date and draft, recalled and forgot preference. Three concurrent requests yielded one run. Completion, replay, partial cancellation and invalid date passed | Pass | Demo API |
| V03 | Speech and safe denial | Windows synthesized WAV yielded interim and final words with a misrecognition. Electron denied microphone cleanly, injected transcript remained editable and native read-aloud started and stopped | Partial | No physical mic or non-Windows test |
| V05 | Exercise presets, persistence, report details, crews | Electron covered 8 presets, saved, reloaded, edited and deleted a segment, opened 9 reports, drilled into an account and searched the calendar role | Pass | Isolated 12-account dataset |
| V07 | Decline, recovery, replay, delegation | Initial seed had 12 validation failures. New isolated replay scored 100, added $32K to exposure, created one critical task across two runs and recorded recovery events. Scripted provider delegated to account intelligence and consolidated a real summary | Pass after fix | AgentScheduler.register |
| V06 | Select word, focus, ask twice, scroll, dismiss | Missing panel ref initially blocked position and shortcut. Fixed and rechecked Alt+I, bounds at 960 × 640, follow-ups, Escape, edit-field exclusion and Dashboard palette | Pass | SelectionAssistant |
| V08 | Calendar conflict, timeouts, retry and replay | Agent and demo connector tests reject busy slots and duplicated event IDs. Successful write includes reminder, persists scheduled_calls and one follow-up | Pass | No live provider |
| V09 | Mail, reply and tool contract | Demo thread, policy, wrong recipient, duplicate sink, task cancellation, tools/list and guarded tools/call passed | Demo only | No live mailbox sync or external MCP transport |
| V10 | Invalid OAuth response, expiry, failure, reconnect | Adapter tests exercise failure, permission, expiry, single-flight refresh, disconnect, reconnect, throttling and timeout. API suite 103 passed | Pass | No customer credentials |
