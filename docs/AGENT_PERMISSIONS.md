# Organization agent permissions

Open **Agents → Permissions** or follow the onboarding link to `/agents?section=permissions`. Each row shows the crew, agent, purpose, status and any tools it controls. A workspace administrator can pause or enable an agent. Other members see the policy without edit controls.

## Execution boundaries

- All 15 registered agents default to enabled to preserve existing workflows. Review this screen before importing customer data or authorizing a connected mailbox. Enabling an agent never grants an integration, user role or policy exception.
- Manual runs require manager access. A pause blocks new manual, scheduled and event runs of that background agent. The scheduler must also be enabled for cron and event execution. The runner checks again after validation.
- Specialist pauses block delegated sessions, new goal handoffs and the associated tools. Local chat, approved plans and local MCP calls share the same permission checks. Each registry tool has one owning specialist, including shared reads. For example, pausing Account Intelligence blocks account summaries even when requested by Outreach.
- MCP discovery omits paused local tools. Verakion still lists the registered tool catalogue for reference. Remote MCP connections, direct account controls and separately configured provider workers retain their own access policies.
- A pause does not roll back completed work or interrupt an operation already inside a provider. A queued goal that encounters a paused specialist fails with an explanation. Review the goal and account activity before retrying. Authorized scheduling remains automatic under the existing approval policy.

## Workspace and audit

The deployment's database determines organization scope. Never point independent organizations at the same database. The API verifies workspace identity at startup, and signed sessions include the workspace audience. Chat history, agent memory, execution traces, active goals and private credentials use the current actor within the workspace. Portfolio accounts, workflow outcomes and background runs are shared within the workspace. Separate Windows profiles are required where users need independent local OS access boundaries.

`GET /api/v1/agents/permissions` reads the current workspace roster. `PATCH /api/v1/agents/permissions/:id` accepts only a boolean `enabled` field for a registered agent. There is no caller-selectable organization parameter. A single SQL statement verifies the workspace ID and active administrator, updates the setting and writes `agent.permission_changed` to the immutable audit log. Failure to record the entry rolls back the change.

## Verification

Use an isolated loopback PostgreSQL test database with DATABASE_URL set and run the following from the repository root.

```powershell
pnpm.cmd --filter @verakis/api exec vitest run src/agents/permissions.test.ts src/agents/agent-loop.test.ts src/http/governance.test.ts src/http/routes/mcp.test.ts
```

The permission SQL fixture uses two pinned sessions with temporary schemas and an identical actor ID. It checks separate policy state, audit rollback, stale administrators and workspace mismatch. Additional tests exercise the three runner triggers, a pause during validation, tool ownership, delegated reads, role changes, MCP discovery and denial, cross-workspace JWT refusal, and automatic scheduling against mock Google responses. These checks do not certify workplace device controls, database backup security, or an external provider account.
