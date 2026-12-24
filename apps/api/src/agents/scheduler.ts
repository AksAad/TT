/**
 * Scheduler: wires agent cron schedules and event subscriptions.
 * Agent execution is always asynchronous relative to request handling.
 */
import cron, { ScheduledTask } from "node-cron";
import type { AgentPlugin, EventBus } from "@verakis/core";
import type { AgentRunner } from "./runner";

export class AgentScheduler {
  private jobs: ScheduledTask[] = [];

  constructor(
    private runner: AgentRunner,
    private events: EventBus,
    private log: (msg: string) => void = console.log
  ) {}

  register(agents: AgentPlugin[], scheduleOverrides: Record<string, string> = {}): void {
    for (const agent of agents) {
      const schedule = scheduleOverrides[agent.manifest.id] ?? agent.schedule;
      if (schedule) {
        if (!cron.validate(schedule)) {
          this.log(`Agent ${agent.manifest.id}: invalid cron "${schedule}" — schedule skipped`);
        } else {
          const job = cron.schedule(schedule, () => {
            this.runner
              .run(agent, "schedule", "scheduler")
              .catch((err) => this.log(`Agent ${agent.manifest.id} scheduled run failed: ${err.message}`));
          });
          this.jobs.push(job);
        }
      }
      for (const eventType of agent.subscribesTo ?? []) {
        this.events.subscribe(eventType, async (event) => {
          // Event agents validate named parameters. Keep the original envelope for existing consumers.
          const fields = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
            ? event.payload : {};
          await this.runner.run(agent, "event", eventType, { ...fields, event: event.payload })
            .catch(err => this.log(`Agent ${agent.manifest.id} event run skipped: ${err.message}`));
        });
      }
    }
  }

  stop(): void {
    for (const job of this.jobs) job.stop();
    this.jobs = [];
  }
}
