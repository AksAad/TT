import { describe, expect, it } from "vitest";
import { classifyRisk } from "./entities";
import { createEvent, InMemoryEventBus } from "./events";
import { PluginRegistry } from "./plugin-registry";
import { getSignalType, listSignalTypes } from "./signals";
import type { AIProvider } from "./interfaces";

describe("risk classification (R1)", () => {
  it("classifies green below 40", () => {
    expect(classifyRisk(0)).toBe("green");
    expect(classifyRisk(39)).toBe("green");
  });
  it("classifies amber 40-70", () => {
    expect(classifyRisk(40)).toBe("amber");
    expect(classifyRisk(70)).toBe("amber");
  });
  it("classifies red above 70", () => {
    expect(classifyRisk(71)).toBe("red");
    expect(classifyRisk(100)).toBe("red");
  });
});

describe("signal catalog", () => {
  it("registers the 11 built-in MVP signals", () => {
    expect(listSignalTypes().length).toBeGreaterThanOrEqual(11);
    expect(getSignalType("feature_adoption_pct")?.category).toBe("product");
    expect(getSignalType("nps")?.direction).toBe("decreases_risk");
  });
});

describe("event bus", () => {
  it("delivers events to type subscribers and wildcard subscribers", async () => {
    const bus = new InMemoryEventBus();
    const seen: string[] = [];
    bus.subscribe("risk.score.calculated", (e) => void seen.push(`typed:${e.type}`));
    bus.subscribeAll((e) => void seen.push(`all:${e.type}`));
    await bus.publish(createEvent("risk.score.calculated", { accountId: "a1" }));
    expect(seen).toEqual(["typed:risk.score.calculated", "all:risk.score.calculated"]);
  });

  it("isolates handler failures when an error hook is installed", async () => {
    const bus = new InMemoryEventBus();
    const errors: unknown[] = [];
    bus.onHandlerError = (_e, err) => void errors.push(err);
    bus.subscribe("x", () => {
      throw new Error("boom");
    });
    let secondRan = false;
    bus.subscribe("x", () => void (secondRan = true));
    await bus.publish(createEvent("x", {}));
    expect(errors).toHaveLength(1);
    expect(secondRan).toBe(true);
  });
});

describe("plugin registry", () => {
  const fakeProvider = (id: string, version = "1.0.0"): AIProvider => ({
    manifest: { id, name: id, version, author: "test", kind: "ai-provider", capabilities: ["generate"] },
    generate: async () => ({ text: "", model: "m", inputTokens: 0, outputTokens: 0 }),
    healthCheck: async () => ({ healthy: true, message: "ok" }),
    tokenEstimate: () => 0,
  });

  it("registers and discovers plugins by kind and capability", () => {
    const reg = new PluginRegistry();
    reg.registerPlugin(fakeProvider("p1"));
    expect(reg.byKind("ai-provider")).toHaveLength(1);
    expect(reg.byCapability("generate")).toHaveLength(1);
    expect(reg.get("p1")).toBeDefined();
  });

  it("rejects duplicates and bad versions", () => {
    const reg = new PluginRegistry();
    reg.registerPlugin(fakeProvider("p1"));
    expect(() => reg.registerPlugin(fakeProvider("p1"))).toThrow(/already registered/);
    expect(() => reg.registerPlugin(fakeProvider("p2", "nope"))).toThrow(/semver/);
  });
});
