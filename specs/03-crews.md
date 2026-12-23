# Agent coordination

Agents opens the searchable Crews directory. Use `?section=background` for controls, `?section=runs` for recent executions and `?section=delegations` for handoffs. The related work links open Goals, Tasks and Approvals in Verakion.

**Objective** Operators need accountable delegation.

**Requirements and journey** Trace Intelligence → Diagnosis → Strategy → Execution from a goal through specialist evidence and approvals to outcomes. Show status from recorded runs.

**Architecture, data and APIs** Extend core/events and plugin registry, agents/runner, scheduler, orchestrator, subagents and agent-loop with crew definitions, MCP tools, goal state, memory, durable jobs, executions, traces and outcomes. Provider contract covers streaming, structured tools, embeddings and speech.

**Security and permissions** Scope by organization and actor. Recheck policy, deduplicate actions, cap retries, persist failures and reject unregistered tools.

**Acceptance and tests** Assert 10 crews and 15 distinct agents, handoff context, retry exhaustion, rejection, idempotent replay and trace ownership.

**Status** Verified in the local demo and isolated integration suite.

## Registered crews

Verakion coordinates the scheduled and specialist runtimes.

|Crew|Agents|Responsibility and tools|
|---|---|---|
|Portfolio|Morning Briefing, Segment Health|Ranked exposure and segment reports|
|Monitoring|Drift Monitor, Anomaly Escalation|Distribution shifts and acute risks|
|Account intelligence|account_intel_agent, QBR Prep|Account summaries, signals and review packets|
|Recovery|Save Playbook, task_agent|Interventions and internal tasks|
|Outreach|outreach_agent|Generate draft for review|
|Scheduling|calendar_agent|Book an authorized request automatically, honor explicit policy restrictions|
|Connectivity|connector_health_agent|Probe connector state|
|Communication|thread_analyst, follow_up_coordinator|Associate threads, summarize and cancel sequences|
|Revenue|revenue_analyst|Scoped exposure and renewal calculations|
|Outcomes|outcome_measurement|Compare authorized actions with later signals|




### Phase 3 build contract

Use persistent, owner-scoped goals with request IDs, a fixed workflow catalogue and typed handoffs between registered agents. Preserve progress on restart. Reads retry within a limit. A failed or interrupted write must never silently repeat. Approval applies only to explicit review rules. Scheduling requires an authorized booking instruction and an unambiguous time. A proposed role counts as implemented only after a real tool is registered and exercised.

### MCP transport

MCP exposes authorized tools through JSON-RPC. Persisted write request identities guard against replay. Optional external read tools use a server-side allowlist.

### Durable specialist coordination

Ten crews include six background agents and nine specialists. GET /api/v1/verakion/crews returns the directory and active handoffs. POST /api/v1/verakion/goals accepts kind review, recovery or booking with accountId and requestId. Booking takes startTime with zone and optional attendees. Recovery saves a draft and a task and reconciles internal reminders. A disconnected booking produces a Teams link with state prepared. Goal execution stays independent of scheduled reports. Workers lease one step for five minutes and retry reads up to three times. They never replay an interrupted write. Review policies use Approvals. Handoffs persist sender, tool, time, plan and evidence on private runs. A previous completed goal supplies context.
