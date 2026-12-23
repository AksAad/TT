# Account intelligence and segments

Signals show the latest and preceding measurements per type. Missing history stays unavailable and zero remains a measurement. The preview shows recent outcomes. **Show more** focuses the full log at the bottom of the account page.

## Phase 4 implementation

Apply migrations through `014_intelligence.sql` in the workspace database. The API uses the signed-in workspace and accepts no tenant selector. Open **Accounts** to search by name, sort by risk, name or MRR and filter by risk category. Open an account for signals, drivers, confidence, renewal, stakeholders, current owner and recent events. The dashboard links to members of each health band. Reports and segments use the same model.

## Health model

`apps/api/src/services/intelligence.ts` calculates health independently of churn risk. The defaults are heuristics. Each observed signal maps linearly from 0 to 100 and saturates outside these bounds.

| Factor | Signal | At 0 | At 100 | Weight |
| --- | --- | ---: | ---: | ---: |
| Adoption | feature_adoption_pct | 0 | 100 | 20% |
| Engagement | days_since_last_login | 30 | 0 | 15% |
| Support | open_ticket_count | 10 | 0 | 15% |
| Sentiment | latest_csat | 1 | 5 | 15% |
| Renewal | renewal_days | 0 | 90 | 10% |
| Billing | overdue_days | 60 | 0 | 10% |
| Relationship | champion_change | 1 | 0 | 15% |

Use each signal's latest observation at or before the cutoff, up to 90 days old. Ties use ingestion time and ID. Missing, stale or nonfinite values contribute no weight. Coverage sums the included weights. Divide the weighted sum by coverage and round once. Zero coverage gives an unmeasured score. For example, a CSAT of 5 alone produces health 100 with 15% coverage. The sample lacks billing observations. A missing billing signal says nothing about payment status.

The five weekly points cover the last 28 days using the current weights at each cutoff. An admin can change integer weights in **Settings → Health weights**. They must sum to 100. Saving creates a new version and audit entry atomically. Concurrent edits must refresh and reapply after a conflict. This recalculates displayed health and historical comparisons on the next read. Existing risk scores remain unchanged.

## API and access

All routes below use the `/api/v1/intelligence` prefix. See `apps/api/src/http/routes/intelligence.ts`.

| Route | Minimum access | Purpose |
| --- | --- | --- |
| GET /overview | Signed in | Model version, portfolio scores, owner names, coverage and activity |
| GET /accounts/:accountId | Signed in | Health drivers, history, revenue, recovery, stakeholders, eligible owners and timeline |
| PUT /model | Admin | Current version and all seven weights |
| PUT /accounts/:accountId/owner | CS manager | Set ownerId to an enabled non-viewer or null |
| POST /accounts/:accountId/stakeholders | CS manager | Upsert name, email, role and suppression by account and lowercase email |

Leadership, RevOps and admins also have manager access. Roles are `contact`, `champion` and `decision_maker`. Suppressing an address persists across later edits. Owner and stakeholder writes record the actor and identifiers without copying names or addresses into audit payloads. Readers can inspect the last 40 events, with action, time and state only.

## Segments and checks

Saved definitions are user-scoped at `/api/v1/verakion/segments`. Membership is computed on load from current accounts and the newest two sessions_30d observations. Healthy begins at 75. Risk begins at 40 and critical risk at 71. Upcoming renewals span today through 90 days. High MRR begins at $10,000. Accounts with unknown health stay outside numeric health filters.

Run `pnpm.cmd --filter @verakis/api exec vitest run src/services/intelligence.test.ts` with DATABASE_URL pointing to a local PostgreSQL test database. Without it only three unit tests run. The fourth uses connection-local temporary tables and exercises 201 accounts, stale signals, model conflicts, viewer denial, assignment, suppression and recovery. All four passed in the local database. Earlier Electron verification covered saving, reloading and drilling into segments. Replay the new controls with both an admin and viewer after migration.
