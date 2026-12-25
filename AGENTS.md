# Verakis handoff

Read SESSION_CONTEXT.md, COMPLETE_PRODUCT_SHEET.md, FUTURE_UPDATES.md and the relevant phase spec first. Reconcile them with Git and running code. Historical notes describe earlier checkpoints. Keep unrelated files and credentials outside commits.

## Standalone Windows handoff

Read docs/ENTERPRISE_QA.md, docs/INTEGRATION_MATRIX.md, specs/onboarding.md and specs/08-release.md. Packaged Verakis owns a private database and API. Never seed or modify an installed customer profile during QA. The separate development API instructions below apply only to source runs. After test:packaged, run pnpm.cmd setup:win to build a per-user installer. On an installed QA build use apps/desktop/isolation.test.cjs for two throwaway profiles and forced termination recovery. Run apps/desktop/layout.test.cjs against the seeded development server.

## Local workflow

- Use Node 22+ and pnpm 11.5.3. On Windows call pnpm.cmd. Install with pnpm install --frozen-lockfile and build using pnpm run build.
- Configure an isolated PostgreSQL database and local secrets. Follow apps/desktop/README.md. Never use production data for seed, journey or UI tests. Keep provider keys empty in demo runs.
- Run pnpm migrate, pnpm seed only for a disposable database, then pnpm dev:api and pnpm dev:desktop in separate shells. Verify http://127.0.0.1:4000/health. A built web preview may run on http://127.0.0.1:3100.
- Run pnpm -r test and the integration commands in the desktop README. Verify workflows in the rendered desktop, review errors, then update specs, QA_REPORT.md, ISSUE_REGISTER.md and the three root registers. Commit focused, tested changes. Push only when authorized.
- Migration files are append-only. Recheck authorization at execution time. Preserve automatic actions within policy. Test external writes exclusively against isolated adapters unless explicitly authorized.

## Verification map

- The runtime roster and goal catalogue live in apps/api/src/agents/goals.ts. Keep the registry, scoped tools, MCP schema and desktop directory consistent. See specs/03-crews.md and specs/03-mcp.md.
- Set VERAKIS_COMM_TEST=1 on a migrated, disposable loopback database for the SQL communication fixture. With VERAKIS_DEMO_TEST=1, node apps/api/demo-journey.cjs creates a second temporary database, tests the agents and production configuration, then drops only that generated database.
- Run node apps/desktop/goals.test.cjs alongside the other desktop checks. Rebuild before pnpm.cmd package:win. Run pnpm.cmd test:packaged and use release/latest.txt to find the verified local ZIP. Keep generated archives out of Git.
