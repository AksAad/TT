// Dedicated database operator tool. No UI, API role or stored connection string.
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {spawn}=require("node:child_process");
const {pipeline}=require("node:stream/promises");
const {Writable}=require("node:stream");
const {promisify}=require("node:util");
const {Pool}=require("pg");
const assert=require("node:assert/strict");
const magic=Buffer.from("VKS01");
const headerSize=5+36+16+12;

async function manage(action,file,env=process.env) {
  const db=require("./dist/shared-database").sharedDatabase(env.DATABASE_URL);
  const expected=env.WORKSPACE_ID;
  const password=env.VERAKIS_BACKUP_PASSWORD;
  const restoring=action==="restore";
  assert.ok(restoring || action==="backup");
  assert.ok(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(expected));
  assert.ok(password?.trim().length>=20 && Buffer.byteLength(password)<=1024);
  assert.ok(path.isAbsolute(file) && file.endsWith(".vks") && path.isAbsolute(env.PG_BIN));
  const local=["localhost","127.0.0.1","[::1]"].includes(db.hostname);
  const opts={PATH:[env.PG_BIN,env.PG_LIBRARY_DIR].filter(Boolean).join(path.delimiter),
    PGHOST:db.hostname.replace(/^\[|\]$/g,""),PGPORT:db.port||"5432",PGUSER:decodeURIComponent(db.username),
    PGPASSWORD:decodeURIComponent(db.password),PGDATABASE:db.pathname.slice(1),PGCONNECT_TIMEOUT:"10",
    PGSSLMODE:local ? db.searchParams.get("sslmode")||"prefer" : "verify-full"};
  for(const key of ["SystemRoot","WINDIR","TEMP","TMP","HOME","USERPROFILE","APPDATA","LANG"])
    if(env[key]) opts[key]=env[key];
  if(db.searchParams.has("sslrootcert")) opts.PGSSLROOTCERT=db.searchParams.get("sslrootcert");
  function tool(name,args) {
    const child=spawn(path.join(env.PG_BIN,name+(process.platform==="win32"?".exe":"")),args,{
      windowsHide:true,env:opts,stdio:restoring?["pipe","ignore","inherit"]:["ignore","pipe","inherit"]
    });
    const done=new Promise((resolve,reject)=>{
      child.once("error",reject);
      child.once("close",code=>code===0?resolve():reject(Error(name+" failed ("+code+")")));
    });
    return {child,done};
  }
  const pool=new Pool({connectionString:env.DATABASE_URL,connectionTimeoutMillis:8000});
  const identity=async()=>assert.ok((await pool.query("SELECT id FROM workspace_identity")).rows[0]?.id===expected);
  const derive=salt=>promisify(crypto.scrypt)(password,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024});
  try {
    if(!restoring) {
      await identity();
      const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12);
      const header=Buffer.concat([magic,Buffer.from(expected),salt,iv]);
      const encrypt=crypto.createCipheriv("aes-256-gcm",await derive(salt),iv);
      encrypt.setAAD(header);
      const tmp=file+"."+crypto.randomUUID()+".partial";
      fs.writeFileSync(tmp,header,{flag:"wx",mode:0o600});
      try {
        const {child,done}=tool("pg_dump",["--format=custom","--no-acl","--no-owner","--no-password"]);
        await Promise.all([done,pipeline(child.stdout,encrypt,fs.createWriteStream(tmp,{flags:"a"}))]);
        fs.appendFileSync(tmp,encrypt.getAuthTag(),{flush:true});
        fs.copyFileSync(tmp,file,fs.constants.COPYFILE_EXCL);
      }finally{fs.rmSync(tmp,{force:true})}
      return;
    }
    // Restore only to a new, disposable empty database. Never replace live data.
    assert.ok(env.VERAKIS_RESTORE_DATABASE===opts.PGDATABASE);
    assert.ok(!(await pool.query("SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','v','m','S') LIMIT 1")).rowCount);
    const handle=await fs.promises.open(file,"r");
    try {
      const {size}=await handle.stat();
      const header=Buffer.alloc(headerSize),tag=Buffer.alloc(16);
      assert.ok(size>headerSize+16);
      await handle.read(header,0,header.length,0);await handle.read(tag,0,16,size-16);
      assert.ok(header.subarray(0,5).equals(magic)&&header.subarray(5,41).toString()===expected);
      const key=await derive(header.subarray(41,57));
      const decode=out=>{
        const aes=crypto.createDecipheriv("aes-256-gcm",key,header.subarray(57));
        aes.setAAD(header);aes.setAuthTag(tag);
        return pipeline(handle.createReadStream({start:headerSize,end:size-17,autoClose:false}),aes,out);
      };
      await decode(new Writable({write(c,e,next){next()}}));
      const {child,done}=tool("pg_restore",["--no-owner","--no-acl","--single-transaction","--exit-on-error","--no-password","--dbname",opts.PGDATABASE]);
      await Promise.all([done,decode(child.stdin)]);
      await identity();
    }finally{await handle.close()}
  }finally{await pool.end()}
}
module.exports=manage;
if(require.main===module) manage(process.argv[2],process.argv[3]).then(()=>console.log("Operation complete. Workspace identity verified."))
.catch(()=>{console.error("Operation failed. Verify database, target, workspace ID, backup key, permissions and PostgreSQL tools.");process.exitCode=1});
