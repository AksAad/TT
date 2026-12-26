# Verakis functional QA

## Windows 1.1.0 d34fc9c0 · 26 December 2026

Build and 276 repository tests passed with disposable fixtures. Nine update tests and two workspace target tests passed separately. The production demo journey and six desktop suites passed, including goals, workflows, layout and voice. Packaged onboarding and restart passed. Installed isolation survived abrupt termination. Two simultaneous packaged clients on one computer shared records over test HTTPS. See [detailed acceptance and limits](docs/ENTERPRISE_QA.md).

## Standalone enterprise pilot · 25 December 2026

[Enterprise QA report](docs/ENTERPRISE_QA.md) records build f4a8074a, 274 package tests, 192 measured desktop views, isolated journey and Windows package acceptance. See the [compatibility matrix](docs/INTEGRATION_MATRIX.md) for provider-specific limits. Earlier release hashes below are historical.

## Windows branding and login fixtures · 2026-12-23

253 package tests passed. The isolated journey used a unique password. Workflow, workspace, goals, voice and packaged restart checks passed. Verified executable resources and ICO against the tracked logo and read back both Windows shortcuts. Current unsigned build `Verakis-1.0.0-win32-x64-0418aec0.zip` SHA-256 `837d85855f1f5faf423e3bc271bff690c97a0d436c23fdfccea185e6a3293f06`.

## Shared workspace palette and account details · 2026-12-23

253 tests passed across nine packages with the SQL communication fixture enabled. Full build, disposable API journey, Electron smoke, workflows, workspace, goals and voice checks passed. Electron verified the shared Dashboard and Reports theme, full-row hover, outside dismissal, 15 agents, health settings, populated call and signal tables and focus and scrolling to Logs. Reviewed 960 × 640 captures. Existing demo contacts were used without adding a suppression fixture. No live provider writes were tested.

The packaged smoke test passed including restart and trace persistence. Unsigned Windows x64 `Verakis-1.0.0-win32-x64-4c0ba629.zip` SHA-256 `9b8c384702a5882630d790cbb262892d744a38e76e69e087030800f2d127bbd9`. Earlier results below are historical.

## Windows release candidate

First-run verification created an administrator on an empty disposable database, rejected a mismatched workspace and refused repeat provisioning. The subsequent isolated journey and production smoke passed.

The extracted Windows x64 evaluation binary passed checksum and file validation, isolated startup, offline login retry, sign-in, risk tool execution, history and trace persistence after restart, Approvals navigation and sign-out. Built desktop tests covered all nine reports, task and workflow changes, duplicate requests, account navigation, contact suppression, crew details, tools and goals. Renderer error collection was empty. The local preview returned HTTP 200 and API health returned ok. Verification used the same workstation, local rules and test-only Google adapters.

## Deployment isolation

Production mode was exercised locally on a disposable PostgreSQL database. A foreign workspace refused startup, read-only discovery excluded writes, a viewer could not create goals, disabling a member invalidated their session and rotating the JWT secret invalidated prior tokens. Captured logs excluded the tested credentials. Audit updates were rejected and the TRUNCATE guard was present. All 250 package tests passed after these changes.

## Memory and goal acceptance

250 tests passed across nine packages with the optional communication fixture enabled. The disposable journey passed again after the memory change. A separate authenticated check created a unique note, retrieved it by topic over the chat stream and removed it. A chat instruction completed a four-agent account review. Desktop checks passed for the Windows voice helper with synthetic input, microphone denial, transcript editing and playback controls. No physical microphone or customer data was used.

## Integrated booking replay

The production build and 248 package tests passed with isolated database checks enabled. The disposable journey exercised the communication service, simulated Gmail and Calendar, PostgreSQL claims, goal worker, calendar adapter and post-call task. A direct confirmation created one new booking. A quoted reply, expired offer and repeated sync created no additional events.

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
| V11 | Local automatic task and draft, account ambiguity and memory isolation | A task persisted with its exact date. Ambiguous match produced no execution. Draft creation and separate login isolation passed | Pass | Isolated demo journey |
| V12 | Schedule with JavaScript ISO timestamp | Fractional seconds initially fell through to help. Added timestamp parsing and regression case | Pass after fix | local-provider.ts |
| V13 | Reconcile published MRR with current reports | Segment Health previously summed red only. Rebuilt and checked each dimension against the seeded portfolio | Pass after fix | SegmentHealthAgent.execute |
| Final suite | TypeScript builds and package tests | 228 passed across nine packages. The web bundle still has a Vite size warning | Pass | No compile failures |
| Final desktop | Exercise production renderer using seeded API | Sign-in, resize, thread reload, trace, navigation, sign-out, task CRUD, workflows, recall, selection, reports and Windows speech checks passed. No renderer errors | Pass | Physical microphone excluded |

## Coverage limits

- The dashboard, briefing and current cohort use $82,500 gross MRR across four elevated accounts in the original 12-account fixture. A separate synthetic decline added $32,000. Historical failed runs are retained.
- The Gmail and MCP checks in apps/api/demo-connectors.cjs use in-process test adapters. Thread retrieval, delivery and reply processing run inside the harness. No live message is sent and no production background mailbox watcher is installed. Google Calendar and the provider use synthetic responses. The demo generator and tool loop run against real PostgreSQL records.
- Windows Speech recognized a synthesized WAV with an incorrect phrase. Permission denial, simulated interim and final results, editing and interrupted playback were checked separately. Physical microphone quality, other operating systems and packaged installers were not tested.
- CSV and Salesforce fixture tests cover parsing, bad data, authentication, pagination and partial responses. Other CRM adapters were registered, without end-to-end vendor tests. No production credentials were used.
- To repeat the checks, see [desktop development](apps/desktop/README.md). Use an isolated seeded environment. Desktop checks write history and task records.

### Workspace access

10 governance and agent-loop tests passed including stale, disabled, expired and foreign sessions. Inspected the Settings membership form at small desktop size.

### MCP transport

Nine MCP tests passed in isolation, including discovery and access controls. Live upstream connectivity remains unverified.

### Durable specialist coordination

Fresh PostgreSQL fixture executed all six background agents and all nine specialists. Concurrent workers, idempotent requests, changed-input rejection, cross-user cancellation, stale writes, three read failures and policy hold, reject, approve and cancellation passed. MCP created one task on replay and denied viewer writes. All 13 targeted MCP and communication tests passed with the database fixture enabled.

### Desktop goals and account operations

Electron rendered all 15 roles and 11 local MCP tools and completed a four-step goal. Verified the Save Playbook control requires an account and produced a successful run. Inspected dashboard weights, added and suppressed a synthetic contact, opened the timeline and verified disconnected mail cannot sync. No renderer errors. Historical failed runs were preserved.
