import { expect, it } from "vitest";
import { loadConfig } from "./config";

it("respects an explicit scheduler opt-out and rejects ambiguous input", () => {
  expect(loadConfig({ SCHEDULER_ENABLED: "false" }).SCHEDULER_ENABLED).toBe(false);
  expect(loadConfig({ SCHEDULER_ENABLED: "0" }).SCHEDULER_ENABLED).toBe(false);
  expect(loadConfig({}).SCHEDULER_ENABLED).toBe(true);
  expect(() => loadConfig({ SCHEDULER_ENABLED: "maybe" })).toThrow();
});
