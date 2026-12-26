# Backup and recovery · 1.1

## Local Windows workspace

On a clean exit Verakis stops the services and takes a cold snapshot if the latest is at least 24 hours old. The user data backups folder retains seven snapshots per workspace, including safety copies before replacement. They depend on the original Windows account and device. A crash, leaving the app open continuously or disk failure can prevent protection. Check **Settings → Desktop** for backup status and errors.

An active local administrator can export a portable **.vkb** file there. Save outside the application profile with a unique passphrase of at least 16 characters. Escrow the phrase separately and store a copy off-device. Keep the matching Windows version and PostgreSQL major release for recovery. Export briefly interrupts local services. Protect all archives as sensitive data.

To roll back, select the snapshot or choose a portable file and confirm. An initialized workspace accepts its own ID only. For replacement hardware install the matching version and select **Restore a backup** on first run before creating any organization. Use a trusted portable file. Keep enough space for both databases and a safety copy. Sign in again with credentials valid at snapshot time. Review members, connector authorizations and outstanding automations before resuming operations. Revoke obsolete credentials. Recovery cannot recall external emails or meetings.

## Shared server

Shared workstations never copy the organization database. On a protected host use the built API tree, a dedicated authorized database owner connection in DATABASE_URL, expected WORKSPACE_ID, an independent VERAKIS_BACKUP_PASSWORD (20+ characters) from a vault, and PG_BIN set to the absolute PostgreSQL tools directory matching the server major version. Keep required libraries beside the tools or set PG_LIBRARY_DIR. Back up ENCRYPTION_KEY, service configuration and the release separately. Database roles, certificates and service secrets are outside the logical dump.

Run the following as a scheduled daily job from the repository root with the protected environment injected. Pre-create the restricted destination and adapt its path. Alert on job failure or stale backups, replicate to immutable storage and test restore regularly.

```powershell
$archive = Join-Path 'D:\VerakisBackups' ("workspace-" + [DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss") + ".vks")
node apps/api/shared-backup.cjs backup $archive
if ($LASTEXITCODE) { throw "Verakis backup failed" }
```

For recovery stop writes and automation. Keep the source intact. Create a **new empty dedicated database**, set owner DATABASE_URL to that target and VERAKIS_RESTORE_DATABASE to its exact database name. Use the original workspace ID, archive password and compatible PostgreSQL tools.

```powershell
node apps/api/shared-backup.cjs restore $archive
if ($LASTEXITCODE) { throw "Restore failed. Keep the original deployment." }
node apps/api/shared-host.cjs migrate
if ($LASTEXITCODE) { throw "Migration or permissions failed" }
```

Supply VERAKIS_RUNTIME_ROLE for migration. Reuse the original ENCRYPTION_KEY and generate a fresh JWT_SECRET. Validate identity, accounts, roles, connector access and workflow state on the recovered host before switching clients. Keep the old host stopped for rollback. Only one scheduler may run. A logical snapshot cannot replay changes since capture. For lower data loss targets supplement it with managed PostgreSQL recovery and test the procedure.
