/**
 * Agent runner: executes an AgentPlugin through its full lifecycle
 * (validate -> execute -> summarize -> audit) with AgentRun persistence.
 * Failures are recorded, never swallowed (agent-spec.md: Failure Handling).
 */
import type { AgentContext, AgentPlugin, AgentRun, AgentServices, AuditSink, EventBus } from "@verakis/core";
import type { AgentRunRepository } from "../repositories/agent-runs";
import type { SettingsRepository } from "../repositories/settings";
import type { UserRepository } from "../repositories/users";
import { requireAgent } from "./permissions";

export class AgentRunner {
  constructor(
    private runs: AgentRunRepository,
    private audit: AuditSink,
    private services: AgentServices,
    private events: EventBus,
    private access: {settings: SettingsRepository; users: UserRepository}
  ) {}

  async run(
    agent: AgentPlugin,
    trigger: AgentRun["trigger"],
    triggeredBy: string,
    params: Record<string, unknown> = {}
  ): Promise<AgentRun> {
    await requireAgent(this.access.settings, agent.manifest.id);
    if (await this.runs.isRunning(agent.manifest.id)) {
      const existing = await this.runs.latestForAgent(agent.manifest.id);
      if (existing) return existing; // do not double-run a busy agent
    }

    // Event-driven agents (schedule === null AND subscribesTo non-empty) cannot
    // be manually run portfolio-wide — they need per-event params (e.g. accountId).
    // Surface this as a clean failed-run record so the UI can show a useful message.
    if (
      trigger === "manual" &&
      agent.schedule === null &&
      Array.isArray(agent.subscribesTo) &&
      agent.subscribesTo.length > 0 &&
      Object.keys(params).length === 0
    ) {
      const subs = agent.subscribesTo.join(", ");
      const message =
        `"${agent.manifest.name}" is event-driven (no schedule). ` +
        `It runs automatically in response to: ${subs}. ` +
        `Manual portfolio-wide execution is not supported.`;
      const run = await this.runs.start(agent.manifest.id, trigger, { triggeredBy, params });
      const finished = await this.runs.finish(run.id, "failed", { reason: "manual_not_supported" }, message, message);
      await this.audit.record({
        actorType: "user",
        actorId: triggeredBy,
        action: `${agent.manifest.id}.manual_blocked`,
        trigger: "manual",
        accountId: null,
        inputs: {},
        outputs: { subscribesTo: agent.subscribesTo },
        approvalDecision: "not_required",
        outcome: "failure",
      });
      return finished ?? run;
    }

    const ctx: AgentContext = {
      trigger,
      triggeredBy,
      params,
      events: this.events,
      services: this.services,
      now: () => new Date(),
    };

    const run = await this.runs.start(agent.manifest.id, trigger, { triggeredBy, params });

    try {
      const validation = await agent.validate(ctx);
      if (!validation.valid) {
        throw new Error(`Validation failed: ${validation.errors.join("; ")}`);
      }
      await this.runs.updateProgress(run.id, "running");
      await requireAgent(this.access.settings, agent.manifest.id);
      if (trigger === "manual") {
        const user = await this.access.users.get(triggeredBy);
        if (!user?.enabled || !["admin","cs_manager","cs_leadership","revops"].includes(user.role))
          throw new Error("Manual agent run requires an active workspace manager.");
      }
      const result = await agent.execute(ctx);
      const summary = agent.summarize(result);
      const finished = await this.runs.finish(
        run.id,
        "succeeded",
        { summary, ...result.outputs, itemsProcessed: result.itemsProcessed },
        null,
        summary
      );
      await this.audit.record(agent.audit(ctx, result, null));
      return finished ?? run;
    } catch (err) {
      const message = (err as Error).message;
      const finished = await this.runs.finish(run.id, "failed", {}, message, `Agent failed: ${message}`);
      await this.audit.record(agent.audit(ctx, null, message));
      return finished ?? run;
    }
  }
}
