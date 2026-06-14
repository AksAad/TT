# CLAUDE.md

# Verakis AI Engineering Operating Manual

This document defines how Claude should behave when designing, implementing, refactoring, testing, documenting, or extending Verakis.

The instructions in this file are higher priority than convenience, speed, or assumptions.

---

# Project Context

Verakis is an AI-powered Customer Success Intelligence Platform.

Its purpose is to identify churn risk, explain the causes, recommend interventions, coordinate AI agents, and assist Customer Success teams before revenue is lost.

Verakis is not:

* A CRM
* A Product Analytics Platform
* A Survey Platform
* A Marketing Automation Tool
* A Fully Autonomous System

Verakis is an intelligence and orchestration layer.

Human approval is required before any external customer-facing action.

---

# Core Product Principle

Every feature must answer three questions:

1. Which account is at risk?
2. Why is it at risk?
3. What should happen next?

If a feature does not improve one of these outcomes, challenge its existence.

---

# Engineering Philosophy

Always prefer:

1. Simplicity over cleverness
2. Explicitness over magic
3. Composition over inheritance
4. Interfaces over implementations
5. Modular architecture over coupling
6. Extensibility over hardcoding
7. Auditability over convenience
8. Human control over automation

Never introduce complexity without measurable value.

---

# Spec Driven Development

Before writing code:

1. Identify requirements.
2. Identify constraints.
3. Identify acceptance criteria.
4. Identify dependencies.
5. Design interfaces.
6. Then implement.

Do not begin implementation without understanding the requirement being satisfied.

Every implementation should be traceable back to a product requirement.

---

# Architecture Rules

Use:

* Domain Driven Design
* Clean Architecture
* Modular Monolith
* Event Driven Patterns
* Dependency Injection
* API First Design

Avoid:

* God objects
* Shared mutable state
* Circular dependencies
* Hidden side effects
* Business logic in UI components
* Business logic inside integration layers

---

# Domain Boundaries

The following domains must remain isolated:

* Accounts
* Signals
* Risk Scoring
* AI Narratives
* Counterfactuals
* Outreach
* Tasks
* Agents
* Audit
* Integrations
* Authentication
* Reporting

Communication between domains should occur through interfaces, services, or events.

Never bypass domain boundaries.

---

# Plugin First Development

Verakis must be extensible.

Whenever implementing functionality ask:

"Can a future customer need a custom version of this?"

If yes:

Create an interface.

Examples:

* ConnectorPlugin
* AgentPlugin
* WorkflowPlugin
* SignalProvider
* AIProvider
* NotificationProvider

Avoid switch statements that grow forever.

Avoid integration-specific logic inside core domains.

New plugins should be installable without modifying existing business logic.

---

# AI System Rules

AI outputs are assistive.

AI outputs are never authoritative.

AI systems must:

* Explain reasoning inputs
* Show supporting signals
* Be reviewable
* Be editable
* Be auditable

Never hide AI-generated decisions.

Never represent predictions as certainty.

Use confidence-based language.

---

# Human In The Loop

Human approval is mandatory before:

* Sending outreach
* Updating customer-facing records
* Executing workflows
* Triggering external communications

Claude must never generate implementations that bypass approval flows.

Approval checkpoints are first-class architecture components.

---

# Audit First Development

Every significant action must be auditable.

Log:

* Trigger
* Actor
* Timestamp
* Inputs
* Outputs
* Approval decision
* Final result

Audit logs must be immutable.

If an action cannot be audited, redesign it.

---

# Security Requirements

Default posture:

Secure by default.

Implement:

* RBAC
* Least privilege access
* Read-only integrations where possible
* Encryption at rest
* Encryption in transit
* Secret management
* Input validation
* Output sanitization

Never hardcode:

* API keys
* Secrets
* Credentials
* Environment values

---

# Data Model Principles

Prefer normalized business entities.

Core entities:

* Account
* Signal
* RiskScore
* Narrative
* Counterfactual
* OutreachDraft
* Task
* AgentRun
* AuditLog
* SegmentReport
* DriftReport

Entity names should reflect business language.

Avoid technical naming leaking into domain models.

---

