// Cold physical snapshots. File paths never cross IPC from arbitrary renderer input.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const {promisify} = require("node:util");
const {pipeline} = require("node:stream/promises");
const {Readable, Writable} = require("node:stream");
const {createGzip, createGunzip} = require("node:zlib");

const MAGIC = Buffer.from("VKB01801"); // format 01, PostgreSQL 18, Windows x64
const WRAPPED = 22, TAG = 16;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const configurations = ["postgresql.conf","pg_hba.conf","pg_ident.conf"];
const exclude = new Set([...configurations,"postgresql.auto.conf","postmaster.opts","global/config_exec_params"]);
const fail = message => { throw new BackupError(message); };
class BackupError extends Error {}
function valid(value) {
  if(!value) fail("The backup is incomplete, damaged or incompatible.");
}
function validName(value) {
  valid(value.length<=512 && value.split("/").every(p =>
    /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(p) && !p.endsWith(".") &&
    !/^(?:con|nul|aux|prn|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p)));
  valid(/^(?:PG_VERSION|base|global|pg_(?:commit_ts|dynshmem|logical|multixact|notify|replslot|serial|snapshots|stat|stat_tmp|subtrans|tblspc|twophase|wal|xact))$/.test(value) ||
    /^(?:base\/[0-9]+|global)(?:\/(?:PG_VERSION|pg_filenode\.map|pg_internal\.init|pg_control|[0-9]+(?:_vm|_fsm|_init)?(?:\.[0-9]+)?))?$/.test(value) ||
    /^pg_(?:logical\/(?:mappings|snapshots|replorigin_checkpoint)|multixact\/(?:members|offsets)(?:\/[0-9A-F]+)?|stat\/pgstat\.stat|wal\/(?:archive_status|summaries|[0-9A-F]{24}))$/.test(value) ||
    /^pg_(?:xact|subtrans|commit_ts|notify|serial|twophase)\/[0-9A-F]+$/.test(value));
}
function regular(file) {
  const stat=fs.lstatSync(file);
  valid(stat.isFile() && !stat.isSymbolicLink());
  return stat.size;
}
function verifyCluster(folder) {
  valid(!fs.lstatSync(folder).isSymbolicLink());
  valid(!fs.existsSync(path.join(folder,"postmaster.pid")));
  valid(regular(path.join(folder,"PG_VERSION"))<=8 && fs.readFileSync(path.join(folder,"PG_VERSION"),"utf8").trim()==="18");
  valid(regular(path.join(folder,"global","pg_control"))>0);
}
function checkPhrase(secret) {
  if(typeof secret!=="string" || secret.trim().length<16 || Buffer.byteLength(secret)>1024)
    fail("Choose a recovery passphrase of at least 16 characters, up to 1024 UTF-8 bytes.");
}
async function derive(secret,salt) {
  checkPhrase(secret);
  return promisify(crypto.scrypt)(secret,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024});
}
function keyMaterial(keys) {
  valid(UUID.test(keys.workspace));
  const {owner,runtime,encryption,workspace}=keys;
  for(const value of [owner,runtime,encryption]) valid(typeof value==="string" && /^[0-9a-f]{64}$/.test(value));
  return {owner,runtime,encryption,workspace};
}
function record(name,size) {
  const header=Buffer.alloc(12+Buffer.byteLength(name));
  header.writeUInt32LE(header.length-12);
  header.writeDoubleLE(size,4);
  header.write(name,12);
  return header;
}
async function* archive(folder,keys) {
  const json=Buffer.from(JSON.stringify(keyMaterial(keys)));
  yield record("keys",json.length);
  yield json;
  async function* visit(dir,prefix) {
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const name=prefix+entry.name;
      if(exclude.has(name)) continue;
      validName(name);
      const file=path.join(dir,entry.name);
      if(entry.isDirectory() && !entry.isSymbolicLink()){
        yield record(name,-1);
        yield* visit(file,name+"/");
      } else {
        const size=regular(file);
        yield record(name,size);
        if(size) yield* fs.createReadStream(file);
      }
    }
  }
  yield* visit(folder,"");
}

async function writeBackup(root,file,keys,secret,protect) {
  const db=path.join(root,"database");
  verifyCluster(db);
  if(fs.existsSync(file)) fail("Choose a new backup filename. Existing files are never replaced.");
  const salt=crypto.randomBytes(16);
  const key=secret===null ? crypto.randomBytes(32) : await derive(secret,salt);
  const wrapping=secret===null ? protect("protect",key) : salt;
  const header=Buffer.alloc(WRAPPED+wrapping.length);
  MAGIC.copy(header);
  crypto.randomBytes(12).copy(header,8);
  header.writeUInt16LE(wrapping.length,20);
  wrapping.copy(header,WRAPPED);
  const cipher=crypto.createCipheriv("aes-256-gcm",key,header.subarray(8,20));
  cipher.setAAD(header);
  const tmp=file+"."+crypto.randomUUID()+".partial";
  try {
    fs.writeFileSync(tmp,header,{flag:"wx",mode:0o600});
    await pipeline(Readable.from(archive(db,keys)),createGzip({level:1}),cipher,fs.createWriteStream(tmp,{flags:"a"}));
    fs.appendFileSync(tmp,cipher.getAuthTag(),{flush:true});
    // Publish without overwriting existing data, even on non-NTFS media.
    try { fs.linkSync(tmp,file); }
    catch { fs.copyFileSync(tmp,file,fs.constants.COPYFILE_EXCL); }
  } finally { fs.rmSync(tmp,{force:true}); }
}

