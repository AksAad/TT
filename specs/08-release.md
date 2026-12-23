# Phase 8 · Windows desktop release

Deploy the matching API and apply migrations through `019_call_details.sql` before using this renderer. Check `release/latest.txt` after packaging and run `pnpm.cmd test:packaged` against the isolated demo API.

**Status** The x64 portable ZIP is for local evaluation. It is unsigned, with the Verakis product name and embedded icon. The renderer and desktop runtime are packaged together. Fastify and PostgreSQL run separately on the workstation. After testing, run `pnpm.cmd install:win` for a per-user copy and Desktop and Start menu shortcuts. There is no auto-updater or remote API switch.

## Create a candidate

Use a clean checkout on x64 Windows with x64 Node compatible with the pinned pnpm, Windows tar.exe, .NET Framework 4.x and System.Speech. Install a local Windows recognizer for dictation. From the repository root in PowerShell run

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd run build
pnpm.cmd package:win
$zip = Join-Path .\release (Get-Content .\release\latest.txt)
Get-FileHash -Algorithm SHA256 $zip
Get-Content "$zip.sha256"
```

For a renderer or voice change with the API already built, run `pnpm.cmd desktop:build` before packaging. Packaging always consumes existing build output. It creates a uniquely named ZIP and checksum and prints the Electron version and renderer filenames. Retain the approved checksum, source revision, API revision and migration level with the release. The version comes from root package.json. The suffix distinguishes multiple builds of one version. The local checksum detects corruption. To establish trust, compare against a digest received through a trusted channel independently of the ZIP.

The packager copies the pinned Electron runtime, locales and notices, Geist license, a minimal app manifest, main process, preload, voice bridge and helper, icon and Vite output. It rejects unexpected renderer asset names, source maps and detected secret or demo sign-in literals. Keep developer environments and secrets out of Vite inputs. Credential checks are partial. Review embedded assets before any distribution. Source trees, API configuration, tests, local profiles and databases stay outside the archive.

## Prepare the API and database

1. Back up PostgreSQL using your standard snapshot or pg_dump procedure. Verify restore to a separate database. Record the private encryption key version and API configuration securely. Stop scheduled jobs and drain requests before migration.
2. Use a supported PostgreSQL instance with pgcrypto. Supply DATABASE_URL, API_HOST=127.0.0.1, API_PORT=4000, a private JWT_SECRET of at least 16 characters, a stable 64-hex-character ENCRYPTION_KEY and SCHEDULER_ENABLED=false to the API process. Use NODE_ENV=production for deployment. Check that the packaged desktop origin is permitted. Keep provider keys and tokens on the API side.
3. Run `pnpm.cmd migrate` against the intended database using the provisioning role. Read `SELECT id FROM workspace_identity` there and pin that UUID in WORKSPACE_ID. For a new empty workspace only, provision the first administrator as described below. Start `pnpm.cmd --filter @verakis/api start` with the restricted runtime configuration. Startup checks workspace identity before automatic migrations. Never seed a deployment database. See the [desktop guide](../apps/desktop/README.md) for disposable test data.
4. Verify `(Invoke-RestMethod http://127.0.0.1:4000/health).status` returns `ok`. The desktop origin is `verakis://workspace` and the permitted API is `http://127.0.0.1:4000`. A remote deployment requires HTTPS plus coordinated API origin, CSP, CORS and callback changes. Keep this build on loopback.

## First administrator

With the matching compiled API and an empty migrated database, supply DATABASE_URL, WORKSPACE_ID, VERAKIS_ADMIN_NAME, VERAKIS_ADMIN_EMAIL and VERAKIS_ADMIN_PASSWORD as process environment variables from your secret manager. Use a unique password of at least 14 characters and at most 72 UTF-8 bytes. Run `node apps/api/bootstrap-admin.cjs` from the repository root. It locks the user table, verifies identity, records an audit event and refuses an existing workspace. Remove the three VERAKIS_ADMIN variables from the environment before starting the API. Create subsequent members in Settings.

## Validate and launch

Use a dedicated seeded API on loopback with scheduler and providers disabled. In the checkout used to package, run

```powershell
$env:VERAKIS_DEMO_TEST = "1"
pnpm.cmd test:packaged
```

The smoke test reads only the latest local candidate, checks the checksum and paths, extracts into a temporary directory and launches the packaged executable in a disposable profile. It creates a uniquely titled risk conversation in the demo database. App files and the profile are removed after the test. Never use this test with an untrusted ZIP or live customer data.

After verifying the archive from a trusted source, extract into a fresh version-specific folder. Keep its contents together. Run `Verakis\Verakis.exe` as a standard user. Sign in, check the account portfolio, investigate a risk and inspect its tool trace. Review the Approvals view. Exercise approval only with synthetic pending work and disconnected providers. Close the app, reopen it, sign in and confirm the previous conversation is available. Check microphone consent and dictation separately on a Windows machine with speech support. Closing the app leaves the API running.

## Update and rollback

Exit the previous desktop instance before switching versions. Keep the previous extracted folder, API build and database backup. Extract the candidate side by side, verify health, login, risk and restart, then enable only the intended scheduler and provider settings. Repoint the launch shortcut after validation.

If the desktop regresses, close it and relaunch the earlier executable against a compatible API. For an incompatible database or API change, pause jobs, stop writers and preserve a snapshot of the failed state. Restore the pre-upgrade backup into a separate database. Reconcile newer writes and external side effects before cutover. Start the matching previous API build with its original encryption key and restored DATABASE_URL. Check health, sign-in and history before resuming jobs. Avoid deleting migration records or assuming migrations have automatic down scripts.

## Local verification

On the development Windows x64 workstation, Electron 45.8.2 passed the extracted ZIP check. The test verified packaged paths, isolated profile, restricted renderer globals, voice bridge availability, an offline login alert and retry, local risk tool execution, restart, persisted trace, Approvals navigation and sign-out. The offline failure was simulated by intercepting one login request. No live provider, microphone, real approval or API shutdown was involved. Rerun after any build change.

## Remaining release gates

Before public distribution, complete Authenticode signing and publisher verification, clean-machine installation and rollback drills, assistive-technology and large-portfolio validation, provider-backed acceptance and deployment-host smoke testing. Do not bypass Windows security warnings.
