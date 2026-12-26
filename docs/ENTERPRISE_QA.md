# Verakis enterprise readiness review · Windows x64 · 25 December 2026

## 1.1.0 pilot results · 26 December 2026

The installed build d34fc9c0 passed on one Windows computer. The per-user installer SHA-256 is `8d04f5c23c32158d1bf1477832678b017dc8ca2f05930e7bdeaf694fed14ddaf`. Both shortcuts resolve to the versioned binary and icon.

| Check | Evidence | Boundary |
| --- | --- | --- |
| Shared host | Two simultaneous packaged profiles signed in independently and displayed the same imported account. Untrusted TLS, foreign origin, wrong ID, reader writes and disabled sessions failed. Reader memory excluded the owner's entry. | Disposable HTTPS server with ephemeral certificate trusted only for the fixture. Separate hardware and customer network pending. |
| Shared recovery | Encrypted dump of a live 18.7 test database restored to a separate empty target. Checked workspace ID, migration grants and account. Wrong key and occupied target refused. | 18.7 dump tool refused a 19.0 server. No production backups scheduled. |
| Local recovery | Portable archive restored into original and new profiles. Tamper, invalid credentials, wrong key, JWT rotation and safety snapshot rollback tested. Installed profiles rejected foreign sessions and records and recovered from abrupt termination. | Disposable data. No physical reboot or hardware replacement. |
| Updates | Nine tests exercised signing, replay, expiry, corruption, retry, staging, install failure and restart. Actual offline Setup installed locally. | Mock update transport and installer in automated tests. No live publisher policy, Authenticode certificate or feed. |
| Existing product | 276 package tests, two discovery tests, demo journey, desktop smoke, workflows, workspace, goals, voice and layout passed. | [Provider evidence](INTEGRATION_MATRIX.md) remains unchanged. No customer writes. |

Proceed with a controlled pilot using [deployment instructions](SHARED_WORKSPACE.md). Keep general availability gated on the outstanding deployment, security and provider checks. The following sections record the previous local-only baseline.

## Decision

Use this build for a controlled single-workstation pilot with synthetic data. Hold broad production distribution. The installer works offline and the desktop owns its local API and database. Each Windows profile hosts one organization. Employees using different PCs do not automatically join a shared organization. A machine administrator or person with access to the same Windows identity is inside the local trust boundary.

## Installation and lifecycle

The tested package was built from the standalone code in commit 2e6f014. The x64 installer ran in quiet mode on the development workstation. Both Desktop and Start menu shortcuts resolved to the matching executable and icon. Opening the Desktop shortcut produced a responsive Verakis window. A separate development service was also running during QA. The test verified a distinct workspace database and API URL in each packaged profile. No platform developer tools are used by the installed startup path.

| Artifact | SHA-256 |
|---|---|
| Verakis-1.0.0-win32-x64-f4a8074a-Setup.exe | 948cca0ea1d89af9cc8e123d77da2aeb36ae29f1d52992a4a17db092b86acc76 |
| Verakis-1.0.0-win32-x64-f4a8074a.zip | 1a5cf5d80e5f470426f2bc88709559bc042605d614345589518b78a80632ee5b |

## Regression evidence

- Full build and 274 package tests passed with the optional PostgreSQL communication fixture enabled. The disposable API journey passed including identity mismatch, member deactivation, viewer restrictions, key rotation, event replay, task creation, authorization, 10 crews, 15 agents, MCP and durable goals.
- Packaged first launch initialized PostgreSQL 18.7 through migration 019. Created an organization and owner, mapped monthly revenue and NPS, imported two synthetic customers, paused and resumed an agent, opened the risk trace and closed the app. The PostgreSQL PID file disappeared on exit. On relaunch an interrupted login showed recovery, sign-in succeeded and stored accounts, conversation, execution trace and approvals were available.
- Two installed processes with distinct test profiles used the same administrator email and separate credentials. The second rejected the first profile’s bearer token and customer ID. Its user list excluded the extra member. Its accounts, workflow, memory and integration lists stayed empty while the first profile had one of each. The reverse token check failed as expected. The test forcibly terminated the verified North Electron process and reopened its profile. The app recovered the existing cluster and all four record sets without manually starting either service. Run `node apps/desktop/isolation.test.cjs` on the installed QA build with VERAKIS_DEMO_TEST=1 to repeat. These tests verify local application boundaries. They do not simulate an attacker with control of the Windows account.
- Desktop smoke, workspace, workflows, goals and synthetic voice checks passed. Seeded checks covered health, account history, filters, segment editing, reports, task and workflow replay, chat, selection dismissal, disabled Google controls and agent execution. The database journey simulated Gmail confirmation, availability conflicts, autonomous booking, replay protection and follow-up tasks.
- The [integration matrix](INTEGRATION_MATRIX.md) lists capabilities and failure modes per provider. Live reads used public JSONPlaceholder and Google discovery only. Authenticated provider paths used isolated adapters or mocked HTTP. No messages or meetings were sent. No live Salesforce, HubSpot, Zendesk, Mixpanel, Gmail, Calendar, Teams, upstream MCP or paid model acceptance is claimed.

