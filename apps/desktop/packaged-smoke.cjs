const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { _electron } = require("playwright-core");

async function test() {
  assert.equal(process.env.VERAKIS_DEMO_TEST, "1", "Use VERAKIS_DEMO_TEST=1 only with an isolated demo API.");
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
    assert.match(file, /^Verakis\/[\w.+/-]*$/);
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
    const profile = path.join(work, "test profile");
    const password=randomUUID(), email="owner@example.test";
    console.log("Testing isolated package",work);
    const prompt = "Which accounts are at risk? " + randomUUID().slice(0, 8);
    for (const restart of [false, true]) {
      const desktop = await _electron.launch({
        executablePath: path.join(dir, "Verakis.exe"),
        args: ["--user-data-dir=" + profile], cwd: dir, timeout: 90000,
      });
      try {
        const page = await desktop.firstWindow({ timeout: 90000 });
        page.setDefaultTimeout(18000);
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        page.on("response", r => {
          if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname);
        });
        await page.waitForURL("verakis://workspace/login",{timeout:145000});
        const info = await desktop.evaluate(({ app }) => [app.isPackaged, app.getAppPath(), app.getPath("userData")]);
        assert.deepEqual(info, [true, path.join(dir, "resources/app"), profile]);

        assert.equal(await page.evaluate(()=>typeof window.require),"undefined");
        assert.equal(await page.evaluate(()=>typeof window.desktopVoice?.start),"function");
        const base=await page.evaluate(()=>window.verakisApiBase);
        assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
        assert.equal((await (await fetch(base+"/health")).json()).status,"ok");
        if(!restart){
          await page.fill("#setup-organization","Orchid QA");
          await page.fill("#setup-name","QA Owner");
          await page.fill("#setup-email",email);
          await page.fill("#setup-password",password);
          await page.fill("#setup-confirm",password);
          await page.getByRole("button",{name:"Create workspace"}).click();
          await page.waitForURL("verakis://workspace/setup");
          await page.locator('.setup-guide a[href*="imports"]').click();
          await page.locator("#csv-file").setInputFiles({name:"onboard.csv",mimeType:"text/csv",
            buffer:Buffer.from("name,Revenue,Score\nOrchid Retail,1200,35\nOrchid West,1800,55")});
          await page.getByLabel("Map column 2 Revenue").selectOption("mrr");
          await page.getByLabel("Map column 3 Score").selectOption("nps");
          await page.getByRole("button",{name:"Validate mapping"}).click();
          await page.getByRole("button",{name:"Import customers"}).click();
          await page.getByText(/2 account rows saved/).waitFor();
          await page.getByRole("link",{name:"View accounts"}).click();
          await page.getByText("Orchid Retail",{exact:true}).first().waitFor();
          await page.getByRole("link",{name:"Agents",exact:true}).first().click();
          await page.getByRole("button",{name:"Permissions",exact:true}).click();
          await page.locator(".permission-row").first().waitFor();
          assert.equal(await page.locator(".permission-row").count(),15);
          const toggle=page.locator(".permission-row button").first();
          await toggle.click();
          await page.locator(".permission-row").first().getByText("Paused",{exact:true}).waitFor();
          await toggle.click();
          await page.locator(".permission-row").first().getByText("Enabled",{exact:true}).waitFor();
          console.log("New organization, mapped CSV import and agent pause/resume passed.");
          await page.getByRole("link",{name:"Verakion",exact:true}).first().click();
        }else{
          await page.fill("#login-email",email);
          await page.fill("#login-password",password);
          await page.route(base+"/api/v1/auth/login",route=>route.abort("internetdisconnected"), { times:1 });
          await page.click("button[type=submit]");
          await page.getByRole("alert").first().waitFor();
          await page.click("button[type=submit]");
        }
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
          await page.getByRole("link",{name:"Accounts",exact:true}).first().click();
          await page.getByText("Orchid Retail",{exact:true}).first().waitFor();
          await page.getByRole("button", { name: "Log out" }).click();
          await page.waitForSelector("#login-email");
        }
        assert.deepEqual(errors, []);
        console.log(restart ? "Restart, sign-in, persisted history, trace, approvals view and logout passed." :
          "ZIP, packaged runtime, voice bridge, offline alert, sign-in, local risk and trace passed.");
      } finally {
        await desktop.close();
        assert.ok(!fs.existsSync(path.join(profile,"instance/database/postmaster.pid")), "PostgreSQL must stop on exit");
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
