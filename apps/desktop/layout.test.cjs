// Render the built app against a disposable seeded API. No imports or external sends.
const {_electron} = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {VERAKIS_TEST_EMAIL:email,VERAKIS_TEST_PASSWORD:password,VERAKIS_DEMO_TEST:demo}=process.env;
assert.ok(email && password && demo==="1","Use an isolated demo account and disable providers");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"verakis-layout-"));
console.log(dir);
const results=[],errors=[];

function measure() {
  const found = new Set(), scroll = new Set();
  for (const el of document.querySelectorAll("html,body,main,section,header,aside,nav,div,ol,li,article,form,button,label,td,p,h1,h2,h3")) {
    if (!el.clientWidth || !el.getClientRects().length) continue;
    const style=getComputedStyle(el), dw=el.scrollWidth-el.clientWidth, dh=el.scrollHeight-el.clientHeight;
    const name=el.tagName.toLowerCase()+(el.className?"."+el.className.trim().split(/\s+/).join("."):"");
    if (dw>2) {
      if (["auto","scroll"].includes(style.overflowX) && !el.matches("html,body,main")) scroll.add(name);
      else if (style.textOverflow!=="ellipsis" && style.webkitLineClamp==="none") found.add(name+" x"+dw);
    }
    if (dh>4 && ["hidden","clip"].includes(style.overflowY) && style.webkitLineClamp==="none" && style.textOverflow!=="ellipsis") found.add(name+" y"+dh);
  }
  const input=document.querySelector(".verakion-input textarea");
  if (input?.clientHeight && input.getBoundingClientRect().bottom>innerHeight+1) found.add("composer below viewport");
  return {viewport:[innerWidth,innerHeight],found:[...found],scrollers:[...scroll]};
}
(async()=>{
  const app=await _electron.launch({executablePath:require("electron"),args:["apps/desktop/main.cjs","--user-data-dir="+dir],timeout:20000});
  try {
    const page=await app.firstWindow();
    const win=await app.browserWindow(page);
    page.setDefaultTimeout(7500);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("response",r=>{if(r.status()>=400)errors.push(r.status()+" "+new URL(r.url()).pathname)});
    // Render the empty profile form without ever provisioning the seeded database.
    await page.addInitScript(()=>{
      if (location.search==="?layout=first") window.verakisSetupToken=crypto.randomUUID();
    });
    await page.route("**/desktop/setup",route=>route.fulfill({
      status:200,json:{required:true},headers:{"access-control-allow-origin":"verakis://workspace"}
    }));
    const button=name=>page.getByRole("button",{name,exact:true}).first();
    for (const [width,height] of [[960,640],[1380,900]]) {
      await win.evaluate((w,size)=>w.setSize(...size),[width,height]);
      async function check(view) {
        await page.waitForTimeout(165);
        const result={width,view,...await page.evaluate(measure)};
        results.push(result);
        if(result.found.length || process.env.VERAKIS_LAYOUT_CAPTURE==="1") {
          if(result.found.length) console.log(width,view,result.found);
          await page.screenshot({path:path.join(dir,width+"-"+view.replace(/\W/g,"-")+".png")});
        }
      }
      const route=async name=>{await page.locator("nav.nav").getByRole("link",{name,exact:true}).click();await check(name)};
      const sections=async (selector,prefix)=>{
        const items=page.locator(selector);
        const labels=await items.allTextContents();
        assert.ok(labels.length,prefix+" missing tabs");
        for (let i=0;i<labels.length;i++){await items.nth(i).click();await check(prefix+"-"+labels[i]);}
      };
      const options=async (name,count)=>{
        const select=page.getByLabel(name,{exact:true});
        await select.waitFor();
        for(let i=0;i<count;i++){
          await select.selectOption({index:i});
          await check(name+"-"+i);
        }
      };
      await page.goto("verakis://workspace/login?layout=first");
      await page.waitForSelector("#setup-organization");
      await check("First-run-form");
      await page.goto("verakis://workspace/login");
      await page.locator("#login-email").waitFor();
      await check("Login");
      await page.fill("#login-email",email);
      await page.fill("#login-password",password);
      await button("Sign in").click();
      await page.waitForSelector(".portfolio-line");
      await check("Chat");
      await button("Collapse sidebar").click();
      await page.waitForTimeout(260);
      await check("Sidebar-collapsed");
      await button("Expand sidebar").click();
      await page.waitForTimeout(260);
      await page.locator(".brief-disclosure summary").click();
      await check("Briefing");
      await page.locator(".brief-disclosure summary").click();
      const views=page.locator('[aria-label="Verakion views"] button');
      for (const label of await views.allTextContents()){
        await button(label).click();
        await check("Verakion-"+label);
        const editor={Tasks:"New task",Workflows:"New workflow",Memory:"Add memory"}[label];
        if (editor) {await button(editor).click();await check(label+"-editor");}
      }
      await route("Dashboard");
      await page.locator(".intel-bands button").first().click();
      await page.locator(".briefing-head").first().click();
      await check("Dashboard-details");
      await route("Accounts");
      await sections('[aria-label="Risk category filter"] button',"Risk");
      await page.locator('[aria-label="Risk category filter"] button').first().click();
      await page.locator("td").filter({hasText:"Acme Robotics"}).first().click();
      await page.waitForSelector(".intel-disclosure");
      await check("Account");
      for (const action of ["Schedule call","Create task"]){
        await button(action).click();await page.waitForSelector(".modal");
        await check(action);await page.locator(".modal").getByRole("button",{name:"Cancel"}).click();
      }
      await page.locator(".panel").filter({has:page.getByRole("heading",{name:"Audit trail"})}).last()
        .getByRole("button",{name:"Show",exact:true}).click();
      await check("Account-audit");
      for(const selector of ["Health drivers","Stakeholders and owner","Communication and meetings"]){
        await page.locator("summary").filter({hasText:selector}).first().click();await check(selector);
      }
      await page.locator(".intel-preview button").click();
      await page.waitForFunction(()=>document.activeElement?.id==="account-log-heading");
      await check("Logs");
      await route("Segments"); await options("Segment",7);
      await page.locator(".portfolio summary").first().click();await check("Segment-editor");
      await sections('[aria-label="Segment dimension"] button',"Dimension");
      await route("Reports");await options("Report",9);
      await route("Agents");
      await page.waitForSelector(".agent-choice");
      const agents=page.locator(".agent-choice");
      assert.equal(await agents.count(),15);
      for(let i=0;i<15;i++){await agents.nth(i).click();await check("Agent-"+i);}
      await sections('[aria-label="Agent sections"] button',"Agents");
      await route("Integrations");
      const connect=page.locator(".connector-card button");
      await connect.first().waitFor();
      for(let i=0;i<await connect.count();i++){
        await connect.nth(i).click();await check("Connector-"+i);await button("Cancel").click();
      }
      await sections('[aria-label="Integration sources"] button',"Integration");
      await page.locator("#csv-file").setInputFiles({name:"layout.csv",mimeType:"text/csv",buffer:Buffer.from("name,mrr,industry\nLayout Fixture,1200,Services")});
      await button("Validate mapping").waitFor();await check("Import-preview");
      await route("Audit");
      await button("Details").click();await check("Audit-details");
      await route("Settings");
      await page.getByRole("link",{name:"Workspace setup"}).click();
      await page.waitForSelector(".setup-guide");await check("Setup");
      await route("Settings");
      await sections(".settings-nav button","Settings");
      await page.goto("verakis://workspace/inbox");
      await page.waitForSelector('[role="tab"]');await sections('[role="tab"]',"Inbox");
      await button("Log out").click();
      console.log(width,results.filter(r=>r.width===width).length,"views");
    }
    assert.deepEqual(errors,[]);
    assert.equal(results.filter(r=>r.found.length).length,0,"Uncontained overflow. Review "+dir);
  } finally {
    fs.writeFileSync(path.join(dir,"results.json"),JSON.stringify({errors,results},null,2));
    await app.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
