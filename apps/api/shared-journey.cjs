// Disposable PostgreSQL fixture only. No certificate is installed on the OS.
const {Pool}=require("pg");
const {randomBytes,randomUUID}=require("node:crypto");
const {execFileSync,spawn}=require("node:child_process");
const {once}=require("node:events");
const https=require("node:https"),net=require("node:net");
const path=require("node:path"),os=require("node:os"),fs=require("node:fs");
const assert=require("node:assert/strict");
const manage=require("./shared-host.cjs"),backup=require("./shared-backup.cjs");
const {probe}=require("../desktop/workspace-target.cjs");
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const secret=()=>randomBytes(32).toString("hex");
async function run(){
  const url=new URL(process.env.DATABASE_URL);
  assert.ok(process.env.VERAKIS_DEMO_TEST==="1" && ["127.0.0.1","localhost"].includes(url.hostname));
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"verakis-host-"));
  const dbName="qa_"+randomBytes(9).toString("hex"), restored=dbName+"_restore", role=dbName+"_login";
  const admin=new Pool({connectionString:url.href});
  const dbs=[];
  let made=false,server;
  try{
    const key=path.join(root,"key.pem"),cert=path.join(root,"cert.pem");
    execFileSync(process.env.OPENSSL || "openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
      "-subj","/CN=workspace.test","-addext","subjectAltName=DNS:workspace.test","-keyout",key,"-out",cert],{stdio:"ignore",windowsHide:true});
    const ca=fs.readFileSync(cert);
    const pw=secret();
    await admin.query("CREATE ROLE "+role+" LOGIN PASSWORD '"+pw+"'");made=true;
    for (const name of [dbName,restored]){await admin.query("CREATE DATABASE "+name);dbs.push(name)}
    url.pathname="/"+dbName;
    const manager={DATABASE_URL:url.href,VERAKIS_RUNTIME_ROLE:role,VERAKIS_ORG_NAME:"Synthetic North",
      VERAKIS_ADMIN_NAME:"QA owner",VERAKIS_ADMIN_EMAIL:"owner@example.test",VERAKIS_ADMIN_PASSWORD:secret()};
    const id=await manage("provision",manager);
    await assert.rejects(manage("provision",manager));
    await assert.rejects(manage("migrate",{...manager,WORKSPACE_ID:randomUUID()}));
    const runtime=new URL(url);runtime.username=role;runtime.password=pw;
    const s=net.createServer().listen(0,"127.0.0.1");await once(s,"listening");
    const port=s.address().port;await new Promise(r=>s.close(r));
    const base="https://workspace.test:"+port;
    server=spawn(process.execPath,["dist/index.js"],{cwd:__dirname,env:{...process.env,SHARED_HTTPS:"true",NODE_ENV:"production",
      JWT_SECRET:secret(),ENCRYPTION_KEY:secret(),WORKSPACE_ID:id,DATABASE_URL:runtime.href,API_HOST:"127.0.0.1",
      API_PORT:String(port),TLS_CERT_FILE:cert,TLS_KEY_FILE:key,PUBLIC_API_ORIGIN:base,AI_PROVIDER:"deterministic",
      SCHEDULER_ENABLED:"false",GOOGLE_CLIENT_ID:"",GOOGLE_CLIENT_SECRET:"",DOTENV_CONFIG_PATH:path.join(root,"no-env")},
      stdio:["ignore","ignore","pipe"],windowsHide:true});
    server.stderr.on("data",buf=>console.error(buf.toString().split("\n")[0].slice(0,170)));
    const req=(route,opts={})=>new Promise((resolve,reject)=>{
      const input=opts.body && JSON.stringify(opts.body);
      const r=https.request({hostname:"127.0.0.1",port,servername:"workspace.test",ca:opts.untrusted?undefined:ca,
        method:opts.method || (input?"POST":"GET"),path:route,agent:false,timeout:10000,
        headers:{Host:"workspace.test:"+port,Origin:"verakis://workspace","x-verakis-workspace":id,
        ...(input?{"content-type":"application/json","content-length":Buffer.byteLength(input)}:{}),
        ...(opts.token?{Authorization:"Bearer "+opts.token}:{}),...opts.headers}},res=>{
        const chunks=[];res.on("data",b=>chunks.push(b));res.on("end",()=>resolve(new Response(res.statusCode===204?null:Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));
      });
      r.on("error",reject);r.on("timeout",()=>r.destroy(Error("Timed out")));r.end(input);
    });
    for(let i=0;i<90;i++){
      if(server.exitCode!==null) throw Error("Shared host failed to start");
      if(await req("/health").then(r=>r.ok,()=>false)) break;
      await delay(250);
    }
    await assert.rejects(req("/health",{untrusted:true}));
    const read=url=>req(new URL(url).pathname);
    assert.equal((await probe({base,workspaceId:id},read)).name,"Synthetic North");
    await assert.rejects(probe({base,workspaceId:randomUUID()},read));
    const call=async(route,opts={},expected=200)=>{
      const r=await req("/api/v1"+route,opts);
      assert.equal(r.status,expected,route+" returned "+r.status);
      return r.json();
    };
    await call("/accounts",{headers:{"x-verakis-workspace":randomUUID()}},421);
    await call("/accounts",{headers:{Origin:"https://untrusted.test"}},403);
    const cors=await req("/api/v1/accounts",{method:"OPTIONS",headers:{"Access-Control-Request-Method":"GET","Access-Control-Request-Headers":"authorization,x-verakis-workspace"}});
    assert.equal(cors.headers.get("access-control-allow-origin"),"verakis://workspace");
    assert.match(cors.headers.get("access-control-allow-headers"),/x-verakis-workspace/i);
    const login=async(email,password)=>(await call("/auth/login",{body:{email,password}})).token;
    const owner=await login(manager.VERAKIS_ADMIN_EMAIL,manager.VERAKIS_ADMIN_PASSWORD);
    const member={name:"Test reader",role:"readonly",password:secret(),email:"reader@example.test"};
    const user=await call("/workspace/members",{token:owner,body:member});
    const reader=await login(member.email,member.password);
    const body={content:"name,mrr,nps\nSynthetic Company,1150,70",mapping:["account_name","mrr","nps"]};
    await call("/integrations/csv/upload",{token:owner,body});
    assert.equal((await call("/accounts",{token:reader})).items[0].name,"Synthetic Company");
    await call("/integrations/csv/upload",{token:reader,body},403);
    if(process.env.VERAKIS_SHARED_CLIENT_TEST==="1")
      await require("../desktop/shared-client.test.cjs")(root,ca,{base,workspaceId:id},[
        {email:manager.VERAKIS_ADMIN_EMAIL,password:manager.VERAKIS_ADMIN_PASSWORD},member
      ]);
    await call("/verakion/memory",{token:owner,body:{kind:"fact",key:"private",value:"QA owner"}});
    assert.equal((await call("/verakion/memory",{token:reader})).items.length,0);
    await call("/workspace/members/"+user.id,{token:owner,method:"PATCH",body:{role:"readonly",enabled:false}});
    await call("/accounts",{token:reader},401);
    console.log("TLS trust, identity, CORS, shared account visibility, role checks, private memory and immediate revocation passed");
    const file=path.join(root,"snapshot.vks");
    const cfg={...process.env,...manager,WORKSPACE_ID:id,VERAKIS_BACKUP_PASSWORD:secret()};
    await backup("backup",file,cfg);
    await assert.rejects(backup("restore",file,{...cfg,VERAKIS_RESTORE_DATABASE:dbName}));
    url.pathname="/"+restored;cfg.DATABASE_URL=url.href;cfg.VERAKIS_RESTORE_DATABASE=restored;
    await assert.rejects(backup("restore",file,{...cfg,VERAKIS_BACKUP_PASSWORD:secret()}));
    await backup("restore",file,cfg);
    await manage("migrate",cfg);
    const check=new Pool({connectionString:url.href});
    try{assert.equal((await check.query("SELECT name FROM accounts")).rows[0].name,"Synthetic Company")}
    finally{await check.end()}
    console.log("Encrypted PostgreSQL dump, rejected overwrite, wrong key refusal and clean-target recovery passed");
  }finally{
    if(server && server.exitCode===null){server.kill();await once(server,"exit").catch(()=>{})}
    for(const name of dbs.reverse())await admin.query("DROP DATABASE "+name+" WITH (FORCE)");
    if(made)await admin.query("DROP ROLE "+role);
    await admin.end();
    if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith("verakis-host-"))fs.rmSync(root,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e.name,e.message.slice(0,200));process.exitCode=1});
