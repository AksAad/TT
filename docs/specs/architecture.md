# architecture.md

# Verakis Architecture Specification

Version: 1.0

---

# Purpose

This document defines the architectural constraints, system boundaries, module responsibilities, and scalability requirements for Verakis.

The architecture must optimize for:

* Maintainability
* Extensibility
* Auditability
* Reliability
* Developer Experience

---

# Architectural Principles

## Modular Monolith First

The MVP shall be implemented as a modular monolith.

Benefits:

* Faster development
* Simpler deployment
* Reduced operational complexity

Future migration to microservices must be possible without major refactoring.

---

## Domain Driven Design

Business domains must remain isolated.

Core domains:

* Accounts
* Signals
* Risk Scoring
* Narratives
* Counterfactuals
* Outreach
* Tasks
* Agents
* Audit
* Reporting
* Authentication
* Integrations

---

## Clean Architecture

Dependency direction:

UI
→ Application Layer
→ Domain Layer
→ Infrastructure Layer

Domain logic must never depend on infrastructure.

---

## Event Driven Architecture

Modules communicate through domain events.

Examples:

SignalReceived
RiskScoreCalculated
NarrativeGenerated
OutreachApproved
AgentCompleted

Avoid direct coupling whenever possible.

---

# System Structure

/apps

web/
api/

/packages

core/
accounts/
signals/
scoring/
narratives/
counterfactuals/
outreach/
tasks/
agents/
audit/
reporting/
auth/
integrations/
plugins/
ai/
shared/

---

# Layer Definitions

## Presentation Layer

Responsibilities:

* User interface
* API endpoints
* Request validation

Must not contain business logic.

---

## Application Layer

Responsibilities:

* Use cases
* Orchestration
* Workflow coordination

---

## Domain Layer

Responsibilities:

* Business rules
* Entities
* Aggregates
* Domain services

No external dependencies allowed.

---

## Infrastructure Layer

Responsibilities:

* Database
* Queues
* Integrations
* AI providers
* Logging

---

# Data Flow

External Systems
→ Connectors
→ Signal Normalization
→ Signal Store
→ Risk Engine
→ AI Layer
→ Agent Layer
→ Dashboard

---

# Scalability Requirements

Support:

* 100k+ accounts
* Millions of signals
* Thousands of agent executions

Agent execution must be asynchronous.

---

# Security Architecture

Required:

* RBAC
* Encryption at rest
* Encryption in transit
* Secret management
* Immutable audit logs

---

# Non-Negotiable Constraints

Never:

* Put business logic in UI
* Put business logic in connectors
* Couple domains directly
* Bypass audit logging
* Bypass approval workflows

All changes must preserve these constraints.
