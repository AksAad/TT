/**
 * Audit domain: append-only audit trail (Audit First Development).
 *
 * Entries are immutable once recorded — the store deep-freezes every entry
 * and exposes no update or delete API, and `list` returns copies so callers
 * cannot reach the stored objects.
 */

import { AuditLog, AuditSink, DomainEvent, EventBus } from "@verakis/core";

/** Persistence boundary for audit entries. Append-only by contract. */
export interface AuditStore {
  append(entry: Omit<AuditLog, "id" | "timestamp">): Promise<AuditLog>;
}

export class AuditService implements AuditSink {
  constructor(
    private readonly store: AuditStore,
    // Reserved for stores that delegate timestamping to the service.
    private readonly now: () => Date = () => new Date(),
  ) {}

  record(entry: Omit<AuditLog, "id" | "timestamp">): Promise<AuditLog> {
    return this.store.append(entry);
  }
}

export interface AuditListFilter {
  accountId?: string;
  actorId?: string;
  action?: string;
}

/** In-memory append-only store for tests and agent development. */
export class InMemoryAuditStore implements AuditStore {
  private readonly entries: AuditLog[] = [];

  constructor(private readonly now: () => Date = () => new Date()) {}

  async append(entry: Omit<AuditLog, "id" | "timestamp">): Promise<AuditLog> {
    const record: AuditLog = {
      ...entry,
      // Snapshot inputs/outputs so later mutation of caller objects cannot
      // rewrite history.
      inputs: structuredClone(entry.inputs),
      outputs: structuredClone(entry.outputs),
      id: crypto.randomUUID(),
      timestamp: this.now().toISOString(),
    };
    deepFreeze(record);
    this.entries.push(record);
    return copyOf(record);
  }

  list(filter?: AuditListFilter): AuditLog[] {
    return this.entries
      .filter(
        (e) =>
          (filter?.accountId === undefined || e.accountId === filter.accountId) &&
          (filter?.actorId === undefined || e.actorId === filter.actorId) &&
          (filter?.action === undefined || e.action === filter.action),
      )
      .map(copyOf);
  }
}

/**
 * Records an audit entry for every domain event published on the bus, so all
 * cross-domain activity is traceable without each domain logging manually.
 */
export function attachAuditTrail(bus: EventBus, sink: AuditSink): void {
  bus.subscribeAll(async (event: DomainEvent) => {
    const payload = asRecord(event.payload);
    await sink.record({
      actorType: "system",
      actorId: "event-bus",
      action: event.type,
      trigger: event.type,
      accountId: typeof payload.accountId === "string" ? payload.accountId : null,
      inputs: payload,
      outputs: {},
      approvalDecision: null,
      outcome: "success",
    });
  });
}

function asRecord(payload: unknown): Record<string, unknown> {
  return typeof payload === "object" && payload !== null && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : { payload };
}

function copyOf(entry: AuditLog): AuditLog {
  return structuredClone(entry);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}
