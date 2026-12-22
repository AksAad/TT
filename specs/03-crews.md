# Agent coordination

**Objective** Operators need accountable delegation.

**Requirements and journey** Trace Intelligence → Diagnosis → Strategy → Execution from a goal through specialist evidence and approvals to outcomes. Show status from recorded runs.

**Architecture, data and APIs** Extend core/events and plugin registry, agents/runner, scheduler, orchestrator, subagents and agent-loop with crew definitions, MCP tools, goal state, memory, durable jobs, executions, traces and outcomes. Provider contract covers streaming, structured tools, embeddings and speech.

**Security and permissions** Scope by organization and actor. Recheck policy, deduplicate actions, cap retries, persist failures and reject unregistered tools.

**Acceptance and tests** Assert 10 crews and 15 distinct agents, handoff context, retry exhaustion, rejection, idempotent replay and trace ownership.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.

## Proposed mapping

No original crew taxonomy was found. The first eleven agents below are recovered across two runtimes. The last four are proposed additions. Verakion is the coordinating service above this roster.

|Crew|Agents|Responsibility and tools|
|---|---|---|
|Portfolio|Morning Briefing, Segment Health|Ranked exposure and segment reports|
|Monitoring|Drift Monitor, Anomaly Escalation|Distribution shifts and acute risks|
|Account intelligence|account_intel_agent, QBR Prep|Account summaries, signals and review packets|
|Recovery|Save Playbook, task_agent|Interventions and internal tasks|
|Outreach|outreach_agent|Generate draft for review|
|Scheduling|calendar_agent|Book an authorized request automatically, honor explicit policy restrictions|
|Connectivity|connector_health_agent|Probe connector state|
|Communication|Thread Analyst, Follow-up Coordinator|Associate threads, summarize and cancel sequences|
|Revenue|Revenue Analyst|Scoped exposure and renewal calculations|
|Outcomes|Outcome Measurement|Compare authorized actions with later signals|



Directory and trace inspection shipped for all 10 crews. Source of truth for the 11 existing roles is the runtime registry. Historical failures remain visible. The last four proposals have no runtime.

### Phase 3 build contract

Use persistent, owner-scoped goals with request IDs, a fixed workflow catalogue and typed handoffs between registered agents. Preserve progress on restart. Reads retry within a limit. A failed or interrupted write must never silently repeat. Approval applies only to explicit review rules. Scheduling requires an authorized booking instruction and an unambiguous time. A proposed role counts as implemented only after a real tool is registered and exercised.

### MCP transport

MCP exposes authorized tools through JSON-RPC. Persisted write request identities guard against replay. Optional external read tools use a server-side allowlist.
