# Shared organization deployment · 1.1

The default Windows installation runs independently. To share data, run one always-on API and a dedicated PostgreSQL database per organization. Every member signs in with an individual account. Switching between modes leaves the local database on that computer. There is no implicit upload, merge or offline replica.

## Host preparation

1. Use a private network or VPN, an internal DNS name and a certificate trusted by each workstation. Allow the HTTPS port only from managed networks. Keep PostgreSQL private. Give each organization separate database credentials, signing and encryption keys, TLS endpoint, integration credentials and backup storage.
2. On the host use Node 22+, pnpm 11.5.3 and a checked-out release. Run `pnpm.cmd install --frozen-lockfile` then `pnpm.cmd run build` on Windows. Use a dedicated service account. Keep the compiled packages, dependencies and migration SQL together.
3. Create an empty database owned by a dedicated migration login and a separate runtime LOGIN with no memberships, ownership, creation privileges, replication or RLS bypass. Use a unique login per organization. Restrict database access in pg_hba.conf. Use a PostgreSQL URL with explicit user, URL-encoded password, host and database. Remote connections require `?sslmode=verify-full` and optionally a URL-encoded `sslrootcert` path.
4. In a protected provisioning job inject owner DATABASE_URL, VERAKIS_RUNTIME_ROLE, VERAKIS_ORG_NAME, VERAKIS_ADMIN_NAME, VERAKIS_ADMIN_EMAIL and VERAKIS_ADMIN_PASSWORD (14+ characters, at most 72 UTF-8 bytes). Run `node apps/api/shared-host.cjs provision` once. Record the returned WORKSPACE_ID. Discard provisioning variables. Never seed this database.
5. Configure a supervised service to start `node apps/api/dist/index.js` at boot with the repository root as working directory. Inject the runtime DATABASE_URL, WORKSPACE_ID, NODE_ENV=production, SHARED_HTTPS=true, API_HOST set to the private interface address, API_PORT=8443, PUBLIC_API_ORIGIN=https://workspace.example.org:8443 (substitute actual DNS name, no trailing slash), absolute TLS_CERT_FILE and TLS_KEY_FILE paths, independent random JWT_SECRET (32+ characters) and ENCRYPTION_KEY (32 random bytes as 64 hex characters). Escrow the encryption key separately. Remove legacy demo configuration, setup token and inherited provider credentials. Run one scheduler per deployment. For Google, register the HTTPS origin plus `/api/v1/integrations/google/callback`.
6. Verify /health and /workspace/identity from a managed computer. The latter exposes the workspace name, UUID and protocol to network clients. Confirm certificate chain and UUID out of band. Monitor service availability, backup age, log access and certificate expiry. On upgrades stop writes, back up, run `node apps/api/shared-host.cjs migrate` using the migration owner, runtime role and expected WORKSPACE_ID, then restart with runtime credentials.

## Workstations

Install Setup on each PC. Select **Join an organization** on first run or after signing out. Enter the HTTPS origin and workspace ID, verify the displayed name and address, then choose **Connect and restart**. IT can pre-stage `workspace.json` in the closed application's user data directory with only `base` (HTTPS origin) and `workspaceId` (UUID). Protect it with the Windows user's ACL.

The first administrator configures membership, permissions, CSV import, connectors, health and agent policies using [onboarding](../specs/onboarding.md). Distribute individual credentials through the organization's secure channel. On another PC, sign in as a reader, refresh Accounts and confirm a shared record appears. Check reader write denial and disable the test member to verify revocation. Repeat after host reboot. Use **Return to this computer’s workspace** at sign-in to disconnect.

[Recovery](BACKUP.md) and [desktop update publishing](UPDATES.md) are separate administrator operations.
