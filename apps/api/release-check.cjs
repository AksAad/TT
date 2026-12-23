// Loaded only from the disposable journey after seeding a new loopback database.
const assert=require("node:assert/strict");
const {randomBytes,randomUUID}=require("node:crypto");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const {createServer}=require("node:net");
const {setTimeout:pause}=require("node:timers/promises");

module.exports=async function releaseCheck(c) {
  const url=new URL(process.env.DATABASE_URL);
  assert.ok(process.env.VERAKIS_DEMO_TEST==="1" && ["127.0.0.1","localhost"].includes(url.hostname));
  assert.match(url.pathname,/^\/verakis_qa_[a-f0-9]{32}$/);
  const socket=createServer().listen(0,"127.0.0.1");
  await once(socket,"listening");
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const origin="http://127.0.0.1:"+port;
  const secret=()=>randomBytes(32).toString("hex");
  const encryption=secret();
  let output="",child,exited;
  const stop=async()=>{
    if(child && child.exitCode===null && child.signalCode===null) child.kill();
    if(exited) await exited;
  };
  async function launch(workspaceId,expectRefusal=false) {
    const env={...process.env,NODE_ENV:"production",WORKSPACE_ID:workspaceId,JWT_SECRET:secret(),
      ENCRYPTION_KEY:encryption,API_HOST:"127.0.0.1",API_PORT:String(port),VERAKIS_MCP_ENDPOINT:"",SCHEDULER_ENABLED:"false"};
    child=spawn(process.execPath,["dist/index.js"],{cwd:__dirname,env,windowsHide:true,stdio:["ignore","pipe","pipe"]});
    exited=once(child,"exit");
    for(const stream of [child.stdout,child.stderr]) stream.on("data",chunk=>{output+=chunk.toString()});
    for(let i=0;i<200;i++) {
      if(child.exitCode!==null) {
        assert.ok(expectRefusal && child.exitCode!==0 && output.includes("does not match this database"),"Unexpected startup failure");
        return;
      }
      if(await fetch(origin+"/health",{signal:AbortSignal.timeout(1000)}).then(r=>r.ok,()=>false)) {
        assert.ok(!expectRefusal,"Foreign workspace accepted");
        return;
      }
      await pause(150);
    }
    throw Error("Release API did not become ready");
  }
  async function request(path,status,token,body,method=body?"POST":"GET") {
    const result=await fetch(origin+"/api/v1"+path,{method,headers:{
      ...(body?{"Content-Type":"application/json"}:{}),...(token?{Authorization:"Bearer "+token}:{})},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(9000)});
    assert.equal(result.status,status,path+" returned "+result.status);
    return result.json();
  }
  try {
    await launch(randomUUID(),true);
    await launch(c.workspaceId);
    const login=await request("/auth/login",200,null,{email:"admin@verakis.io",password:process.env.VERAKIS_TEST_PASSWORD});
    const member={name:"QA analyst",email:"release@example.test",password:secret(),role:"readonly"};
    const user=await request("/workspace/members",200,login.token,member);
    const viewer=await request("/auth/login",200,null,{email:member.email,password:member.password});
    await request("/verakion/goals",403,viewer.token,{});
    await request("/settings",403,viewer.token,{criticalRiskThreshold:95},"PATCH");
    await request("/settings",200,login.token,{outreachRiskThreshold:65,criticalRiskThreshold:85},"PATCH");
    const settings=await request("/settings",200,login.token,{criticalRiskThreshold:90},"PATCH");
    assert.equal(settings.outreachRiskThreshold,65);
    const directory=await request("/mcp/tools",200,viewer.token);
    assert.ok(directory.tools.length>0 && directory.tools.every(t=>t.annotations.readOnlyHint));
    await request("/workspace/members/"+user.id,200,login.token,{role:"readonly",enabled:false},"PATCH");
    await request("/auth/me",401,viewer.token);
    await stop();
    await launch(c.workspaceId);
    await request("/auth/me",401,login.token);
    const renewed=await request("/auth/login",200,null,{email:"admin@verakis.io",password:process.env.VERAKIS_TEST_PASSWORD});
    assert.equal((await request("/settings",200,renewed.token)).criticalRiskThreshold,90);
    await stop();
    for(const value of [member.password,encryption,viewer.token,login.token]) assert.ok(!output.includes(value),"Secret appeared in API logs");
    await assert.rejects(c.pool.query("UPDATE audit_logs SET action=action WHERE id=(SELECT id FROM audit_logs LIMIT 1)"),/immutable/);
    const triggers=await c.pool.query("SELECT tgname FROM pg_trigger WHERE tgrelid='audit_logs'::regclass AND tgenabled='O'");
    assert.ok(triggers.rows.some(t=>t.tgname==="audit_logs_no_truncate"));
    console.log("Production mode on disposable database passed workspace mismatch, viewer limits, disabled user, JWT rotation, log and audit checks");
  } finally {await stop()}
};
