// Exercise real native services and DPAPI. Only file selection dialogs are simulated.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {execFileSync}=require("node:child_process");
const {randomUUID,createHash}=require("node:crypto");
const {_electron}=require("playwright-core");
const assert=require("node:assert/strict");
assert.equal(process.env.VERAKIS_DEMO_TEST,"1");
const release=path.resolve(__dirname,"../../release");
const name=fs.readFileSync(path.join(release,"latest.txt"),"utf8").trim();
assert.match(name,/^Verakis-[\d.]+-win32-x64-[a-f0-9]{8}\.zip$/);
const zip=path.join(release,name);
assert.equal(createHash("sha256").update(fs.readFileSync(zip)).digest("hex"),fs.readFileSync(zip+".sha256","utf8").split(" ")[0]);
const root=fs.mkdtempSync(path.join(os.tmpdir(),"verakis-recovery-test-"));
const file=path.join(root,"portable.vkb"),pass=randomUUID(),password=randomUUID(),email="owner@example.test";
let app,page,api;
async function open(label) {
  const profile=path.join(root,label);
  app=await _electron.launch({executablePath:path.join(root,"Verakis","Verakis.exe"),args:["--user-data-dir="+profile],timeout:90000});
  assert.equal(await app.evaluate(({app})=>app.getPath("userData")),profile);
  await app.evaluate(({dialog},file)=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath:file});
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
    dialog.showMessageBox=async()=>({response:1});
  },file);
  page=await app.firstWindow();
  await page.waitForURL("verakis://workspace/login",{timeout:160000});
  page.setDefaultTimeout(90000);
  api=await page.evaluate(()=>window.verakisApiBase);
}
async function login() {
  const result=await fetch(api+"/api/v1/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password})});
  assert.equal(result.status,200);return (await result.json()).token;
}
const manage=(action,options)=>page.evaluate(([a,o])=>window.desktopWorkspace.manage(a,o),[action,options]);
const call=async(token,body)=>fetch(api+"/api/v1/workspace",{headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},method:body?"PATCH":"GET",body:JSON.stringify(body)});
async function test(){
  execFileSync(path.join(process.env.SystemRoot,"System32/tar.exe"),["-xf",zip,"-C",root],{windowsHide:true});
  await open("A");
  for(const [key,value] of Object.entries({organization:"Before",name:"Test owner",email,password,confirm:password}))await page.fill("#setup-"+key,value);
  await page.getByRole("button",{name:"Create workspace"}).click();
  await page.waitForURL("verakis://workspace/setup");
  await page.getByRole("link",{name:"Settings",exact:true}).click();
  await page.getByRole("button",{name:"Desktop",exact:true}).click();
  await page.getByText("Workspace backups",{exact:true}).waitFor();
  const token=await login();
  await assert.rejects(manage("backups",{token:randomUUID()}));
  await assert.rejects(manage("recover",{passphrase:pass}));
  assert.ok(await manage("export",{token,passphrase:pass}));
  console.log("Admin-only encrypted export",fs.statSync(file).size);
  assert.ok((await call(token,{name:"After"})).ok);
  await assert.rejects(manage("restore",{token,passphrase:randomUUID()}));
  const data=fs.readFileSync(file);data[data.length-1]^=1;fs.writeFileSync(file,data);
  await assert.rejects(manage("restore",{token,passphrase:pass}));
  data[data.length-1]^=1;fs.writeFileSync(file,data);
  assert.equal((await (await call(token)).json()).name,"After");
  assert.ok(await manage("restore",{token,passphrase:pass}));
  assert.equal((await call(token)).status,401);
  const renewed=await login();
  assert.equal((await (await call(renewed)).json()).name,"Before");
  const snapshot=(await manage("backups",{token:renewed})).automatic[0];
  assert.ok(snapshot);
  assert.ok(await manage("rollback",{token:renewed,name:snapshot}));
  assert.equal((await (await call(await login())).json()).name,"After");
  console.log("Wrong key and corruption rejected, portable restore, token rotation and pre-restore rollback passed");
  await app.close();app=null;
  await open("B");await page.waitForSelector("#setup-organization");
  assert.ok(await manage("recover",{passphrase:pass}));
  assert.equal((await (await call(await login())).json()).name,"Before");
  console.log("Fresh-profile recovery passed");
}
test().catch(e=>{console.error(e.message);process.exitCode=1}).finally(async()=>{
  if(app)await app.close();
  if(!process.exitCode && path.dirname(root)===path.resolve(os.tmpdir()) && path.basename(root).startsWith("verakis-recovery-test-")){
    assert.ok(["A","B"].every(p=>fs.readdirSync(path.join(root,p,"backups")).some(f=>f.endsWith(".vkb"))));
    fs.rmSync(root,{recursive:true,maxRetries:4});
  } else console.log("Diagnostic profile",root);
});
