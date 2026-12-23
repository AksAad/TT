if (!process.env.VERAKIS_TEST_EMAIL || !process.env.VERAKIS_TEST_PASSWORD) throw Error("Set VERAKIS_TEST_EMAIL and VERAKIS_TEST_PASSWORD for a disposable workspace.");
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
if(process.env.VERAKIS_DEMO_TEST!=="1") throw Error("Use only with a fresh isolated demo API");
const exe = require('electron');
const dir = require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(),'verakis-qa-'));
(async () => {
 const app = await _electron.launch({executablePath:exe, args:['apps/desktop/main.cjs','--user-data-dir='+dir],timeout:16000});
 try {
 const page = await app.firstWindow({timeout:10000});
 page.setDefaultTimeout(5500);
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
{
const field=n=>page.locator('.op-editor [name='+n+']');
const see=async t=>page.getByText(t,{exact:true}).first().waitFor();
const first=async()=>field('account').selectOption({index:1});
await page.fill('textarea','Preserved draft');
await tab('Tasks');await tab('New task');await first();await field('title').fill('Phase two check');await field('date').fill('2027-01-25');await tab('Save task');await see('Task saved');
await page.fill('[aria-label="Search records"]','Phase two check');await see('Phase two check');await snap('tasks');
assert.ok((await page.locator('.operations').innerText()).includes('2027-01-25'));
await tab('Edit');await field('title').fill('Updated test task');await tab('Save task');await see('Task saved');await page.fill('[aria-label="Search records"]','Updated test task');await see('Updated test task');await tab('Delete');await see('Task deleted');
await tab('Workflows');await tab('New workflow');await first();await tab('Start workflow');await page.waitForSelector('article');await snap('runs');
const row=page.locator('.operations article').first();
await row.locator('select').first().selectOption('done');await page.waitForSelector('text=1/2 done');await tab('Cancel remaining tasks');await page.waitForSelector('text=canceled · 1/2 done');
await tab('Memory');await tab('Add memory');await field('key').fill('QA preference');await field('value').fill('Prefer weekly summaries');await tab('Save memory');await see('Memory saved');await see('Prefer weekly summaries');await snap('memory');
await tab('Chat');assert.equal(await page.inputValue('textarea'),'Preserved draft');await page.fill('textarea','What do you remember?');await page.press('textarea','Enter');await page.waitForSelector('.chat-msg-assistant:has-text("Prefer weekly summaries")');await tab('Memory');await tab('Forget');await see("Memory forgotten");
}

{
await route('Segments');const picker=page.locator('[aria-label="Segment"]');
const rows=page.locator('.portfolio tbody tr');
await rows.first().waitFor();const total=await rows.count();assert.ok(total>1);
await snap('segments');
for(const opt of ['Healthy','At risk','Critical','High MRR','Upcoming renewals','Low engagement','Declining usage']) {
 await picker.selectOption(opt);console.log(opt,await rows.count());
}
await picker.selectOption("All accounts");
await page.click('.portfolio summary');await page.getByLabel("min MRR").fill("10000");
await page.getByLabel("Segment name").fill("Portfolio QA");await tab("Save segment");await page.waitForSelector('option:has-text("Portfolio QA")',{state:'attached'});
const saved=await picker.inputValue();await page.reload();await picker.selectOption(saved);
await page.click('.portfolio summary');await page.getByLabel("Segment name").fill("Portfolio QA 2");await tab("Update segment");await page.waitForSelector('option:has-text("Portfolio QA 2")',{state:'attached'});
await tab("Delete segment");await page.waitForSelector('option:has-text("Portfolio QA 2")',{state:'detached'});
await route('Reports');const reports=page.locator('[aria-label="Report"]');await reports.waitFor();
for(let i=0;i<9;i++){await reports.selectOption({index:i});console.log('Report',i,(await page.locator('.portfolio p,.portfolio h3').first().innerText()).slice(0,110));}
await snap('reports');await reports.selectOption({index:3});await page.locator('.portfolio tbody a').first().click();await page.waitForSelector('.acct-name');
await route('Agents');await page.waitForSelector('.crews');assert.equal(await page.locator('.crews .agent-choice').count(),15);
await page.selectOption('[aria-label="Crew"]','Scheduling');await page.click('.crews .agent-choice');await page.waitForSelector('.crews:has-text("schedule_call")');await snap('agents');
await page.getByRole("navigation",{name:"Related work"}).getByRole("link",{name:"Tasks"}).click();await page.waitForSelector('.operations');

}

{
await route('Segments');const target=page.locator('.portfolio tbody td').first().locator('small');await target.dblclick({position:{x:12,y:7}});await page.waitForTimeout(280);await snap('inspect');console.log("selected",await page.evaluate(()=>window.getSelection()?.toString()),errors);
const panel=page.locator('.selection-assistant');await panel.waitFor();const quote=await panel.locator('blockquote').innerText();
console.log("panel",await panel.getAttribute('style'),await page.evaluate(()=>[innerHeight,document.getSelection()?.getRangeAt(0)?.getBoundingClientRect()?.toJSON()]));await page.keyboard.press('Alt+KeyI');await page.waitForTimeout(80);assert.ok(await panel.locator('input').evaluate(el=>document.activeElement===el));await page.keyboard.type("Explain this risk");await page.keyboard.press('Enter');await panel.getByText("Local rules").waitFor();
await panel.locator('input').fill("What should I do next?");await tab('Ask');await panel.getByText(/Risk recovery/).waitFor();
assert.equal(await panel.locator('blockquote').innerText(),quote);await snap('helper');await page.locator('main').evaluate(el=>el.scrollTop=el.scrollHeight);await page.waitForTimeout(300);
const bounds=await panel.boundingBox();assert.ok(bounds.y>=0 && bounds.y+bounds.height<=await page.evaluate(()=>innerHeight));
await page.locator('.topbar').click({position:{x:12,y:10}});await panel.waitFor({state:"hidden"});
await target.dblclick({position:{x:12,y:7}});await panel.waitFor();
await page.keyboard.press("Escape");await panel.waitFor({state:"hidden"});await route('Verakion');await page.fill('textarea','Private editing');await page.locator('textarea').dblclick();await page.waitForTimeout(100);assert.equal(await panel.count(),0);
const palette=()=>page.locator('.app-shell.neutral').evaluate(el=>['--canvas','--accent','--fg','--bg-hover','--border'].map(key=>getComputedStyle(el).getPropertyValue(key)));
await route('Reports');await page.waitForSelector('.portfolio');await snap('neutral');
const sharedPalette=await palette();
await route('Dashboard');assert.deepEqual(await palette(),sharedPalette);await snap('dashboard');

}
 console.log("renderer errors",errors);assert.equal(errors.length,0);
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