async function extract(source,db) {
  let chunk=Buffer.alloc(0);
  const chunks=source[Symbol.asyncIterator]();
  async function available(){
    if(!chunk.length) chunk=(await chunks.next()).value || Buffer.alloc(0);
    return chunk.length;
  }
  async function read(n){
    const result=Buffer.alloc(n);
    let offset=0;
    while(offset<n){
      valid(await available());
      const size=Math.min(n-offset,chunk.length);
      chunk.copy(result,offset,0,size);
      chunk=chunk.subarray(size);
      offset+=size;
    }
    return result;
  }
  let keys;
  while(await available()){
    const header=await read(12);
    const n=header.readUInt32LE(), size=header.readDoubleLE(4);
    valid(n>0 && n<=512 && Number.isSafeInteger(size) && size>=-1);
    const name=(await read(n)).toString("utf8");
    if(!keys){
      valid(name==="keys" && size>0 && size<=4096);
      keys=keyMaterial(JSON.parse((await read(size)).toString()));
      continue;
    }
    validName(name);
    const destination=path.join(db,name);
    if(size===-1){fs.mkdirSync(destination);continue;}
    const fd=fs.openSync(destination,"wx",0o600);
    try {
      for(let left=size;left>0;){
        valid(await available());
        const written=fs.writeSync(fd,chunk,0,Math.min(left,chunk.length));
        valid(written>0);
        chunk=chunk.subarray(written);
        left-=written;
      }
    } finally {fs.closeSync(fd);}
  }
  valid(keys);
  return keys;
}
async function readBackup(file,stage,secret,protect) {
  const bytes=regular(file);
  const handle=await fs.promises.open(file,"r");
  try {
    async function at(position,length){
      const buffer=Buffer.alloc(length);
      valid((await handle.read(buffer,0,length,position)).bytesRead===length);
      return buffer;
    }
    const prefix=await at(0,WRAPPED);
    valid(prefix.subarray(0,8).equals(MAGIC));
    const n=prefix.readUInt16LE(20);
    valid((secret===null ? n>16 && n<=4096 : n===16) && bytes>WRAPPED+n+TAG);
    const envelope=await at(WRAPPED,n), tag=await at(bytes-TAG,TAG);
    const key=secret===null ? protect("open",envelope) : await derive(secret,envelope);
    const decrypt=async (...streams)=>{
      const decipher=crypto.createDecipheriv("aes-256-gcm",key,prefix.subarray(8,20));
      decipher.setAAD(Buffer.concat([prefix,envelope]));
      decipher.setAuthTag(tag);
      await pipeline(handle.createReadStream({start:WRAPPED+n,end:bytes-TAG-1,autoClose:false}),decipher,...streams);
    };
    // Verify before decompressing or interpreting any path. Authenticate again
    // on extraction so a changed input can never become the active cluster.
    await decrypt(new Writable({write(_chunk,_encoding,done){done();}}));
    const db=path.join(stage,"database");
    fs.mkdirSync(db);
    let keys;
    await decrypt(createGunzip(),async source=>{ keys=await extract(source,db); });
    verifyCluster(db);
    return keys;
  } finally {await handle.close();}
}

