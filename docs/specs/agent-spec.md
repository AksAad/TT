# agent-spec.md

# Verakis Agent System Specification

Version: 1.0

---

# Purpose

Agents automate analysis and workflow preparation while preserving human approval requirements.

Agents never communicate with customers directly.

Agents never make irreversible decisions.

---

# Shared Agent Contract

Every agent must implement:

validate()
execute()
summarize()
audit()
rollback()

---

# Agent Lifecycle

Trigger
→ Validation
→ Execution
→ Output Generation
→ Audit Event
→ Completion

---

# Agent 1

Morning Briefing Agent

Purpose:

Generate daily priorities.

Inputs:

* Risk Scores
* Signals
* Narratives
* Counterfactuals

Outputs:

* Ranked accounts
* Outreach drafts
* Recommended actions

Schedule:

Daily

---

# Agent 2

Drift Monitor Agent

Purpose:

Monitor prediction quality.

Checks:

* Feature drift
* Distribution drift
* Cohort drift
* Scoring instability

Output:

Weekly Drift Report

Schedule:

Weekly

---

# Agent 3

Anomaly Escalation Agent

Purpose:

Detect sudden deterioration.

Triggers:

Champion departure

P1 support issue

Usage collapse

NPS decline

Output:

Escalation event

Schedule:

Continuous

---

# Agent 4

QBR Prep Agent

Purpose:

Prepare review packages.

Trigger:

QBR within 48 hours

Output:

QBR package

Contents:

Usage trends

Support history

Risk trajectory

Talking points

---

# Agent 5

Save Playbook Agent

Purpose:

Coordinate churn recovery workflows.

Trigger:

Critical risk threshold

Output:

Outreach draft

Task suggestions

Recommended interventions

---

# Agent 6

Segment Health Agent

Purpose:

Portfolio intelligence.

Dimensions:

Industry

Plan

Region

Contract Size

Output:

Segment Health Report

---

# Agent Rules

Agents may:

Analyze

Recommend

Draft

Schedule

Prepare

Agents may not:

Send emails

Modify customer records

Execute customer-facing actions

Bypass approvals

---

# Audit Requirements

Every run must record:

Agent ID

Timestamp

Inputs

Outputs

Duration

Result

Approval State

---

# Failure Handling

Agent failures must:

Surface visibly

Preserve context

Provide retry path

Create audit records

No silent failures allowed.
