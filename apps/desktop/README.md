# Verakis desktop development

After packaging and running the packaged smoke test, run `pnpm.cmd install:win` from the root to verify the ZIP checksum and install under `%LOCALAPPDATA%\Programs\Verakis`. Search Start for Verakis or open the Desktop shortcut. Keep the full folder together. To remove the install, close the app and remove the two shortcuts and installed build directory. This leaves workspace data and the API alone.

The goals test reads existing stakeholders by default. Set `VERAKIS_TEST_CREATE_CONTACT=1` only on a disposable fixture to add a synthetic contact and test suppression. The workspace test compares Dashboard and Reports colors and exercises outside-click dismissal.

The desktop app uses the recovered React renderer and Fastify API. Run the following from the repository root in PowerShell with the pinned pnpm version. Use a dedicated empty PostgreSQL database that supports pgcrypto. The Fastify entry runs pending migrations on startup.

1. Install dependencies and build with `pnpm install --frozen-lockfile` and `pnpm run build`.
2. Set DATABASE_URL to the development database in your shell. Set API_HOST to 127.0.0.1, API_PORT to 4000 and SCHEDULER_ENABLED to false. Provide a private JWT_SECRET. For local rules leave OpenRouter, Gemini, Anthropic and Google credentials unset. Keep any real keys outside version control. Run `pnpm migrate`. Only for a disposable demo database, set VERAKIS_TEST_PASSWORD to a unique local password of 14 or more characters (maximum 72 UTF-8 bytes) and run `pnpm seed`. Sign in with admin@verakis.io and your supplied password. Reseeding leaves existing accounts unchanged.
3. Start the API with `pnpm dev:api` and verify [health](http://127.0.0.1:4000/health). Keep this process running.
4. In a second terminal launch `pnpm desktop` or use `pnpm dev:desktop` to rebuild the renderer first. No Vite server is needed. To use a browser during development run `pnpm dev:web` and open [the workspace](http://localhost:3100).
5. Sign in, ask “Which accounts are at risk?” and open the execution log. To review a single account use “Brief me on” followed by its name. Recent conversation search matches titles and summaries. Closing Electron ends the desktop session. The API and database have independent lifecycles.

## Scheduling

An authorized scheduling command runs automatically by default. The local adapter recognizes `Schedule a call with [account] at [ISO timestamp]` with seconds and explicit time zone. It uses a 30-minute duration. The provider checks primary and supplied participant calendars before insertion. If sharing permissions prevent checking a participant, no event is created. Explicit review, block and budget policies still apply. Google sends updates to supplied attendees. A Teams link alone does not create a meeting. Do not test against a customer calendar.

## Verification

Use `pnpm test` with a dedicated DATABASE_URL. For the desktop check, start the seeded local API with external providers disabled and set VERAKIS_TEST_EMAIL and VERAKIS_TEST_PASSWORD in the test shell. Run `pnpm test:desktop`. This creates a local conversation and uses a disposable Electron profile.

The renderer runs under a custom protocol with a fixed loopback API, local fonts and restricted links. Windows builds are unsigned. Google authorization opens in the system browser when configured. Windows uses a sandboxed preload and a fixed .NET Framework speech helper. Dictation begins after microphone consent and stops after one minute. Stop and edit the transcript before sending. Browser speech support depends on local platform settings.

## Workspace checks

With an isolated seeded API, providers disabled and VERAKIS_DEMO_TEST=1, run the following from the repository root. The desktop tests create synthetic workspace records. The Windows voice check uses synthetic input and briefly plays speech. The API journey needs a loopback PostgreSQL role with database creation privileges. It provisions and removes its own test database.

```powershell
$env:VERAKIS_DEMO_TEST = "1"
$env:VERAKIS_COMM_TEST = "1"
$env:VERAKIS_TEST_EMAIL = "admin@verakis.io"
if (!$env:VERAKIS_TEST_PASSWORD) { throw "Supply the password used when seeding this isolated database." }
pnpm.cmd -r test
node apps/api/demo-journey.cjs
pnpm.cmd test:desktop
node apps/desktop/workflows.test.cjs
node apps/desktop/workspace.test.cjs
node apps/desktop/goals.test.cjs
node apps/desktop/voice.test.cjs
```

Use the demo credentials only in a disposable environment. Disable both test flags after verification.

In local mode, try “Create task for Acme Robotics: Check adoption due 2027-03-01”, “Draft outreach for Acme Robotics”, “What do you remember?” or “Brief me on Acme Robotics”.

## Portable Windows x64 build

After the initial build, run these commands from the repository root in PowerShell. Use an isolated seeded API on 127.0.0.1 port 4000 with providers and scheduler disabled for the smoke test.

```powershell
pnpm.cmd desktop:build
pnpm.cmd package:win
$env:VERAKIS_DEMO_TEST = "1"
pnpm.cmd test:packaged
Get-Content .\release\latest.txt
```

The ZIP and its SHA-256 file are in `release/`. The test verifies and extracts the latest local ZIP, launches twice in a disposable profile, simulates a disconnected login and checks that a risk conversation and trace survive restart. It creates one synthetic conversation in the demo database. For manual use, verify the checksum, extract the entire folder and launch `Verakis\Verakis.exe`. The unsigned desktop needs a separately running local API. See the [release and rollback guide](../../specs/08-release.md) for prerequisites, verification and deployment limits.
