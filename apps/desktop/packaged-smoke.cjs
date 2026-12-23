if (!process.env.VERAKIS_TEST_EMAIL || !process.env.VERAKIS_TEST_PASSWORD) throw Error("Set VERAKIS_TEST_EMAIL and VERAKIS_TEST_PASSWORD for a disposable workspace.");
// Run only against a seeded demo API with all providers and scheduler disabled.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { _electron } = require("playwright-core");

async function test() {
  assert.equal(process.env.VERAKIS_DEMO_TEST, "1", "Use VERAKIS_DEMO_TEST=1 only with an isolated demo API.");
  const health = await fetch("http://127.0.0.1:4000/health", { signal: AbortSignal.timeout(5000) });
  assert.equal((await health.json()).status, "ok");
  const release = path.resolve(__dirname, "../../release");
  const name = fs.readFileSync(path.join(release, "latest.txt"), "utf8").trim();
  assert.match(name, /^Verakis-\d+\.\d+\.\d+-win32-x64-[a-f0-9]{8}\.zip$/);
  const zip = path.join(release, name);
  const digest = createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
  assert.equal(fs.readFileSync(zip + ".sha256", "utf8").trim(), digest + "  " + name);
  const tar = (...args) => execFileSync(path.join(process.env.SystemRoot, "System32/tar.exe"), args,
    { windowsHide: true, encoding: "utf8" });
  const files = tar("-tf", zip).trim().split(/\r?\n/);
  for (const file of files) {
    assert.match(file, /^Verakis\/[\w./-]*$/);
    assert.doesNotMatch(file, /(?:^|\/)\.|\/node_modules\/|\.map$|\.asar$|\.test\./i);
  }
  assert.ok(files.includes("Verakis/resources/app/desktop/build/Voice.exe"));
  assert.ok(files.includes("Verakis/Verakis.ico"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "verakis-zip-"));
  try {
    tar("-xf", zip, "-C", work);
    const dir = path.join(work, "Verakis");
    const { NtExecutable, NtExecutableResource, Resource, Data } = require("resedit");
    const executable = NtExecutable.from(fs.readFileSync(path.join(dir, "Verakis.exe")));
    const { entries } = NtExecutableResource.from(executable);
    const [info] = Resource.VersionInfo.fromEntries(entries);
    const strings = info.getStringValues({ lang: 1033, codepage: 1200 });
    assert.equal(strings.ProductName, "Verakis");
    assert.equal(strings.OriginalFilename, "Verakis.exe");
    const [group] = Resource.IconGroupEntry.fromEntries(entries);
    const [embedded] = group.getIconItemsFromEntries(entries);
    const [standalone] = Data.IconFile.from(fs.readFileSync(path.join(dir, "Verakis.ico"))).icons;
    const logo = fs.readFileSync(path.join(__dirname, "verakis.png"));
    assert.ok(Buffer.from(embedded.bin).equals(logo) && Buffer.from(standalone.data.bin).equals(logo));
    console.log("Windows product metadata, executable icon and shortcut icon verified.");
    const profile = path.join(work, "profile");
    const prompt = "Which accounts are at risk? " + randomUUID().slice(0, 8);
    for (const restart of [false, true]) {
      const desktop = await _electron.launch({
        executablePath: path.join(dir, "Verakis.exe"),
        args: ["--user-data-dir=" + profile], cwd: dir, timeout: 20000,
      });
      try {
        const page = await desktop.firstWindow({ timeout: 12000 });
        page.setDefaultTimeout(12000);
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        page.on("response", r => {
          if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname);
        });
        const info = await desktop.evaluate(({ app }) => [app.isPackaged, app.getAppPath(), app.getPath("userData")]);
        assert.deepEqual(info, [true, path.join(dir, "resources/app"), profile]);
        await page.fill("#login-email", process.env.VERAKIS_TEST_EMAIL);
        assert.equal(page.url(), "verakis://workspace/login");
        assert.equal(await page.evaluate(() => typeof window.require), "undefined");
        assert.equal(await page.evaluate(() => typeof window.desktopVoice?.start), "function");
        await page.fill("#login-password", process.env.VERAKIS_TEST_PASSWORD);
        if (!restart) {
          // Simulate one disconnected request without interrupting anyone else's API session.
          await page.route("http://127.0.0.1:4000/api/v1/auth/login", route => route.abort("internetdisconnected"), { times: 1 });
          await page.click("button[type=submit]");
          assert.ok((await page.getByRole("alert").innerText()).trim());
          assert.equal(page.url(), "verakis://workspace/login");
        }
        await page.click("button[type=submit]");
        await page.waitForSelector(".local-mode");
        if (restart) {
          await page.fill(".history-search", prompt);
          await page.locator(".conversation-item").filter({ hasText: prompt }).first().click();
        } else {
          const input = page.getByRole("textbox", { name: "Message Verakion" });
          await input.fill(prompt);
          await input.press("Enter");
        }
        await page.waitForSelector(".chat-msg-assistant .chat-md");
        await page.locator(".exec-log-summary").last().click();
        await page.waitForSelector(".exec-log-kv-val");
        assert.match(await page.locator(".exec-log").last().innerText(), /list_at_risk_accounts/);
        if (restart) {
          const approvals = page.getByRole("button", { name: "Approvals", exact: true });
          await approvals.click();
          await page.locator('.tabs button[aria-pressed="true"]').filter({ hasText: "Approvals" }).waitFor();
          await page.getByRole("button", { name: "Log out" }).click();
          await page.waitForSelector("#login-email");
        }
        assert.deepEqual(errors, []);
        console.log(restart ? "Restart, sign-in, persisted history, trace, approvals view and logout passed." :
          "ZIP, packaged runtime, voice bridge, offline alert, sign-in, local risk and trace passed.");
      } finally {
        await desktop.close();
      }
    }
    console.log(name, digest);
  } finally {
    if (path.dirname(work) === path.resolve(os.tmpdir()) && path.basename(work).startsWith("verakis-zip-")) {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

test().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