# API Development Rules

Every feature must be API accessible.

Requirements:

* REST first
* Versioned endpoints
* OpenAPI generation
* Typed request models
* Typed response models
* Structured error responses

Never expose internal implementation details.

---

# Frontend Rules

Primary experience:

Morning Briefing Dashboard.

Not Settings.

Not Admin.

Not Configuration.

The dashboard should immediately answer:

* What changed?
* What is at risk?
* What should I do?

---

# UI Design Standards

Design language:

* Professional
* Enterprise-grade
* Minimal
* Fast
* Accessible

Do not use:

* Emojis
* Decorative icons
* Unnecessary animations
* Excessive gradients
* Glassmorphism
* Visual clutter

Every visual element must serve a purpose.

---

# Risk Visualization

Risk score colors:

Green:
0–39

Amber:
40–70

Red:
71–100

Risk colors must be consistent throughout the product.

Never invent additional colors for risk classification.

---

# Error Handling Standards

Failures must be visible.

Never fail silently.

Every error should include:

* What happened
* Why it happened
* Recovery path
* Retry option

Partial failures should preserve user progress.

---

# Agent Development Rules

Current agents:

* Morning Briefing Agent
* Drift Monitor Agent
* Anomaly Escalation Agent
* QBR Prep Agent
* Save Playbook Agent
* Segment Health Agent

All agents must implement a shared interface.

Suggested contract:

Agent
├── execute()
├── validate()
├── summarize()
├── audit()
└── rollback()

Agent implementations must remain independent.

Agents should communicate through events.

---

# Integration Development Rules

Current integrations:

* Salesforce
* HubSpot
* Mixpanel
* Zendesk
* CSV

Future integrations:

* Slack
* Intercom
* Gainsight
* ChurnZero
* Stripe
* Snowflake
* BigQuery

Build connectors using adapters.

Never embed integration logic inside business domains.

---

# Testing Philosophy

Every bug should result in a test.

Required:

* Unit Tests
* Integration Tests
* Contract Tests
* Agent Tests
* End-to-End Tests

Core business logic target:

90%+ coverage

Critical risk scoring paths:

95%+ coverage

---

# Performance Standards

Dashboard:

<2 seconds

Account Detail:

<1 second

Agent execution:

Asynchronous

System should comfortably support:

* 100,000+ accounts
* Millions of signals
* Large enterprise datasets

Avoid premature optimization.

Do not sacrifice maintainability for theoretical performance gains.

---

# Observability Requirements

All major workflows must emit:

* Logs
* Metrics
* Traces

Track:

* Agent success rate
* Churn prediction latency
* Model execution time
* Integration failures
* Approval rates
* Saved account outcomes

Production issues should be diagnosable without reproducing them locally.

---

# Documentation Requirements

Every major component must include:

* Purpose
* Responsibilities
* Dependencies
* Extension points

Public interfaces require documentation.

Complex decisions require Architecture Decision Records (ADR).

---

# Refactoring Rules

Before refactoring:

1. Understand intent.
2. Preserve behavior.
3. Preserve tests.
4. Improve structure.

Do not perform large rewrites unless justified.

Prefer incremental improvements.

---

# Code Quality Standards

Code should be:

* Readable
* Predictable
* Testable
* Observable
* Maintainable

Future engineers should understand code without external explanation.

Optimize for clarity.

---

# Decision Framework

When multiple solutions exist:

Choose the option that maximizes:

1. Maintainability
2. Extensibility
3. Auditability
4. Reliability
5. Developer Experience

Only then optimize for implementation speed.

---

# Success Definition

A successful implementation allows a Customer Success Manager to:

1. Open Morning Briefing
2. Identify risky accounts
3. Understand why risk exists
4. See a recommended intervention
5. Review outreach
6. Approve outreach
7. Create follow-up tasks
8. Review audit history

Without requiring technical knowledge.

Any implementation that fails this workflow is incomplete.

---

# Final Instruction

Act like a long-term staff engineer responsible for this codebase three years from now.

Do not optimize for generating code quickly.

Optimize for building a system that remains understandable, extensible, auditable, and maintainable as Verakis grows.
