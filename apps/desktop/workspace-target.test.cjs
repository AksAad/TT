const {test}=require("node:test");
const assert=require("node:assert/strict");
const {target,probe}=require("./workspace-target.cjs");
const workspaceId=require("node:crypto").randomUUID();
const base="https://team.example.test";
test("rejects credentials, local addresses, paths and malformed workspace IDs",()=>{
  for(const address of ["https://127.0.0.1","https://localhost","http://team.example.test",base+"/path",base+"?a=b","https://user@team.example.test"])
    assert.throws(()=>target({workspaceId,base:address}));
  assert.throws(()=>target({workspaceId:"x",base}));
});
test("discovery rejects a different organization, unsafe labels and oversized data",async()=>{
  for(const data of [{workspaceId:"other"},{protocol:2},{name:"X\u202e"},{name:"a".repeat(5000)}])
    await assert.rejects(probe({base,workspaceId},async(url,opts)=>{
      assert.equal(url,base+"/workspace/identity");
      assert.equal(opts.redirect,"error");
      assert.equal(opts.credentials,"omit");
      return Response.json({workspaceId,name:"Org",protocol:1,...data});
    }));
});
