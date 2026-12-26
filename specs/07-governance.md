# Settings and audit

In 1.1, Settings → Desktop displays deployment and publisher status. Local export and replacement require a current administrator session checked by the desktop host. First-run recovery requires an empty workspace. Shared mode leaves backup access with the database operator. Revoking a member blocks their next authenticated request. See [shared host boundaries](../docs/SHARED_WORKSPACE.md).

Settings groups organization access, health weights, risk and churn, and connections. Administrators can adjust risk thresholds from 0 to 100. Critical must be at least the outreach threshold. Saved values override deployment defaults at startup and update built-in agents in the running API process. Other replicas need a restart to pick up this change. Check `settings.thresholds_changed` in audit.

## Provision and verify

Use a separate database and restricted runtime role per organization. Run the migration CLI with a provisioning role first. Read SELECT id FROM workspace_identity, set WORKSPACE_ID on the API, and use separate JWT_SECRET and ENCRYPTION_KEY values. The API checks identity before automatic migration and again when building its container. Mismatched deployments refuse startup. Production mode refuses demo seeding. Rotation of JWT_SECRET invalidates sign-in sessions. Back up the token-encryption key securely before any change. Changing it without migrating encrypted tokens requires reconnecting integrations.

Use the one-time [initial administrator command](08-release.md#first-administrator) after migrating a new database. Grant the bootstrap process only the intended provisioning credentials and remove them before runtime.

Migration 017 adds an audit TRUNCATE guard alongside UPDATE and DELETE guards. Administrators with schema privileges can change triggers. Keep schema ownership separate and retain independent backups.

apps/api/release-check.cjs runs inside the disposable journey. It checked a mismatched workspace, read-only MCP catalogue, denied writes, member suspension, secret rotation, log exposure and immutable audit rows with the built API in production mode.

**Objective** Admins need enforceable controls and traceability.

**Requirements and journey** Configure organization, membership, roles, permissions, provider, autonomy and connectors. Review approvals, security, workflow and integration events.

**Architecture, data and APIs** Extend auth hook, settings, audit_logs and policy repositories. Scope every table and job to membership. Validate all tool inputs and secure secrets server-side.

**Security and permissions** Deny by default. Protect logs from tampering, rate-limit, rotate credentials and fail closed on invalid settings.

**Acceptance and tests** Run role matrix, expired token, cross-organization request, replay, log redaction, job failure and secret rotation tests.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.

### Workspace access

One organization per PostgreSQL database and API deployment. A workspace-bound token, current membership and session version govern access. Role, password and enablement changes invalidate prior sessions. Admins can rename the workspace and manage members. Specialist calls are scoped to their registered tools.
