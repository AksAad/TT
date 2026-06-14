import { describe, expect, it } from "vitest";
import { PluginRegistry } from "@verakis/core";
import type { ConnectorPlugin, PluginManifest } from "@verakis/core";
import { loadPlugins, validateManifest } from "./index";

function manifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id: "test-connector",
    name: "Test Connector",
    version: "1.0.0",
    author: "Verakis",
    kind: "connector",
    capabilities: ["account-sync"],
    ...overrides,
  };
}

function stubConnector(m: PluginManifest): ConnectorPlugin {
  return {
    manifest: m,
    connect: async () => undefined,
    disconnect: async () => undefined,
    validate: async () => ({ valid: true, errors: [] }),
    sync: async () => ({ accounts: [], signals: [], cursor: null, warnings: [] }),
    healthCheck: async () => ({ healthy: true, message: "ok" }),
  };
}

describe("validateManifest", () => {
  it("accepts a complete manifest", () => {
    expect(validateManifest(manifest())).toEqual([]);
  });

  it("reports missing id, name, and author", () => {
    const problems = validateManifest(manifest({ id: "", name: "", author: "" }));
    expect(problems.some((p) => p.includes("manifest.id"))).toBe(true);
    expect(problems.some((p) => p.includes("manifest.name"))).toBe(true);
    expect(problems.some((p) => p.includes("manifest.author"))).toBe(true);
  });

  it("reports bad semver", () => {
    const problems = validateManifest(manifest({ version: "1.0" }));
    expect(problems.some((p) => p.includes("semver"))).toBe(true);
  });

  it("reports empty capabilities and unknown kind", () => {
    const problems = validateManifest(manifest({ capabilities: [], kind: "gizmo" as PluginManifest["kind"] }));
    expect(problems.some((p) => p.includes("capabilities"))).toBe(true);
    expect(problems.some((p) => p.includes("known plugin kind"))).toBe(true);
  });
});

describe("loadPlugins", () => {
  it("registers every valid plugin", () => {
    const registry = new PluginRegistry();
    const report = loadPlugins(registry, [
      { plugins: [stubConnector(manifest({ id: "a" }))] },
      { plugins: [stubConnector(manifest({ id: "b" }))] },
    ]);
    expect(report.loaded).toEqual(["a", "b"]);
    expect(report.failed).toEqual([]);
    expect(registry.get("a")).toBeDefined();
    expect(registry.get("b")).toBeDefined();
  });

  it("isolates failures so one bad plugin never blocks others", () => {
    const registry = new PluginRegistry();
    const report = loadPlugins(registry, [
      {
        plugins: [
          stubConnector(manifest({ id: "good-1" })),
          stubConnector(manifest({ id: "bad", version: "not-semver" })),
          stubConnector(manifest({ id: "good-2" })),
        ],
      },
    ]);
    expect(report.loaded).toEqual(["good-1", "good-2"]);
    expect(report.failed).toHaveLength(1);
    expect(report.failed[0].id).toBe("bad");
    expect(report.failed[0].error).toContain("semver");
    expect(registry.get("good-2")).toBeDefined();
  });

  it("reports duplicate registrations as failures", () => {
    const registry = new PluginRegistry();
    const report = loadPlugins(registry, [
      { plugins: [stubConnector(manifest({ id: "dup" })), stubConnector(manifest({ id: "dup" }))] },
    ]);
    expect(report.loaded).toEqual(["dup"]);
    expect(report.failed[0].id).toBe("dup");
    expect(report.failed[0].error).toContain("already registered");
  });
});
