if (!process.env.VERAKIS_TEST_EMAIL || !process.env.VERAKIS_TEST_PASSWORD) throw Error("Set VERAKIS_TEST_EMAIL and VERAKIS_TEST_PASSWORD for a disposable workspace.");
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
if (process.env.VERAKIS_DEMO_TEST !== "1" || process.platform !== "win32") throw Error("Windows demo API only");
const {execFileSync} = require("node:child_process");
const sample = execFileSync(path.join(__dirname,"build/Voice.exe"),["test"],{encoding:"utf8",windowsHide:true});
assert.match(sample,/^final .+/m);
const exe = require('electron');
(async () => {
 const app = await _electron.launch({executablePath:exe, args:['apps/desktop/main.cjs','--user-data-dir='+require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(),'verakis-voice-'))],timeout:16000});
 try {
 const page = await app.firstWindow({timeout:10000});
 page.setDefaultTimeout(5500);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if (m.type()==='error') errors.push(m.text().slice(0,250))});
 page.on('response',r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname)});
 await page.waitForTimeout(550);

 await page.fill('#login-email',process.env.VERAKIS_TEST_EMAIL);await page.fill('#login-password',process.env.VERAKIS_TEST_PASSWORD);await page.click('button[type=submit]');
 await page.waitForTimeout(1000);
 await page.waitForSelector('.portfolio-line');
 assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
 const win=await app.browserWindow(page);
 await win.evaluate(w=>w.setSize(960,640)); await page.waitForTimeout(500);
 assert.ok(await page.locator('textarea').evaluate(t=>t.getBoundingClientRect().bottom<window.innerHeight));
const tab=async name=>page.getByRole("button",{name,exact:true}).first().click();const route=async name=>page.getByRole("link",{name,exact:true}).click();
await app.evaluate(({dialog,BrowserWindow})=>{BrowserWindow.getAllWindows()[0].focus();dialog.showMessageBox=async()=>({response:1})});
await tab('Start dictation');await page.waitForSelector('text=/Microphone access denied/');await tab('Dismiss');
await app.evaluate(({dialog,BrowserWindow})=>{dialog.showMessageBox=async()=>{const w=BrowserWindow.getAllWindows()[0];setTimeout(()=>{w.webContents.send('voice:event','ready','');w.webContents.send('voice:event','partial','example');w.webContents.send('voice:event','final','Which accounts are at risk');},50);return new Promise(()=>{})}});
await tab('Start dictation');await page.waitForTimeout(300);await tab('Stop dictation');assert.equal(await page.inputValue('textarea'),'Which accounts are at risk');
await page.fill('textarea','Which accounts are at risk?');await page.press('textarea','Enter');await tab('Listen');await page.waitForSelector('text=Reading aloud');await tab('Stop playback');await page.waitForSelector('text=Listen'); console.log("renderer errors",errors);assert.equal(errors.length,0);
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
