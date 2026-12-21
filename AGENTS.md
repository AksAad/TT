# Verakis handoff

Read SESSION_CONTEXT.md, COMPLETE_PRODUCT_SHEET.md, FUTURE_UPDATES.md and the relevant phase spec first. Reconcile them with Git and running code. Historical notes describe earlier checkpoints. Keep unrelated files and credentials outside commits.

## Local workflow

- Use Node 22+ and pnpm 11.5.3. On Windows call pnpm.cmd. Install with pnpm install --frozen-lockfile and build using pnpm run build.
- Configure an isolated PostgreSQL database and local secrets. Follow apps/desktop/README.md. Never use production data for seed, journey or UI tests. Keep provider keys empty in demo runs.
- Run pnpm migrate, pnpm seed only for a disposable database, then pnpm dev:api and pnpm dev:desktop in separate shells. Verify http://127.0.0.1:4000/health. A built web preview may run on http://127.0.0.1:3100.
- Run pnpm -r test and the integration commands in the desktop README. Verify workflows in the rendered desktop, review errors, then update specs, QA_REPORT.md, ISSUE_REGISTER.md and the three root registers. Commit focused, tested changes. Push only when authorized.
- Migration files are append-only. Recheck authorization at execution time. Preserve automatic actions within policy. Test external writes exclusively against isolated adapters unless explicitly authorized.
