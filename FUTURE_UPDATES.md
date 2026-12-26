# Future updates

## Remaining rollout gates · 1.1.0

- Provision a managed HTTPS endpoint per organization, protected credentials and monitored scheduled backups. Repeat [two-client acceptance](docs/SHARED_WORKSPACE.md) from separate physical PCs, including host and workstation reboot and outage recovery.
- Test organizational retention and recovery objectives with large backups and off-device restoration. Check roles, secrets, integrations and scheduler behavior after cutover.
- Supply an approved Windows signing identity, publisher key and HTTPS feed. Pilot an actual version upgrade through [signed updates](docs/UPDATES.md). Review licensing and live provider credentials separately. Older backlog entries on missing shared mode and backups predate 1.1.

Review existing seeded deployments for legacy demo credentials. Updating the seed command does not rotate old accounts.

For multi-process deployments, propagate risk threshold edits across API replicas. The current local runtime applies changes in the process handling the save and reloads on startup. Validate organization provisioning and agent permissions with each deployment’s access model.

## Standalone pilot gates · 25 December 2026

See [enterprise QA](docs/ENTERPRISE_QA.md). Verify cold launch after a physical reboot on a clean machine, signed upgrades, offline backup restoration with DPAPI key access and controlled rollback. Review customer licensing and third-party notices. A shared multi-device deployment needs a separate authenticated service architecture. The standalone application is isolated to one Windows user profile. Validate live integrations in approved sandbox tenants before wider rollout.

## Remaining release work

1. Validate a designated mailbox, calendar permissions, token revocation, real model configuration and an approved read-only MCP service. Never point isolated test commands at those accounts.
2. Sign the Windows distribution with the publisher certificate. Exercise clean-machine setup, upgrade and restore from backups under the intended database roles.
3. Verify microphone hardware, screen-reader navigation, display scaling and sustained large-portfolio load. Local tests include 201 accounts, synthetic speech, offline retry and a packaged restart.
4. Check representative CRM, usage and support mappings and reconcile observed business outcomes before publishing attribution claims.

Earlier milestone notes below describe issues encountered during recovery. Use the current product table and tests for capability status.

Memory retrieval is lexical and limited to the active notes returned by the repository. Evaluate multilingual recall on representative data before selecting an additional embedding provider.

Check mailbox-specific quoting, sharing permissions and delivery behavior with a designated tenant before rollout. Ambiguous replies stay unbooked. Review the recorded thread and offer new times when needed.

Current requirements remain in COMPLETE_PRODUCT_SHEET.md. This log records dependencies, risks and optional improvements.

|Priority|Item and reason for deferral|Dependency and proposed approach|
|---|---|---|
|P0|Preserve deployment isolation.|Use separate API deployments, database roles, signing keys and encrypted backups per workspace. Never share a database between organizations.|
|P0|Two approval systems can diverge. Prevent unauthorized automatic execution.|Phase 3 policy work. Recheck role, account, approved payload and policy at execution. Add replay tests.|
|P1|Some portfolio reads cap accounts and make per-account queries. Large datasets could mislead.|Phase 4. Compare SQL aggregates to paginated fixtures and index latest signals.|
|P1|Provider token rotation, revocation and mailbox scopes need live test accounts.|Phase 6. Use labeled local adapters, then limited consent and expiry tests.|
|P1|Reconcile incomplete provider writes.|Retries are bounded and observed outcomes are recorded. Verify upstream receipts for interrupted writes before authorizing new work.|
|P2|Large initial web bundle and dense legacy tables.|After workspace changes. Split routes, profile rendering and check keyboard access with 100k accounts.|
|P2|Connector monitoring and trace export lack operational evidence.|After scheduler verification. Add bounded probes and redacted metrics.|
|P3|Expansion signals, Slack, Stripe and warehouse adapters are historical opportunities.|After core retention workflow. Define least-privilege manifests and evaluate demand.|

Phase 1 checkpoint. Direct chat bookings run automatically where policy permits. The landing and risk tool limits are removed. Profile all-account reads and migrate to scoped SQL aggregates. The P0 policy item remains open for alternate execution paths, concurrency and other tools.

Stream checkpoint. Local provider supports a limited command set. Expand deterministic intents and contextual references under phase 3. Persisted trace display and disconnected booking labels corrected. Review legacy API clients for the POST transport change.

P1 revenue history. The risk trend uses current MRR because no contract-value history exists. Add effective-dated billing records after provider ingestion and compare historical and current valuation. Benchmark the day-by-account query before enterprise rollout.

### Desktop checkpoint

