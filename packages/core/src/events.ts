/**
 * Domain events and event bus (Event Driven Architecture).
 * Domains communicate through these events instead of direct coupling.
 */

export interface DomainEvent<T = unknown> {
  type: string;
  occurredAt: string;
  payload: T;
}

export const EventTypes = {
  SignalReceived: "signal.received",
  RiskScoreCalculated: "risk.score.calculated",
  NarrativeGenerated: "narrative.generated",
  CounterfactualGenerated: "counterfactual.generated",
  OutreachDrafted: "outreach.drafted",
  OutreachApproved: "outreach.approved",
  OutreachRejected: "outreach.rejected",
  TaskCreated: "task.created",
  AgentStarted: "agent.started",
  AgentCompleted: "agent.completed",
  AgentFailed: "agent.failed",
  AnomalyEscalated: "anomaly.escalated",
  IntegrationSyncCompleted: "integration.sync.completed",
  IntegrationSyncFailed: "integration.sync.failed",
} as const;

export type EventHandler = (event: DomainEvent) => Promise<void> | void;

export interface EventBus {
  publish(event: DomainEvent): Promise<void>;
  subscribe(type: string, handler: EventHandler): void;
  /** Subscribe to every event (used by the audit sink). */
  subscribeAll(handler: EventHandler): void;
}

/**
 * In-process event bus for the modular monolith.
 * The interface allows swapping in a broker-backed bus during a future
 * microservices migration without touching domain code.
 */
export class InMemoryEventBus implements EventBus {
  private handlers = new Map<string, EventHandler[]>();
  private wildcard: EventHandler[] = [];

  subscribe(type: string, handler: EventHandler): void {
    const list = this.handlers.get(type) ?? [];
    list.push(handler);
    this.handlers.set(type, list);
  }

  subscribeAll(handler: EventHandler): void {
    this.wildcard.push(handler);
  }

  async publish(event: DomainEvent): Promise<void> {
    const targets = [...(this.handlers.get(event.type) ?? []), ...this.wildcard];
    for (const handler of targets) {
      // Handlers must not break each other; failures surface via the error hook.
      try {
        await handler(event);
      } catch (err) {
        if (this.onHandlerError) this.onHandlerError(event, err);
        else throw err;
      }
    }
  }

  onHandlerError?: (event: DomainEvent, error: unknown) => void;
}

export function createEvent<T>(type: string, payload: T, now: () => Date = () => new Date()): DomainEvent<T> {
  return { type, occurredAt: now().toISOString(), payload };
}
