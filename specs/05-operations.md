# Operational reporting

Health bands display labeled counts. Select a band to inspect its accounts. Workflow reports display completed and total task counts. Dashboard and Reports share the same workspace palette.

## Phase 5 implementation

Use **Dashboard → Portfolio health** for the distribution and current annual exposure. Expand Strong (75–100), Watch (50–74), Low (0–49) or Unmeasured to open account records. Refresh after data or model changes. Account and dashboard write controls are role-gated. See [Account intelligence](04-intelligence.md) for setup, data coverage and model governance.

**Reports** supports executive summary, health, churn risk, revenue exposure, renewals, engagement, agent performance, workflow performance and recovery effectiveness. Date filters apply to account renewals or run start dates as labeled. Account rows open the corresponding record. Empty cohorts and missing measurements are shown explicitly. Current reports recalculate on load and refresh. They do not persist historical price snapshots.

## Agent contracts

`apps/api/src/services/intelligence.ts` exports two read-only operations. The goal engine supplies the workspace container, acting user ID and account ID. A disabled identity or missing account stops the operation. Neither analysis asks for an approval or makes an external change.

- **Revenue Analyst** calls `analyzeRevenue(c, userId, accountId)`. It returns current MRR, annualized ARR, exposed MRR and ARR, the latest risk and score timestamp, renewal date, days remaining and an inclusive 90-day indicator using UTC calendar dates. Missing risk gives null exposure. A score of 39 gives zero and 40 through 100 count the full account MRR. ARR is 12 times MRR. Exposure is gross revenue subject to risk and does not estimate expected losses.
- **Outcome Measurement** calls `measureOutcome(c, userId, accountId)`. The baseline is the last risk score at or before workflow launch. The comparison is the latest score after launch. Only completed recovery workflows with both observations count. An improvement is a negative change. Counts cover all qualifying runs and detail is capped at the 20 most recent workflows. This observational comparison can include activity before completion and overlapping interventions. It cannot establish causal impact.

## Operations and handoff

`GET /api/v1/intelligence/overview` counts overdue open and in-progress tasks using the database calendar date, active workflows, completed recoveries and agent runs or failures in the past 24 hours. The dashboard links to tasks, workflows, reports and agents. Completed recoveries can outnumber measured recoveries when scores are missing. Agent performance in Reports uses the most recent 50 runs. Workflow and recovery reports use `GET /api/v1/verakion/outcomes`.

The timeline in account detail joins risk observations, tasks, outreach, scheduled calls and audit actions. Calendar links and provider bookings are labeled separately. The timeline omits tool arguments and audit payloads. Role enforcement for edits remains on the server.

## Verification

The intelligence suite passed with database tests enabled. It checks exposure boundaries at 39, 40, 70 and 71, missing scores, disabled actors, viewer denial, version conflicts and a completed recovery with a change from 80 to 30. Both API and web TypeScript checks passed. Earlier exposure checks reconciled gross MRR against SQL across three UTC dates using a 201-account fixture. See [the scoring spec](04-intelligence.md) for the test command.

For a desktop replay, compare the total exposed MRR in Reports with the annualized dashboard amount before display rounding. Open a measured recovery and confirm the paired scores. Finish or cancel a pending task, refresh and check the corresponding workflow state. Verify viewer access cannot change contacts, weights or account ownership.

### Desktop goals and account operations

Verakion has eight views. Goals displays progress, per-agent evidence and cancellation. Agents reads registered crews and active handoffs. Save Playbook accepts an explicit account and checks its actual risk. Tools lists the role-filtered MCP catalogue. Versioned health, stakeholder suppression, ARR exposure, communication, meeting controls and timeline are available in the desktop. Default health weights are heuristic. Outcome comparisons describe observed changes without assigning cause.