|Priority|Item and reason for deferral|Dependency and proposed approach|
|---|---|---|
|P1|Desktop denies permissions by default. Voice and Google sign-in need scoped native integration.|Phase 2 speech and phase 6 OAuth. Request microphone only on user action and implement a validated system browser callback.|
|P1|Session-only credentials require login after restart.|Before distribution evaluate OS-protected storage and session revocation. Never persist bearer tokens in plain local storage.|
|P2|Current Electron build depends on a separately managed loopback API.|Phase 8. Add environment-bound service configuration, signed packaging, update testing and deployment checks.|
|P2|Light surfaces verified primarily for chat. Long tables and forms require deeper review.|During each module phase test real data, keyboard access, reduced transparency and zoom.|



### Account navigation and desktop identity

| V01–02 | High | P1 | Return to Accounts | List state and display precision | History restore, full set filter, compact metrics and sidebar toggle verified. Counterfactual impact missed in initial screenshot and now uses Summary too. |

### Verakion operations

| V04 | High | P1 | Tasks, workflows, memory | Missing UI and orchestration, UTC shift in mapTask | Added Operations, transactional routes and local date conversion. Electron and API passed. Live model behavior remains unverified. |

### Voice input and playback

| V03 | High | P1 | Voice | Missing speech bridge | Added scoped IPC, native and browser adapters. Windows recognition can mishear phrases. Review before sending. |

### Portfolio and agent operations

| V05 | High | P1 | Segments, Reports and Agents | Pages lacked joined data | Added portfolio views and scoped traces. Electron passed. Recent agent report limited to last 50 runs. |
| V07 | High | P1 | Seed or recalculate risk, inspect Agents → Save Playbook | services/domain-services.ts publishes accountId. AgentScheduler.register nested it under event, so SavePlaybookAgent.validate rejected all 12 agent_runs before draft or task creation | Pass fields through to runner. Verified isolated decline, task, audit, portfolio change and deduplication in apps/api/demo-journey.cjs. Prior failures retained. |

### Contextual help and visual consistency

| V06 | Medium | P2 | Select Sessions in Segments | Missing handler and later missing panel ref | Added SelectionAssistant in Layout, attached ref, verified positioning and follow-ups. |

### Demo connectors and automatic scheduling

| V08 | High | P1 | Book from account or bulk with unavailable calendar | schedule route swallowed freeBusy errors. Bulk skipped availability. Neither checked account blocks | Added verified availability, time and account checks, booking keys, reminders, post-call task CTE. Mock booking and replay passed. Inaccessible participant calendars prevent booking. |
| V09 | High | P1 | Send a follow-up or discover MCP tools | No production mailbox listener or MCP transport | Demo-only coverage in apps/api/demo-connectors.cjs. Production Gmail remains draft-only. |
| V10 | High | P1 | Expired Google connection or unexpected provider body | google.ts trusted malformed success data and had no timeouts | Guarded token, draft and event responses. Bounded retry only for availability. Vitest passed. |

### Phase 2 acceptance

| V11 | High | P1 | Ask chat to act on a partial name | findAccount took first search result. Gmail mirror attempted a contact name or fallback sender | Require one matching account, reject invalid dates, require explicit Gmail recipient. Isolated task, ambiguity and draft checks passed. |
| V12 | High | P1 | Schedule a call with a toISOString() timestamp | Local regex allowed whole seconds only | Added fractional seconds and disconnected Google regression. |
| V13 | High | P1 | Agents → Segment Health → Run now, then view published Segments | packages/agents/src/segment-health.ts filtered red only before writing segment_reports. Initial observation also inferred deterioration without a baseline | Include scores above 39 and wait for a prior observation. Agent regression test and four seeded totals verified. Earlier snapshots remain historical. |

### Phase 3 build contract

Verify the worker, all fifteen roles, access boundaries, scheduled work, package launch and external integration limits before marking complete.

### Workspace access

Use independent signing keys and database roles for each deployment. Rotation invalidates existing sessions. Verify database permissions and encrypted backups on the deployment host.

### MCP transport

Keep VERAKIS_MCP_TOKEN server-side. Validate upstream tool names, read-only contracts and access before enabling the client.

### Durable specialist coordination

Reconcile failed or uncertain dispatches against Google before a new request. Live Google and upstream MCP accounts remain untested. Recovery goals compare historical workflow outcomes and never send an unsolicited email.

### Desktop goals and account operations

Use a designated test mailbox to validate Google consent, mailbox scope upgrades and invitation delivery. Rerun desktop QA whenever account data contracts change.
