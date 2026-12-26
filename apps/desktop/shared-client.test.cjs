// Called only by shared-journey using an ephemeral server, disposable profiles and test certificate.
const fs=require("node:fs"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const {createHash,X509Certificate}=require("node:crypto");
const {_electron}=require("playwright-core");
const assert=require("node:assert/strict");
const {saveTarget}=require("./workspace-target.cjs");

module.exports=async function clients(root,ca,config,users){
  assert.equal(process.env.VERAKIS_DEMO_TEST,"1");
  assert.equal(new URL(config.base).hostname,"workspace.test");
  const release=path.resolve(__dirname,"../../release");
  const name=fs.readFileSync(path.join(release,"latest.txt"),"utf8").trim();
  assert.match(name,/^Verakis-[\d.]+-win32-x64-[a-f0-9]{8}\.zip$/);
  const zip=path.join(release,name);
  assert.equal(createHash("sha256").update(fs.readFileSync(zip)).digest("hex"),fs.readFileSync(zip+".sha256","utf8").split(" ")[0]);
  execFileSync(path.join(process.env.SystemRoot,"System32/tar.exe"),["-xf",zip,"-C",root],{windowsHide:true});
  const apps=[];
  // Test-process trust for this one ephemeral public key. Leave OS trust unchanged.
  const pin=createHash("sha256").update(new X509Certificate(ca).publicKey.export({type:"spki",format:"der"})).digest("base64");
  try {
    for(const user of users){
      const profile=path.join(root,"profile-"+apps.length);
      fs.mkdirSync(profile);
      saveTarget(profile,config);
      const app=await _electron.launch({executablePath:path.join(root,"Verakis","Verakis.exe"),
        args:["--user-data-dir="+profile,"--host-resolver-rules=MAP workspace.test 127.0.0.1","--no-proxy-server","--ignore-certificate-errors-spki-list="+pin]});
      apps.push(app);
      const page=await app.firstWindow();
      await page.waitForURL("verakis://workspace/login");
      await page.locator("#login-email, [role=alert]").first().waitFor();
      assert.equal(await page.locator("[role=alert]").count(),0,"Shared identity verification failed");
      page.on("requestfailed",r=>console.error(new URL(r.url()).pathname,r.failure()?.errorText));
      await page.fill("#login-email",user.email);
      await page.fill("#login-password",user.password);
      await page.getByRole("button",{name:"Sign in",exact:true}).click();
      await page.getByRole("link",{name:"Accounts",exact:true}).first().click();
      await page.getByText("Synthetic Company",{exact:true}).first().waitFor();
      assert.equal(fs.existsSync(path.join(profile,"instance")),false);
    }
    console.log("Two packaged clients verified identity, signed in independently and displayed the shared account without local databases");
  }finally{await Promise.all(apps.map(app=>app.close()))}
};
