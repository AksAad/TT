if (!process.env.VERAKIS_TEST_EMAIL || !process.env.VERAKIS_TEST_PASSWORD) throw Error("Set VERAKIS_TEST_EMAIL and VERAKIS_TEST_PASSWORD for a disposable workspace.");
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
if(process.env.VERAKIS_DEMO_TEST!=="1") throw Error("Only run with the isolated demo API and providers disabled");
const exe = require('electron');
const dir = require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(),'verakis-goals-'));
console.log(dir);
(async () => {
 const app = await _electron.launch({executablePath:exe, args:['apps/desktop/main.cjs','--user-data-dir='+dir],timeout:16000});
 try {
 const page = await app.firstWindow({timeout:10000});
 page.setDefaultTimeout(9000);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if (m.type()==='error') errors.push(m.text().slice(0,250))});
 page.on('response',r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname)});
 await page.waitForTimeout(550);
 console.log(page.url(),(await page.locator('body').innerText()).slice(0,150));
 const snap=async n=>page.screenshot({path:path.join(dir,n+'.png')});
 await snap('login');
 await page.fill('#login-email',process.env.VERAKIS_TEST_EMAIL);await page.fill('#login-password',process.env.VERAKIS_TEST_PASSWORD);await page.click('button[type=submit]');
 await page.waitForTimeout(1000);await snap('desktop');
 await page.waitForSelector('.portfolio-line');
 assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
 const win=await app.browserWindow(page);
 await win.evaluate(w=>w.setSize(960,640)); await page.waitForTimeout(500);await snap('small');
 assert.ok(await page.locator('textarea').evaluate(t=>t.getBoundingClientRect().bottom<window.innerHeight));
const tab=async name=>page.getByRole("button",{name,exact:true}).first().click();const route=async name=>page.getByRole("link",{name,exact:true}).click();

await tab("Goals");await page.waitForSelector('select[name=account] option:nth-child(2)',{state:'attached'});
await page.selectOption('select[name=account]',{index:1});await tab("Start goal");
await page.locator("article").filter({has:page.locator(".goal-steps")}).getByText("completed · 4/4").first().waitFor();
await snap("goal");await tab("Tools");await page.getByText("11 MCP tools").waitFor();await snap("tool");
await route("Agents");await page.getByText("10 crews · 15 agents").waitFor();await snap("crew");
assert.equal(await page.locator(".crews .agent-choice").count(),15);
await tab("Delegations");await snap("delegations");
await tab("Recent runs");await snap("runs");
await tab("Background agents");
const pick=page.getByLabel("Save playbook account");
const launch=pick.locator("xpath=ancestor::tr").getByRole("button",{name:"Run now"});
assert.ok(await launch.isDisabled());
await pick.selectOption({label:"Acme Robotics"});
const after=page.waitForResponse(r=>r.url().endsWith("/agents/save-playbook/run"));
await launch.click();
assert.equal((await (await after).json()).status,"succeeded");
await tab("Crews");
await page.getByRole("link",{name:"Goals",exact:true}).first().click();await page.waitForSelector("select[name=account]");
console.log("All 15 listed, goals and tools reopened");

await route("Dashboard");
await page.getByText("Portfolio health",{exact:true}).waitFor();
await page.locator(".intel-bands button").first().click();
await page.locator("#portfolio-members").waitFor();
await snap("bands");
assert.equal(await page.locator("progress,[role=progressbar]").count(),0);
assert.equal(await page.getByText(/Health weights/).count(),0);
const briefing=page.locator(".briefing-row").first();
await briefing.locator(".row-actions").hover();
const background=()=>briefing.evaluate(async e=>{
 await Promise.all(e.getAnimations().map(animation=>animation.finished));
 return getComputedStyle(e).backgroundColor;
});
const tint=await background();
await briefing.locator(".briefing-head").hover();
assert.equal(await background(),tint);
await route("Settings");await page.getByText("Administrator · You").waitFor();await snap("organization");
await tab("Health weights");
assert.ok(await page.getByRole("button",{name:/Save weights · 100/}).isEnabled());
await snap("health");
await route("Accounts");await page.locator("td").filter({hasText:"Acme Robotics"}).first().click();
const open=async text=>page.locator("summary").filter({hasText:text}).first().click();
await open("Health drivers");await page.waitForSelector(".intel-factor");await snap("healthDetail");
await open("Stakeholders and owner");
await page.locator(".intel-contact.op-editor").scrollIntoViewIfNeeded();
await snap("stakeholders");
// Only add a persistent fixture when explicitly testing on a throwaway database.
if(process.env.VERAKIS_TEST_CREATE_CONTACT==="1") {
const contact="testing-"+Date.now()+"@example.test";
await page.fill('.intelligence input[name=name]',"QA Contact");
await page.fill('.intelligence input[name=email]',contact);await tab("Save contact");
const row=page.locator(".intelligence .op-row").filter({hasText:contact});
await row.getByRole("button",{name:"Suppress outreach"}).click();
await row.getByText("Do not contact").waitFor();
}
for(const id of ["scheduled-calls-heading","account-signals-heading"]){
 const section=page.locator('section[aria-labelledby="'+id+'"]');
 await section.evaluate(el=>el.scrollIntoView({block:"start"}));await page.waitForTimeout(350);
 await snap(id);
 for(const td of await section.locator('tbody td:first-child').all()) assert.ok((await td.innerText()).trim());
}
await page.locator(".intel-preview button").click();
await page.waitForFunction(()=>document.activeElement?.id==="account-log-heading");
await page.waitForFunction(()=>{
 const rect=document.getElementById("account-log-heading").getBoundingClientRect();
 return rect.top>=0 && rect.bottom<window.innerHeight;
});
await snap("logs");
assert.equal(await page.locator("progress,[role=progressbar]").count(),0);
await open("Communication and meetings");await page.getByText(/Google credentials are not configured/).waitFor();
assert.ok(await page.getByRole('button',{name:'Sync Gmail'}).isDisabled());await snap("comms");
console.log("Health, stakeholders, timeline and disconnected mail controls passed",dir);
 console.log("renderer errors",errors);assert.equal(errors.length,0);
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
