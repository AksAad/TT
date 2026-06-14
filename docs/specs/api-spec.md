# api-spec.md

# Verakis API Specification

Version: 1.0

---

# Purpose

This document defines the public API contracts exposed by Verakis.

APIs are the primary integration surface.

All functionality must be API accessible.

---

# Standards

Protocol:

REST

Format:

JSON

Versioning:

/api/v1

Future versions:

/api/v2

---

# Authentication

Supported:

JWT

OAuth

API Keys

All requests require authentication.

---

# Accounts

GET

/api/v1/accounts

Purpose:

List accounts

---

GET

/api/v1/accounts/{id}

Purpose:

Account details

Returns:

Account

Risk Score

Signals

Narrative

Counterfactual

Tasks

---

# Risk Scores

GET

/api/v1/accounts/{id}/risk

Returns:

Current score

Risk history

Risk category

Primary risk factor

---

# Narratives

GET

/api/v1/accounts/{id}/narrative

Returns:

Latest explanation

Narrative history

---

# Counterfactuals

GET

/api/v1/accounts/{id}/counterfactual

Returns:

Recommended intervention

Expected impact

Supporting signals

---

# Outreach

GET

/api/v1/accounts/{id}/outreach

Returns:

Generated draft

Approval status

---

POST

/api/v1/accounts/{id}/outreach/approve

Purpose:

Approve outreach

---

# Tasks

GET

/api/v1/tasks

POST

/api/v1/tasks

PATCH

/api/v1/tasks/{id}

DELETE

/api/v1/tasks/{id}

---

# Agents

GET

/api/v1/agents

Returns:

Registered agents

---

POST

/api/v1/agents/{id}/run

Purpose:

Manual execution

---

GET

/api/v1/agents/runs

Returns:

Execution history

---

# Reports

GET

/api/v1/reports/drift

GET

/api/v1/reports/segments

GET

/api/v1/reports/mrr-at-risk

---

# Integrations

GET

/api/v1/integrations

POST

/api/v1/integrations

PATCH

/api/v1/integrations/{id}

---

# Audit

GET

/api/v1/audit

Purpose:

Retrieve audit records

Filters:

Date

Agent

User

Account

Action

---

# Health

GET

/api/v1/health

Purpose:

System health

---

# Error Standard

All errors return:

{
"code": "RESOURCE_NOT_FOUND",
"message": "Account does not exist",
"details": {},
"requestId": "..."
}

---

# OpenAPI

The API must generate and maintain an OpenAPI specification automatically.

OpenAPI documentation is considered part of the product.

---

# Backward Compatibility

Breaking changes require:

* New API version
* Migration documentation
* Deprecation notice

Existing API contracts must remain stable.
