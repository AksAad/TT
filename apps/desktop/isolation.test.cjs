// Run only against the installed build. All test records use throwaway profiles.
const { _electron }=require("playwright-core");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {randomUUID}=require("node:crypto");
const assert=require("node:assert/strict");
assert.equal(process.env.VERAKIS_DEMO_TEST,"1");
const build=fs.readFileSync(path.resolve(__dirname,"../../release/latest.txt"),"utf8").trim().replace(/\.zip$/,"");
assert.match(build,/^Verakis-[\d.]+-win32-x64-[a-f\d]{8}$/);
const executablePath=path.join(process.env.LOCALAPPDATA,"Programs","Verakis",build,"Verakis","Verakis.exe");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"verakis-boundaries-"));
const email="owner@example.test";
async function open(name,password,create) {
  const profile=path.join(root,name);
  const app=await _electron.launch({executablePath,args:["--user-data-dir="+profile],timeout:90000});
  try {
    const page=await app.firstWindow();
    await page.waitForURL("verakis://workspace/login",{timeout:160000});
    assert.equal(await app.evaluate(({app})=>app.getPath("userData")),profile);
    const base=await page.evaluate(()=>window.verakisApiBase);
    if(create){
      for(const [field,value] of Object.entries({organization:name,name:"Test owner",email,password,confirm:password}))
        await page.fill("#setup-"+field,value);
      await page.getByRole("button",{name:"Create workspace"}).click();
      await page.waitForURL("verakis://workspace/setup");
    }
    const login=await fetch(base+"/api/v1/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password})});
    assert.equal(login.status,200);
    const {token}=await login.json();
    const api=async(route,body,bearer=token,status)=>{
      const r=await fetch(base+"/api/v1"+route,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+bearer,...(body?{"Content-Type":"application/json"}:{})},body:JSON.stringify(body)});
      assert.ok(status ? r.status===status : r.ok,route+" returned "+r.status);
      return r.json();
    };
    assert.equal((await api("/workspace")).name,name);
    return {app,token,api};
  }catch(e){await app.close();throw e}
}
async function run(){
  const pw=randomUUID();
  let a,b;
  try{
    a=await open("North",pw,true);
    await a.api("/integrations/csv/upload",{content:"name,mrr,nps\nNorth customer,3200,65",mapping:["account_name","mrr","nps"]});
    const id=(await a.api("/accounts?sort=name")).items[0].id;
    await a.api("/verakion/workflows",{accountId:id,kind:"renewal",requestId:randomUUID()});
    await a.api("/verakion/memory",{kind:"fact",key:"North",value:"Only in North"});
    await a.api("/integrations",{connectorId:"hubspot",name:"North CRM",settings:{secrets:{accessToken:randomUUID()}}});
    await a.api("/workspace/members",{name:"Reader",role:"readonly",email:"reader@example.test",password:randomUUID()});
    console.log("First workspace provisioned");
    b=await open("South",randomUUID(),true);
    const routes=["/accounts?sort=name","/verakion/workflows","/verakion/memory","/integrations"];
    for(const route of routes){
      await b.api(route,undefined,a.token,401);
      assert.equal((await b.api(route)).items.length,0);
      assert.equal((await a.api(route)).items.length,1);
    }
    assert.equal((await b.api("/workspace")).members.length,1);
    await b.api("/verakion/workflows",{accountId:id,kind:"renewal",requestId:randomUUID()},undefined,404);
    await a.api("/workspace",undefined,b.token,401);
    console.log("Simultaneous profiles rejected foreign sessions and records");
    await b.app.close();b=null;
    // On Windows the launcher can have a different PID from Electron.
    await a.app.evaluate(({app},expected)=>{
      if(app.getPath("userData")!==expected) throw Error("Unexpected profile");
      setTimeout(()=>process.kill(process.pid,"SIGKILL"),100);
    },path.join(root,"North"));
    // A forced exit has no Playwright close handshake. The next launch must
    // recover the same data directory even if the database survived.
    a=null;
    await new Promise(r=>setTimeout(r,3500));
    a=await open("North",pw,false);
    for(const route of routes) assert.equal((await a.api(route)).items.length,1);
    console.log("Unclean desktop termination and restart recovered all four record sets");
  }finally{
    await Promise.all([a?.app.close(),b?.app.close()]);
    if(path.dirname(root)===path.resolve(os.tmpdir()) && path.basename(root).startsWith("verakis-boundaries-") &&
       !["North","South"].some(n=>fs.existsSync(path.join(root,n,"instance/database/postmaster.pid"))))
      fs.rmSync(root,{recursive:true,maxRetries:4});
  }
}
run().then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1)});
