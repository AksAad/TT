# Integration compatibility and acceptance evidence

## Deployment additions · 1.1.0

| Interface | Verified | Remaining |
| --- | --- | --- |
| Shared HTTPS | Real local TLS and PostgreSQL with two packaged Windows clients and separate member credentials | Customer certificate and network, second physical machine |
| Backup | Real pg_dump and pg_restore 18.7, portable local recovery and account-bound snapshots | Offsite scheduling, disaster rehearsal |
| Update channel | Real signature and integrity checks with simulated feed and installation, separate offline Setup run | Production publishing and live upgrade |

## Scope

Use this matrix to decide which connectors can enter a controlled pilot. A public discovery response establishes reachability only. The Google and CRM tests used synthetic credentials and injected HTTP responses. No authenticated provider sandbox, real mailbox, customer account, external message, calendar write or paid model was used. No provider is certified for customer rollout by these tests alone.

| Surface | Operations in scope | Evidence | Limits and recovery |
|---|---|---|---|
| CSV | Preview, explicit field mapping, skip columns, update accounts, append signals and rescore | Real local parser, API, transient PostgreSQL tables. Read the [JSONPlaceholder public users fixture](https://jsonplaceholder.typicode.com/users), converted company and city into CSV, mapped 10 companies without errors. | Preflight stops validation errors before writes. Database failures can leave partial results. Review saved rows before retrying. Reimport appends signal history. No delete. |
| Salesforce | Read accounts by SOQL using instance URL and bearer access token | Mock HTTP covers missing credentials, query, mapping, pagination, 401 and partial page failure | My Domain HTTPS only. Replace expired tokens manually. Company annual revenue is excluded from subscription MRR. Import contract values separately. No outbound writes. |
| HubSpot | Read companies via bearer access token | Mock HTTP verifies authorization, explicit redirect refusal, single 503 retry, pagination and disconnect | Replace credentials manually. No contact or deal writes. Test the organization's company property definitions before relying on imported values. |
| Zendesk | Read organizations, tickets, open count, available resolution times and satisfaction | Mock HTTP plus temporary SQL. Tested paginated tickets, rejected foreign next page, disabled sync, unauthorized response, retry, persistence, assignment by external ID and rescore dispatch. | Provide subdomain, email and API token. Map organization ID to `zendesk_id`. Check availability of ticket metrics on the target plan. No ticket writes or automatic token renewal. |
| Mixpanel | Read a saved US Insights report with service account, project and bookmark | Mock request and series fixture. Validated query IDs, Basic auth, latest observation and malformed value warning. API shape reviewed against [Query Saved Report](https://docs.mixpanel.com/reference/insights-query). | Group by external account ID. Map `mixpanel_id` first. Name the four series `dau_wau_ratio`, `sessions_30d`, `feature_adoption_pct`, `days_since_last_login`. Verify group nesting and units against a real report. No EU routing, writes or automatic credential refresh. |
| Google identity | Authorization code, user token storage, renewal, disconnect | Public [discovery document](https://accounts.google.com/.well-known/openid-configuration) read. Mock exchange tests cover workspace mismatch, bad state, missing refresh token, revocation, stale users, persistence failure and concurrent refresh. | Complete an actual consent flow and revocation in an approved test tenant. Verify OAuth registration, callback and scopes. |
| Gmail | Thread sync, matching, draft, reply checks, scheduled follow-up and delivery | Public [Gmail v1 discovery](https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest) read. Mock transport with disposable SQL tests for recipient isolation, single-claim delivery, disconnect, reply handling and ambiguous send results. | Never automatically repeat uncertain sends. Reconcile with the test mailbox. No real mail sent. |
| Calendar and Meet | Free/busy checks, booking, meeting link, moves, cancellation | Public [Calendar v3 discovery](https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest) read. Mock transport and local SQL tests cover participant conflicts, unavailable calendars, DST, call persistence and cancellation replay. | Automatic when authorized and conflict-free. Calendar sharing and provider links still need a controlled tenant test. |
| Teams | Prepare a meeting link | Local storage, title and link presentation tested | Link preparation only. It does not confirm provider booking or send an invitation. |
| MCP | Authenticated local discovery, policy checks, replay and configured read-only upstream | Fastify mock tests check scopes, origin and protocol, idempotency, unavailable service recovery, session propagation and paged discovery | No live external MCP service verified. Review each allowlist before enabling it. |
| Model providers | Deterministic local processing and optional external model paths | Local workflows only for this acceptance pass | No paid or customer endpoints called. Verify privacy terms, residency, vendor billing, model availability and fallback behavior before enabling provider keys. |

## Operational notes

- Administrators open Integrations to save or replace read-only credentials. A saved credential means **Not tested** until the first successful sync. Managers and higher roles may sync and import. A disabled connector refuses sync.
- Connector credentials are encrypted with the workspace key and are omitted from API responses. Existing nonempty unencrypted settings are wrapped at API startup when a private key is configured. Re-enter credentials for legacy field names and rotate credentials that may have appeared in historic exports, backups or responses. A missing development key blocks new saves.
- On a partial sync, inspect warnings before retrying. Failed pages preserve the last completed cursor when supported. Successful completion clears the cursor. The next full run can import older signals again. Single-process sync locking does not coordinate multiple replicas.
- CSV files must use UTF-8, at most 5 MB, 100 columns and 5,000 data rows. Use exact account names and stable external IDs. Avoid parallel imports into the same accounts. Ingestion rejects ambiguous mappings and skips signals with unknown external IDs. Blank values preserve account fields. Review warnings after import.
- The live acceptance step requires organization-approved test accounts. For each provider reconcile source and destination counts, replace or revoke credentials, restart the application, repeat reads, and confirm isolation with another workspace. Use a controlled mailbox and calendar for any delivery or attendee notification test.

## Repeatable local verification

Run from the root after building, against a migrated disposable loopback PostgreSQL database. Set `VERAKIS_COMM_TEST=1` and the isolated `DATABASE_URL`. Run `pnpm.cmd --filter @verakis/connectors test` for 17 checks. Run `pnpm.cmd --filter @verakis/api exec vitest run src/http/routes/integrations.test.ts src/http/routes/google-oauth.test.ts src/services/communication.test.ts src/integrations/google.test.ts src/http/routes/mcp.test.ts` for the 48 targeted route, Google, MCP and SQL checks. The connector SQL fixture uses temporary tables scoped to one connection. Keep all live provider credentials unset.