## Desktop layout audit

The script in apps/desktop/layout.test.cjs rendered 96 states at 960 × 640 and 96 at 1380 × 900. No uncontained overflow or captured renderer errors remained. It measured visible content, distinguished locally scrollable tables from page overflow and skipped intentional truncation. It used a simulated first-run check for layout. The packaged test independently created the real first administrator.

The sweep visited login, both sidebar states, briefing, all eight Verakion tabs, task/workflow/memory editors, dashboard drill-down, account risk filters, detail disclosures, scheduling and task dialogs, audit details, logs, seven segment options, four grouping dimensions, nine reports, every directory agent and all five agent sections, four connector forms, CSV mapping, inbox tabs, onboarding and settings. This establishes navigation and rendering coverage. It does not certify every destructive control, every content length, accessibility, localization, screen-reader behavior or every DPI setting.

## Failures and root causes

| Location | Finding and change | Verification |
|---|---|---|
| apps/desktop/standalone.cjs | Windows initdb treated the dash as a filename. Feed a generated password using a private named pipe. PostgreSQL inherited the control command’s pipes. Wait on the controller exit with ignored stdio. | Fresh cluster, successful API readiness and shutdown |
| apps/desktop/Vault.cs | An interrupted initial browser profile could lose the key used to open stored credentials. Use Windows current-user DPAPI independently of browser state. | Reopen after desktop shutdown |
| apps/desktop/package.cjs | Electron’s service entry could exit before readiness. Explicitly import the service bundle as a library, isolating executable CLI paths. | Packaged setup and restart |
| apps/web/src/materials.css | Compact sidebar branding exceeded the space available. Reduce the inset and gap only at narrow widths. | Both layout sizes passed |
| apps/api/src/http/routes/integrations.ts and services/connector-settings.ts | Configuration shapes diverged and private settings were exposed. Validate provider fields, encrypt credentials, bind to the workspace and return a public projection. | SQL and HTTP fixtures, foreign envelope refused |
| packages/connectors/src and apps/api/src/services/ingestion.ts | Incorrect provider mapping could distort revenue or attach support signals to a similar name. Remove annual revenue as MRR and use explicit external identifiers. | Connector and import tests |
| apps/api/src/agents/permissions.ts | Disabling an agent must also block indirect execution paths. Check saved workspace permissions at execution. | [Agent controls](AGENT_PERMISSIONS.md) |

## Before real customer deployment

1. Sign the artifacts and verify SmartScreen, endpoint protection, standard-user installation, uninstall, DPI, microphone and reboot on a clean managed Windows laptop. A physical restart was not performed here. Verify the app can cold-start with development services absent and networking disabled.
2. Approve and test a recoverable backup policy, cross-machine key recovery, encrypted volumes, retention and removal. The local database files are not application-encrypted. The Windows user key protects service secrets. Do not copy only the database to another account.
3. Use approved test tenants for each provider. Test real OAuth grants and revocations, token expiry, rate limits, pagination, duplicate delivery, recovery, mapping acceptance and controlled writes. Reconcile revenue and health with customer source systems before enabling automation.
4. Validate deployment topology. A shared organization across multiple PCs needs a separately secured shared service, identity integration, remote access controls, monitoring and continuity design. Local jobs stop while the desktop is closed.
5. Approve product licensing, native dependency redistribution, signing, updates and rollback. Perform independent security review, customer-scale performance testing and accessibility testing.

See the [onboarding guide](../specs/onboarding.md) and [deployment instructions](../specs/08-release.md).
