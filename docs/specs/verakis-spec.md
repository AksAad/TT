# Verakis Product Specification

Version: 1.0
Status: MVP
Owner: Product & Engineering

---

# 1. Executive Summary

## Product Name

Verakis

## One-Line Description

Verakis tells Customer Success teams exactly which accounts are likely to churn, why they are at risk, and what action should be taken before revenue is lost.

## Mission

Reduce preventable SaaS churn through predictive intelligence, explainable AI, and human-approved agentic workflows.

## Product Category

AI-Powered Customer Success Intelligence Platform

---

# 2. Problem Statement

Customer Success teams currently operate reactively.

Most teams:

* Discover risk too late.
* Depend on opaque health scores.
* Lack clear explanations.
* Have no automated intervention workflow.
* Spend time gathering information instead of acting.

As a result, preventable churn occurs despite warning signals already existing across customer systems.

Verakis solves this problem by transforming customer signals into actionable recommendations and guided intervention workflows.

---

# 3. Product Vision

Verakis acts as an intelligence layer above existing customer systems.

The platform continuously:

1. Collects customer signals.
2. Calculates churn risk.
3. Explains the causes.
4. Recommends interventions.
5. Drafts outreach.
6. Creates follow-up actions.
7. Assists Customer Success teams through autonomous agents.

Every external action remains human approved.

---

# 4. Product Principles

## Explainability First

Every risk score must be explainable.

## Human In The Loop

No customer-facing action is executed automatically.

## Action Over Analytics

Insights must lead directly to action.

## Auditability

Every AI output and agent action must be traceable.

## Extensibility

New signals, integrations, agents, and models must be added without modifying core business logic.

---

# 5. Target Users

## Primary Users

Customer Success Managers

Responsibilities:

* Manage customer relationships.
* Prevent churn.
* Drive renewals.
* Conduct QBRs.

## Secondary Users

Customer Success Leadership

Responsibilities:

* Portfolio monitoring.
* Revenue forecasting.
* Team performance oversight.

## Tertiary Users

Revenue Operations

Responsibilities:

* System administration.
* Integration management.
* Reporting.

---

# 6. Core MVP Capabilities

The MVP is considered incomplete unless all capabilities below are functional.

---

## Capability 1: Churn Risk Scoring

### Description

Generate a churn risk score between 0 and 100 for every account.

### Requirements

* Scores must update whenever new signals arrive.
* Historical scores must be stored.
* Score changes must be visible over time.

### Risk Categories

Green:
0–39

Amber:
40–70

Red:
71–100

---

## Capability 2: Risk Narrative

### Description

Generate a plain-English explanation describing why risk exists.

### Requirements

Narratives must:

* Reference real account metrics.
* Reference contributing factors.
* Avoid generic wording.
* Be understandable by non-technical users.

### Example

Feature adoption declined from 72% to 41% during the previous 30 days while average support resolution time increased from 9 hours to 31 hours.

---

## Capability 3: Counterfactual Recommendation

### Description

Identify the single intervention most likely to reduce churn risk.

### Requirements

Output must include:

* Current state
* Desired state
* Estimated impact

### Example

If feature adoption increases from 41% to 65%, projected risk decreases from 81 to 54.

---

## Capability 4: Outreach Generation

### Description

Generate customer outreach drafts.

### Requirements

Drafts must:

* Use account context.
* Reference customer-specific information.
* Be editable.
* Require approval before sending.

---

## Capability 5: Follow-Up Tasks

### Description

Create follow-up actions after outreach approval.

### Requirements

Tasks include:

* Priority
* Due date
* Suggested owner
* Account reference

Tasks synchronize with CRM systems.

---

## Capability 6: Multi-Source Data Ingestion

### Description

Aggregate customer signals from multiple platforms.

### MVP Integrations

* Salesforce
* HubSpot
* Mixpanel
* Zendesk
* CSV Upload

---

# 7. Customer Signal Model

---

## Product Signals

### DAU/WAU Ratio

Measures engagement consistency.

### Feature Adoption Percentage

Measures platform adoption depth.

### Sessions Last 30 Days

Measures activity volume.

### Last Login Date

Measures recency of engagement.

---

## Support Signals

### Open Ticket Count

Measures unresolved support burden.

### Average Resolution Time

Measures support effectiveness.

### Latest CSAT

Measures support satisfaction.

---

## Relationship Signals

### Champion Contact Change

Detects relationship disruption.

### Last QBR Date

Measures strategic engagement.

### NPS

Measures advocacy and satisfaction.

### Renewal Proximity

Measures commercial risk timing.

---

# 8. Agent System

Verakis includes six autonomous agents.

Agents operate continuously but never execute external customer actions without approval.

