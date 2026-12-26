const {app, utilityProcess} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const {randomBytes} = require("node:crypto");
const {execFile} = require("node:child_process");
const net = require("node:net");
const {once} = require("node:events");

const random = () => randomBytes(32).toString("hex");
const local = "127.0.0.1";
async function available(preferred = 0) {
  const socket = net.createServer();
  socket.listen(preferred, local);
  try { await once(socket,"listening"); }
  catch (error) {
    if (preferred && error.code==="EADDRINUSE") return available();
    throw error;
  }
  const port = socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  return port;
}

module.exports = function standalone() {
  const root = path.join(app.getPath("userData"),"instance");
  const data = path.join(root,"database");
  const vault = path.join(root,"keys.bin");
  const service = path.join(__dirname,"../service/worker.cjs");
  const env = {};
  for (const key of ["SystemRoot","WINDIR","TEMP","TMP","LOCALAPPDATA","APPDATA","USERPROFILE","COMSPEC","SystemDrive"])
    if (process.env[key]) env[key] = process.env[key];
  env.PATH = path.join(process.resourcesPath,"postgres/bin")+";"+path.join(process.env.SystemRoot,"System32");
  env.DOTENV_CONFIG_PATH = "NUL";
  const setupToken=random();
  let worker, started=false, stopping=false, activePort;
  const pg = (name,args,input) => new Promise((resolve,reject)=>{
    const child = execFile(path.join(process.resourcesPath,"postgres/bin",name+".exe"), args, {
      cwd:root,env,windowsHide:true,timeout:90000,
    },(error,stdout,stderr)=>{
      if (!error) return resolve(stdout);
      // Do not expose connection strings or process arguments in UI errors.
      fs.appendFileSync(path.join(root,"startup.log"),name+" "+error.code+" "+stderr.slice(-700)+"\n");
      reject(new Error(name+" failed ("+error.code+"). Check "+root));
    });
    child.stdin.on("error",()=>{});
    child.stdin.end(input);
  });
  // postgres inherits pg_ctl handles on Windows. Do not wait on pipes inherited
  // by the long-running server or startup blocks until that server exits.
  const control = (...args)=>new Promise((resolve,reject)=>{
    const child=require("node:child_process").spawn(path.join(process.resourcesPath,"postgres/bin/pg_ctl.exe"),
      ["-D",data,"-w","-t","60",...args],{cwd:root,env,windowsHide:true,stdio:"ignore"});
    child.once("error",reject);
    child.once("exit",code=>code===0?resolve():reject(Error("Database "+args[0]+" failed. Check "+root)));
  });
  function protect(action, input){
    const result=require("node:child_process").spawnSync(path.join(__dirname,"build/Vault.exe"),[action],
      {windowsHide:true,input,env,timeout:15000});
    if(result.status!==0 || !result.stdout?.length) throw Error("Cannot access workspace keys. Use the original Windows account.");
    return result.stdout;
  }
  const save = keys=>{
    fs.writeFileSync(vault+".new",protect("protect",JSON.stringify(keys)));
    fs.renameSync(vault+".new",vault);
  };
  const readKeys=()=>JSON.parse(protect("open",fs.readFileSync(vault)).toString());
  async function closeOrphan(){
    if(fs.existsSync(path.join(data,"postmaster.pid"))){
      const alive=await control("status").then(()=>true,()=>false);
      if(alive) await control("stop","-m","fast");
    }
  }
  async function start() {
    stopping=false;
    fs.mkdirSync(root,{recursive:true});
    if(!fs.existsSync(vault)){
      if(fs.existsSync(data)) throw Error("Missing workspace keys. Restore the matching backup.");
      save({owner:random(),runtime:random(),jwt:random(),encryption:random()});
    }
    const keys=readKeys();
    if(!fs.existsSync(path.join(data,"PG_VERSION"))){
      if(keys.workspace || fs.existsSync(data)) throw Error("Database incomplete. Restore the matching backup.");
      const staging=path.join(root,"new-"+random().slice(0,8));
      const pipe="\\\\.\\pipe\\verakis-"+random();
      const server=net.createServer(socket=>socket.end(keys.owner+"\n"));
      server.listen(pipe);
      await once(server,"listening");
      try {
        await pg("initdb",["-D",staging,"-U","postgres","--auth=scram-sha-256","--pwfile="+pipe,"--encoding=UTF8","--locale=C"]);
      } finally { server.close(); }
      fs.renameSync(staging,data);
    }
    if(fs.readFileSync(path.join(data,"PG_VERSION"),"utf8").trim()!=="18") throw Error("Database upgrade required.");
    // Recover a surviving server after an interrupted desktop session. Only
    // operate on this profile's cluster via its own data directory.
    await closeOrphan();
    let dbPort=await available();
    while(dbPort===activePort) dbPort=await available();
    await control("start","-l",path.join(root,"postgres.log"),"-o","-h "+local+" -p "+dbPort);
    started=true;
    const apiPort=activePort || await available(keys.apiPort);
    worker=utilityProcess.fork(service,[],{env,cwd:root,stdio:"pipe",serviceName:"Verakis workspace"});
    worker.stdout.resume();
    worker.stderr.on("data",chunk=>{
      const kind=String(chunk).match(/(?:\w+Error|MODULE_NOT_FOUND|ERR_\w+)/)?.[0];
      if(kind) fs.appendFileSync(path.join(root,"startup.log"),kind+"\n");
    });
    const result=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("Workspace service timed out.")),60000);
      worker.once("exit",code=>{
        clearTimeout(timer);
        if(!stopping) reject(Error("Workspace service stopped ("+code+")."));
      });
      worker.once("message",message=>{
        clearTimeout(timer);
        if(message.ready) resolve(message);
        else reject(Error("Workspace service failed ("+message.failure+")."));
      });
      worker.postMessage({keys,dbPort,apiPort,setupToken});
    });
    const current=worker;
    worker.on("exit",()=>{if(current===worker && !stopping) app.quit()});
    activePort=apiPort;
    save({...keys,workspace:result.workspace,apiPort});
    return {base:"http://"+local+":"+apiPort,setupToken};
  }
  async function stop(){
    stopping=true;
    if(worker?.pid){
      await new Promise(resolve=>{
        const timer=setTimeout(()=>{worker.kill();resolve()},5000);
        worker.once("exit",()=>{clearTimeout(timer);resolve()});
        worker.postMessage("stop");
      });
    }
    worker=null;
    if(started) await control("stop","-m","fast");
    started=false;
  }
  return require("./backup.cjs").coordinator({root,protect,readKeys,start,stop,closeOrphan});
};
