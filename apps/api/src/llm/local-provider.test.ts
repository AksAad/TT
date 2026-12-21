import { expect, it } from "vitest";
import { localProvider } from "./local-provider";

async function command(content: string) {
  const r = await localProvider.chat({ model: localProvider.name, messages: [{ role: "user", content }] });
  return r.message.tool_calls?.[0].function;
}

it("selects read-only account tools and only schedules an explicit time with a zone", async () => {
  expect((await command("How much revenue is exposed?"))?.name).toBe("list_at_risk_accounts");
  expect((await command("Why is Acme at risk?"))?.arguments).toBe(JSON.stringify({ accountName: "Acme" }));
  expect(await command("Don't schedule a call with Acme at 2030-01-01T10:00:00Z")).toBeUndefined();
  expect(await command("Schedule a call with Acme at 10")).toBeUndefined();
  expect((await command("Schedule a call with Acme at 2030-01-01T10:00:00Z"))?.name).toBe("schedule_call");
});
