const fs = require("node:fs");
const path = require("node:path");
const {isIP} = require("node:net");
const {randomUUID} = require("node:crypto");

function target(input) {
  if (typeof input?.base !== "string" || input.base.length > 300 ||
      !/^https:\/\/[^/?#\\@\s]+\/?$/i.test(input.base)) throw Error("Enter an HTTPS server address without a path or credentials.");
  const url=new URL(input.base);
  if (!url.hostname || url.port==="0" || url.hostname==="localhost" || isIP(url.hostname)===4 && url.hostname.startsWith("127."))
    throw Error("Use the organization's HTTPS hostname.");
  if (typeof input.workspaceId!=="string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.workspaceId))
    throw Error("Enter the workspace ID supplied by your administrator.");
  return {base:url.origin,workspaceId:input.workspaceId.toLowerCase()};
}
function loadTarget(profile) {
  const file=path.join(profile,"workspace.json");
  return fs.existsSync(file) ? target(JSON.parse(fs.readFileSync(file,"utf8"))) : null;
}
function saveTarget(profile,config) {
  const file=path.join(profile,"workspace.json");
  if(!config) { fs.rmSync(file,{force:true});return; }
  const temp=file+"."+randomUUID();
  fs.writeFileSync(temp,JSON.stringify(target(config)),{flag:"wx"});
  fs.renameSync(temp,file);
}
async function probe(input,request) {
  const config=target(input);
  const response=await request(config.base+"/workspace/identity",{
    method:"GET",redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(10000)
  });
  if (!response.ok || response.redirected || !response.body) throw Error("The server did not return a workspace.");
  const chunks=[];
  let size=0;
  for await (const bytes of response.body) {
    size+=bytes.length;
    if(size>4096) throw Error("Invalid server response.");
    chunks.push(bytes);
  }
  const body=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if(body.workspaceId!==config.workspaceId || body.protocol!==1 || typeof body.name!=="string" ||
     !body.name.trim() || body.name.length>120 || /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(body.name))
    throw Error("Workspace identity mismatch.");
  return {...config,name:body.name};
}
module.exports={target,loadTarget,saveTarget,probe};
