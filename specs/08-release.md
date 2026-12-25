# Phase 8 · Windows desktop release

## Install

Run the verified Windows x64 Setup executable under the intended Windows account. The installer includes all application files and needs no network download. It uses .NET Framework 4.x, Windows Script Host shortcuts and a writable local profile. **Verakis** appears on the Desktop and Start menu. First launch can take a minute. See [organization setup](onboarding.md). The signed-in user must retain access to the same Windows account after reboot. No system service or automatic launch at logon is installed.

A separate blank workspace is created for each local application profile. The app never attaches to an existing server on port 4000. An older development or customer database is not migrated into this copy. Preserve any earlier deployment and plan a reviewed import before cutover.

## Build and verify

From a trusted Windows x64 checkout with Node 22+, pnpm 11.5.3, Windows tar, .NET Framework compiler and System.Speech, run

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd run build
pnpm.cmd package:win
$env:VERAKIS_DEMO_TEST = "1"
pnpm.cmd test:packaged
pnpm.cmd setup:win
```

Only ship a tested archive. The installer embeds the ZIP selected by release/latest.txt, verifies its digest and extracts into a versioned directory below %LOCALAPPDATA%\Programs\Verakis. A separate SHA-256 file accompanies each artifact. Verify the digest independently via an approved channel. The current build is unsigned. The installer supports --quiet and returns a nonzero exit on failure. After installing, run `node apps/desktop/isolation.test.cjs` on a QA machine with the demo flag set. It uses two separate throwaway profiles.

## Runtime and lifecycle

Electron launches private PostgreSQL 18.7, provisions the database and runs ordered SQL migrations, then starts Fastify in a utility process. The database uses SCRAM on loopback and separate provisioning and runtime roles. Profile keys use Windows DPAPI. The API port is reused when available. If it changes, recheck the Google redirect URI in Settings. The authenticated workspace is pinned before later migrations. Quitting stops the API, scheduler and database. Jobs require the application to be open. A later launch detects an existing profile and recovers its cluster. Never remove a lock file to force startup.

## Updates, recovery and licensing

Close Verakis before upgrading. Back up the complete userData/instance directory, including keys.bin and database, while the database is shut down. Protect backups with organization-approved encryption. Keys require the original Windows identity. Validate restoration under that identity before rollout. Install a verified newer build side by side. The installer updates shortcuts. Previous version folders remain until removed by an operator. If a migration is incompatible, restore the matching offline backup with the matching previous application. Preserve subsequent writes separately for reconciliation. Major PostgreSQL version changes require a tested conversion. No automatic downgrade, auto-update feed, remote synchronization or automated backup is implemented.

Setup does not enforce customer licenses. Agree product ownership, usage rights, seat terms, support and distribution policy before sales. The package carries Electron, Chromium, Geist, embedded-postgres, PostgreSQL and collected dependency notices. Complete transitive native library and runtime license review before redistribution. Verify publisher identity through code signing and approve an authenticated, staged update channel. See [PostgreSQL license](https://www.postgresql.org/about/licence/), [Electron signing](https://www.electronjs.org/docs/latest/tutorial/code-signing) and [Electron updates](https://www.electronjs.org/docs/latest/tutorial/updates).

## Separate development API only

1. Back up PostgreSQL using your standard snapshot or pg_dump procedure. Verify restore to a separate database. Record the private encryption key version and API configuration securely. Stop scheduled jobs and drain requests before migration.
2. Use a supported PostgreSQL instance with pgcrypto. Supply DATABASE_URL, API_HOST=127.0.0.1, API_PORT=4000, a private JWT_SECRET of at least 16 characters, a stable 64-hex-character ENCRYPTION_KEY and SCHEDULER_ENABLED=false to the API process. Use NODE_ENV=production for deployment. Check that the packaged desktop origin is permitted. Keep provider keys and tokens on the API side.
3. Run `pnpm.cmd migrate` against the intended database using the provisioning role. Read `SELECT id FROM workspace_identity` there and pin that UUID in WORKSPACE_ID. For a new empty workspace only, provision the first administrator as described below. Start `pnpm.cmd --filter @verakis/api start` with the restricted runtime configuration. Startup checks workspace identity before automatic migrations. Never seed a deployment database. See the [desktop guide](../apps/desktop/README.md) for disposable test data.
4. Verify `(Invoke-RestMethod http://127.0.0.1:4000/health).status` returns `ok`. The desktop origin is `verakis://workspace` and the permitted API is `http://127.0.0.1:4000`. A remote deployment requires HTTPS plus coordinated API origin, CSP, CORS and callback changes. Keep this build on loopback.

## First administrator for an external API only

With the matching compiled API and an empty migrated database, supply DATABASE_URL, WORKSPACE_ID, VERAKIS_ADMIN_NAME, VERAKIS_ADMIN_EMAIL and VERAKIS_ADMIN_PASSWORD as process environment variables from your secret manager. Use a unique password of at least 14 characters and at most 72 UTF-8 bytes. Run `node apps/api/bootstrap-admin.cjs` from the repository root. It locks the user table, verifies identity, records an audit event and refuses an existing workspace. Remove the three VERAKIS_ADMIN variables from the environment before starting the API. Create subsequent members in Settings.