---

## Agent 1: Morning Briefing Agent

### Purpose

Generate daily risk priorities.

### Responsibilities

* Rank risky accounts.
* Generate narratives.
* Generate counterfactuals.
* Generate outreach drafts.

### Output

Morning Briefing Dashboard

---

## Agent 2: Drift Monitor Agent

### Purpose

Monitor prediction quality.

### Responsibilities

* Detect feature drift.
* Detect distribution shifts.
* Detect model instability.

### Output

Weekly Drift Report

---

## Agent 3: Anomaly Escalation Agent

### Purpose

Detect sudden account deterioration.

### Triggers

* Champion departure.
* P1 ticket backlog.
* Severe usage decline.
* Significant NPS deterioration.

### Output

Immediate escalation event.

---

## Agent 4: QBR Prep Agent

### Purpose

Prepare Customer Success Managers for upcoming reviews.

### Trigger

48 hours before QBR.

### Output

QBR Preparation Package

Contains:

* Usage trends
* Support history
* Risk trajectory
* Suggested discussion points

---

## Agent 5: Save Playbook Agent

### Purpose

Coordinate churn prevention workflows.

### Trigger

Critical risk threshold exceeded.

### Output

* Outreach draft
* Intervention recommendation
* CRM task creation
* Follow-up tracking

---

## Agent 6: Segment Health Agent

### Purpose

Detect portfolio-level deterioration.

### Segment Dimensions

* Industry
* Geography
* Plan Tier
* Contract Size

### Output

Segment Health Report

---

# 9. Outputs

---

## Account-Level Outputs

Every account must expose:

* Risk Score
* Risk Category
* Primary Risk Factor
* Signal Breakdown
* Narrative
* Counterfactual
* Outreach Draft
* Follow-Up Task

---

## Portfolio Outputs

Every workspace must expose:

* MRR At Risk
* Risk Distribution
* Segment Health
* Drift Reports
* Agent Activity Logs

---

# 10. Human Approval Framework

External actions require explicit approval.

Examples:

* Email sending
* CRM updates
* Workflow execution
* Escalation dispatch

The system must never bypass approval requirements.

---

# 11. AI Requirements

Narrative model:

claude-sonnet-4-20250514

Future models must be replaceable through configuration.

AI capabilities:

* Narrative generation
* Counterfactual generation
* Outreach generation

AI systems must expose reasoning inputs.

AI systems must remain reviewable.

---

# 12. Audit Requirements

Every action must generate an audit record.

Required fields:

* Timestamp
* Actor
* Trigger
* Inputs
* Outputs
* Approval Decision
* Final Outcome

Audit records must be immutable.

---

# 13. Security Requirements

Requirements:

* RBAC
* Encryption At Rest
* Encryption In Transit
* Secret Management
* Least Privilege Access

All integrations operate in read-only mode whenever possible.

---

# 14. Performance Requirements

Dashboard Load:
< 2 seconds

Account Detail Load:
< 1 second

Agent Execution:
Asynchronous

Supported Scale:

* 100,000+ accounts
* Millions of signal events

---

# 15. Design Requirements

Primary View:

Morning Briefing Dashboard

Design Principles:

* Professional
* Enterprise-grade
* Fast
* Accessible
* Mobile responsive

Prohibited:

* Emojis
* Decorative icons
* Excessive animations
* Glassmorphism
* Visual clutter

---

# 16. Extensibility Requirements

The platform must support plugin-based expansion.

Supported plugin categories:

* Connector Plugins
* Agent Plugins
* Signal Plugins
* Workflow Plugins
* AI Provider Plugins

Future additions must not require modification of core business domains.

---

# 17. Success Criteria

A Customer Success Manager can:

1. Open Morning Briefing.
2. View prioritized churn risks.
3. Understand why risk exists.
4. Review intervention recommendations.
5. Review outreach drafts.
6. Approve outreach.
7. Create follow-up tasks.
8. Review audit history.

Without requiring technical knowledge.

If any step above is unavailable, the MVP is incomplete.

---

# 18. Non-Goals

Verakis is not responsible for:

* Replacing CRM systems
* Product analytics reporting
* Survey collection
* Autonomous customer communication
* Autonomous business decisions

Verakis provides intelligence and recommendations, not authority.

---

# 19. Competitive Differentiators

## Explainable Risk Intelligence

Every risk score includes a human-readable explanation.

## Counterfactual Recommendations

Every risk score includes the single highest-impact intervention.

## Agentic Customer Success Workflows

Insights automatically become actionable workflows.

## Learning Data Flywheel

Every intervention outcome continuously improves future recommendations.

This accumulated intervention dataset becomes the long-term competitive moat.
