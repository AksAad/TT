// Run only against a dedicated, seeded test API with live providers disabled.
// Use an isolated profile and leave customer data and existing sessions untouched.
const assert = require("node:assert/strict");
const path = require("node:path");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { _electron } = require("playwright-core");

async function smoke() {
  const { VERAKIS_TEST_EMAIL: email, VERAKIS_TEST_PASSWORD: password } = process.env;
  assert.ok(email && password, "Provide a dedicated seeded account in VERAKIS_TEST_EMAIL and VERAKIS_TEST_PASSWORD.");
  const health = await fetch("http://127.0.0.1:4000/health");
  assert.equal((await health.json()).status, "ok");
  const profile = await mkdtemp(path.join(tmpdir(), "verakis-smoke-"));
  let desktop;
  try {
    desktop = await _electron.launch({
      executablePath: require("electron"),
      args: [path.join(__dirname, "main.cjs"), "--user-data-dir=" + profile],
    });
    const page = await desktop.firstWindow();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    page.on("response", response => {
      if (response.status() >= 400) errors.push(response.status() + " " + new URL(response.url()).pathname);
    });
    page.setDefaultTimeout(10000);
    await page.fill("#login-email", email);
    await page.fill("#login-password", password);
    await page.click("button[type=submit]");
    await page.waitForSelector(".local-mode");
    assert.equal(page.url(), "verakis://workspace/");
    assert.equal(await page.evaluate(() => typeof window.require), "undefined");
    const windowHandle = await desktop.browserWindow(page);
    await windowHandle.evaluate(win => win.setSize(960, 640));
    await page.waitForFunction(() => innerWidth <= 960);
    const input = page.getByRole("textbox", { name: "Message Verakion" });
    assert.ok(await input.evaluate(t => t.getBoundingClientRect().bottom <= innerHeight));
    await page.click(".brief-disclosure summary");
    await page.waitForSelector(".brief-content .chat-md");
    await page.click(".brief-disclosure summary");
    await windowHandle.evaluate(win => win.setSize(1320, 850));
    await page.waitForFunction(() => innerWidth > 1100);
    await page.locator(".suggestion").first().click();
    await input.press("Enter");
    await page.waitForSelector(".chat-msg-assistant .chat-md");
    await page.click(".exec-log-summary");
    await page.waitForSelector(".exec-log-kv-val");
    assert.match(await page.locator(".exec-log").innerText(), /list_at_risk_accounts/);
    await page.click(".conversation-sidebar-new");
    await page.fill(".history-search", "Which accounts");
    await page.locator(".conversation-item").first().click();
    await page.waitForSelector(".chat-msg-assistant .chat-md");
    for (const name of ["Activity", "Approvals", "Tools", "Chat"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await page.waitForSelector('.tabs button[aria-pressed="true"]');
    }
    for (const name of ["Dashboard", "Accounts", "Segments", "Agents", "Reports", "Integrations", "Audit", "Settings", "Verakion"]) {
      const link = page.getByRole("link", { name, exact: true });
      await link.click();
      assert.equal(await link.getAttribute("aria-current"), "page");
      await page.waitForSelector("main > *");
    }
    await page.reload();
    await input.waitFor();
    await page.getByRole("button", { name: "Log out" }).click();
    await page.waitForSelector("#login-email");
    assert.deepEqual(errors, []);
    console.log("Desktop smoke passed. Sign-in, resize, local chat, history, trace, navigation, reload and sign-out.");
  } finally {
    if (desktop) await desktop.close();
    // This directory was created by mkdtemp above and belongs only to this test.
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

smoke().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