const automaticName=/^snapshot-([a-f0-9-]{36})-(\d{13})\.vkb$/;
const rotateAfter=7;
const random=()=>crypto.randomBytes(32).toString("hex");
const now=()=>Date.now();
const inside=(folder,file)=>{
  const relative=path.relative(folder,file);
  return !(relative===".." || relative.startsWith(".."+path.sep) || path.isAbsolute(relative));
};
function coordinator({root,protect,readKeys,start,stop,closeOrphan,clock=now}) {
  const profile=path.dirname(root);
  const shelf=path.join(profile,"backups");
  const pending=path.join(profile,"restore-pending");
  const report=path.join(profile,"backup-error");
  let running=false, quitting=false, active=null, close=null, workspace;

  function snapshots(){
    if(!fs.existsSync(shelf)) return [];
    valid(!fs.lstatSync(shelf).isSymbolicLink());
    return fs.readdirSync(shelf,{withFileTypes:true}).filter(e=>
      e.isFile() && automaticName.exec(e.name)?.[1]===workspace).map(e=>e.name).sort().reverse();
  }
  async function automatic(force=false){
    const files=snapshots();
    const timestamp=clock();
    if(!force && files.length && timestamp-Number(automaticName.exec(files[0])[2])<86400000) return;
    fs.mkdirSync(shelf,{recursive:true});
    const file=path.join(shelf,"snapshot-"+workspace+"-"+timestamp+".vkb");
    await writeBackup(root,file,readKeys(),null,protect);
    for(const old of snapshots().slice(rotateAfter)) fs.unlinkSync(path.join(shelf,old));
    fs.rmSync(report,{force:true});
  }
  function backupStatus(){
    const automatic=snapshots();
    const lastBackup=automatic.length ? new Date(Number(automaticName.exec(automatic[0])[2])).toISOString() : null;
    return {lastBackup,automatic,busy:Boolean(active)||quitting,running,
      error:fs.existsSync(report)?"Automatic backup failed. Check free space and folder permissions.":null};
  }
  async function begin(){
    const result=await start();
    workspace=readKeys().workspace;
    running=true;
    return result;
  }
  async function halt(){
    running=false;
    await stop();
  }
  function locked(fn){
    if(active || quitting || !running) fail("Workspace maintenance is already in progress.");
    active=Promise.resolve().then(fn).finally(()=>{active=null;});
    return active;
  }
  // Only delete directories generated directly within this profile.
  function cleanup(dir){
    if(path.dirname(dir)!==profile || !/^restore-(stage|previous)-[a-f0-9]{64}$/.test(path.basename(dir))) return;
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
  function rollback() {
    if(!fs.existsSync(pending)) return;
    const id=fs.readFileSync(pending,"utf8");
    valid(/^[a-f0-9]{64}$/.test(id));
    const previous=path.join(profile,"restore-previous-"+id);
    const stage=path.join(profile,"restore-stage-"+id);
    if(fs.existsSync(previous)){
      if(fs.existsSync(root)) fs.renameSync(root,stage);
      fs.renameSync(previous,root);
    }
    valid(fs.existsSync(root));
    fs.unlinkSync(pending);
    cleanup(stage);
  }
  function validateFile(file){
    if(typeof file!=="string" || !path.isAbsolute(file) || !file.toLowerCase().endsWith(".vkb") ||
      inside(root,file) || inside(shelf,file)) fail("Choose a .vkb file outside the application data folder.");
  }
  async function backup(file,secret,recheck){
    return locked(async()=>{
      validateFile(file);
      checkPhrase(secret);
      if(fs.existsSync(file)) fail("Choose a new file. Existing backups are never replaced.");
      await recheck();
      await halt();
      try {await writeBackup(root,file,readKeys(),secret,protect);}
      catch {
        await begin();
        fail("Backup failed. Check available space and folder permissions.");
      }
      return begin();
    });
  }
  async function restore(file,secret,recheck,{fresh=false}={}){
    return locked(async()=>{
      const local=snapshots().includes(file);
      if(!local){
        validateFile(file);
        checkPhrase(secret);
      } else if(fresh) fail("Use a portable backup for a new workspace.");
      const id=random();
      const previous=path.join(profile,"restore-previous-"+id);
      const stage=path.join(profile,"restore-stage-"+id);
      fs.mkdirSync(stage);
      try {
        const keys=await readBackup(local?path.join(shelf,file):file,stage,local?null:secret,protect);
        const old=readKeys();
        if(!fresh && keys.workspace!==old.workspace) fail("This backup belongs to another workspace.");
        // Never import postgresql.conf, pg_hba.conf, auto.conf or launch options.
        for(const config of configurations){
          const source=path.join(root,"database",config);
          regular(source);
          fs.copyFileSync(source,path.join(stage,"database",config),fs.constants.COPYFILE_EXCL);
        }
        fs.writeFileSync(path.join(stage,"keys.bin"),protect("protect",JSON.stringify({...keys,
          jwt:random(),apiPort:old.apiPort})),{flag:"wx",flush:true});
      } catch(error) {
        cleanup(stage);
        if(error instanceof BackupError) throw error;
        fail("Could not validate backup. Check the passphrase, file and available space.");
      }
      try {await recheck();}
      catch(error){cleanup(stage);throw error;}
      await halt();
      try {
        if(!fresh) await automatic(true);
        fs.writeFileSync(pending,id,{flag:"wx",flush:true});
        fs.renameSync(root,previous);
        fs.renameSync(stage,root);
        const result=await begin();
        fs.unlinkSync(pending);
        try {cleanup(previous);} catch { /* preserve prior copy if in use */ }
        return result;
      } catch {
        try {
          await halt();
          rollback();
          cleanup(stage);
          await begin();
        } catch {fail("Recovery interrupted. Close and reopen Verakis before continuing.");}
        fail("Restore failed. The previous workspace is active.");
      }
    });
  }
  return {
    backupStatus,backup,restore,
    async start(){
      if(fs.existsSync(pending)){
        if(fs.existsSync(root)) await closeOrphan();
        rollback();
      }
      return begin();
    },
    stop(){
      quitting=true;
      return close ??= (async()=>{
        if(active) await active.catch(()=>{});
        const snapshot=running;
        await halt();
        if(snapshot) {
          try {await automatic();}
          catch {fs.writeFileSync(report,"failed");}
        }
      })();
    }
  };
}

module.exports={coordinator};
