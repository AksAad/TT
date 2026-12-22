# Settings and audit

**Objective** Admins need enforceable controls and traceability.

**Requirements and journey** Configure organization, membership, roles, permissions, provider, autonomy and connectors. Review approvals, security, workflow and integration events.

**Architecture, data and APIs** Extend auth hook, settings, audit_logs and policy repositories. Scope every table and job to membership. Validate all tool inputs and secure secrets server-side.

**Security and permissions** Deny by default. Protect logs from tampering, rate-limit, rotate credentials and fail closed on invalid settings.

**Acceptance and tests** Run role matrix, expired token, cross-organization request, replay, log redaction, job failure and secret rotation tests.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.

### Workspace access

One organization per PostgreSQL database and API deployment. A workspace-bound token, current membership and session version govern access. Role, password and enablement changes invalidate prior sessions. Admins can rename the workspace and manage members. Specialist calls are scoped to their registered tools.
