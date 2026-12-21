# Operational reporting

**Objective** Leads need to measure retention and coordinate work.

**Requirements and journey** Review executive dashboard, drill into renewals, health, exposure, ranked risks, agent and workflow activity, assign tasks and compare measured outcomes.

**Architecture, data and APIs** Use dashboard, reports, agents, tasks, inbox and audit routes. Extend action_outcomes, report snapshots and timeline joins.

**Security and permissions** Only authorized managers decide proposals. Respect account visibility and hide sensitive tool payloads.

**Acceptance and tests** Reconcile totals with accounts, verify empty cohorts, stale reports, changed task states, approved and rejected outcomes and viewer denial.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.



## Phase 2 operations

Reports filters use renewal dates for account cohorts and start dates for agent and workflow runs. Recovery compares a baseline with the latest subsequent score for completed runs. It does not infer causation. The sample has no completed, measured recovery. The crew directory separates proposed roles from registered agents and limits tool traces to the signed-in user. See QA_REPORT.md for replay evidence.
