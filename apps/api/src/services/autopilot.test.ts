/**
 * AutopilotService.canAutoExecute — the unattended-execution policy gate.
 *
 * Covers the four deny paths and the all-pass path. The service is safe-by-
 * default: a fresh user (enabled=false, allowedKinds=[]) denies everything, so
 * a "true" result requires the operator to have explicitly opted in AND all
 * ceilings to be satisfied.
 */
import { describe, expect, it } from "vitest";
import { AutopilotService } from "./autopilot";
import type { AutopilotSettings, AutopilotSettingsRepository } from "../repositories/verakion";
import type { Pool } from "pg";

function makeSettingsRepo(s: Partial<AutopilotSettings>): AutopilotSettingsRepository {
  const full: AutopilotSettings = {
    userId: "u-1",
    enabled: s.enabled ?? false,
    allowedKinds: s.allowedKinds ?? [],
    dailyActionCap: s.dailyActionCap ?? 10,
    requireReviewAboveMrr: s.requireReviewAboveMrr ?? 50000,
    updatedAt: null,
  };
  return {
    get: async () => full,
    upsert: async () => full,
  } as unknown as AutopilotSettingsRepository;
}

/** Pool double whose count query returns a fixed "actions used today". */
function makePool(usedToday: number): Pool {
  return {
    query: async () => ({ rows: [{ n: usedToday }] }),
  } as unknown as Pool;
}

describe("AutopilotService.canAutoExecute", () => {
  it("disabled → false", async () => {
    const svc = new AutopilotService(
      makeSettingsRepo({ enabled: false, allowedKinds: ["outreach"] }),
      makePool(0),
    );
    expect(await svc.canAutoExecute("u-1", "generate_outreach", 1000)).toBe(false);
  });

  it("kind not allowed → false", async () => {
    const svc = new AutopilotService(
      makeSettingsRepo({ enabled: true, allowedKinds: ["task"] }),
      makePool(0),
    );
    // outreach is not in the allow-list even though autopilot is enabled.
    expect(await svc.canAutoExecute("u-1", "generate_outreach", 1000)).toBe(false);
  });

  it("over daily cap → false", async () => {
    const svc = new AutopilotService(
      makeSettingsRepo({ enabled: true, allowedKinds: ["outreach"], dailyActionCap: 3 }),
      makePool(3), // already at the cap
    );
    expect(await svc.canAutoExecute("u-1", "generate_outreach", 1000)).toBe(false);
  });

  it("over MRR ceiling → false", async () => {
    const svc = new AutopilotService(
      makeSettingsRepo({ enabled: true, allowedKinds: ["call"], requireReviewAboveMrr: 50000 }),
      makePool(0),
    );
    // 75k account exceeds the 50k review ceiling → must be reviewed.
    expect(await svc.canAutoExecute("u-1", "schedule_call", 75000)).toBe(false);
  });

  it("all conditions pass → true", async () => {
    const svc = new AutopilotService(
      makeSettingsRepo({
        enabled: true,
        allowedKinds: ["outreach", "call", "task"],
        dailyActionCap: 10,
        requireReviewAboveMrr: 50000,
      }),
      makePool(2), // under cap
    );
    expect(await svc.canAutoExecute("u-1", "generate_outreach", 30000)).toBe(true);
  });

  it("unknown / read-only tool → false even when everything else passes", async () => {
    const svc = new AutopilotService(
      makeSettingsRepo({ enabled: true, allowedKinds: ["outreach", "call", "task"] }),
      makePool(0),
    );
    expect(await svc.canAutoExecute("u-1", "list_at_risk_accounts", 0)).toBe(false);
    expect(await svc.canAutoExecute("u-1", "made_up_tool", 0)).toBe(false);
  });

  it("MRR exactly at the ceiling is allowed (<= boundary)", async () => {
    const svc = new AutopilotService(
      makeSettingsRepo({ enabled: true, allowedKinds: ["task"], requireReviewAboveMrr: 50000 }),
      makePool(0),
    );
    expect(await svc.canAutoExecute("u-1", "create_task", 50000)).toBe(true);
  });
});
