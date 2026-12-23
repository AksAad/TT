if (!process.env.VERAKIS_TEST_EMAIL || !process.env.VERAKIS_TEST_PASSWORD) throw Error("Set VERAKIS_TEST_EMAIL and VERAKIS_TEST_PASSWORD for a disposable workspace.");
// Run only against an isolated demo API. Creates completed workflow and audit records.
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:4000/api/v1";
let token;
async function api(path,body,method="POST",status=200) {
  const res = await fetch(base+path,{
    headers: {...(token && {Authorization:"Bearer "+token}), ...(body && {"Content-Type":"application/json"})},
    method:body ? method : "GET",body:JSON.stringify(body),
  });
  assert.equal(res.status,status,path+" returned "+res.status);
  return res.json();
}

(async()=>{
  assert.equal(process.env.VERAKIS_DEMO_TEST,"1","Use an isolated demo API");
  token = (await api("/auth/login",{email:process.env.VERAKIS_TEST_EMAIL,password:process.env.VERAKIS_TEST_PASSWORD})).token;
  const accountId = (await api("/accounts?sort=name")).items[0].id;
  await api("/tasks",{accountId,title:"invalid",dueDate:"2027-02-30"},"POST",400);
  const path = "/verakion/workflows";
  const body = {accountId,kind:"renewal",requestId:crypto.randomUUID()};
  const runs = await Promise.all([api(path,body),api(path,body),api(path,body)]);
  assert.equal(new Set(runs.map(r=>r.id)).size,1);
  assert.equal(runs.filter(r=>!r.reused).length,1);
  const id = runs[0].id;
  const tasks = (await api("/tasks?accountId="+accountId)).items.filter(t=>t.workflowId===id);
  assert.equal(tasks.length,2);
  for(const t of tasks) await api("/tasks/"+t.id,{status:"done"},"PATCH");
  assert.equal((await api(path)).items.find(r=>r.id===id).status,"completed");
  assert.equal((await api(path,body)).id,id);
  console.log("Invalid date, concurrent starts, task completion and replay passed");
})().catch(e=>{console.error(e);process.exitCode=1});
