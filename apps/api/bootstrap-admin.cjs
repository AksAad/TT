// One-time operator command, deliberately outside the HTTP and desktop surfaces.
const {Client}=require("pg");
const {z}=require("zod");
const {hashPassword}=require("./dist/http/auth");

async function bootstrapAdmin(env) {
  const input=z.object({
    DATABASE_URL:z.string().min(1),
    WORKSPACE_ID:z.string().uuid(),
    VERAKIS_ADMIN_NAME:z.string().trim().min(1).max(90),
    VERAKIS_ADMIN_EMAIL:z.string().trim().email().toLowerCase(),
    VERAKIS_ADMIN_PASSWORD:z.string().min(14).refine(s=>Buffer.byteLength(s)<=72),
  }).parse(env);
  const db=new Client({connectionString:input.DATABASE_URL});
  await db.connect();
  try {
    await db.query("BEGIN");
    const workspace=await db.query("SELECT id FROM workspace_identity WHERE id=$1 FOR UPDATE",[input.WORKSPACE_ID]);
    if(!workspace.rowCount) throw Error("Workspace mismatch");
    await db.query("LOCK TABLE users IN EXCLUSIVE MODE");
    if((await db.query("SELECT 1 FROM users LIMIT 1")).rowCount) throw Error("Workspace already initialized");
    const {rows:[admin]}=await db.query(
      "INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id",
      [input.VERAKIS_ADMIN_NAME,input.VERAKIS_ADMIN_EMAIL,hashPassword(input.VERAKIS_ADMIN_PASSWORD)]);
    await db.query(`INSERT INTO audit_logs(actor_type,actor_id,action,trigger,approval_decision,outcome)
      VALUES('user',$1,'workspace.initialized','bootstrap','not_required','success')`,[admin.id]);
    await db.query("COMMIT");
  } catch(error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {await db.end()}
}

module.exports=bootstrapAdmin;
if(require.main===module) bootstrapAdmin(process.env).then(()=>console.log("Initial administrator created."))
  .catch(()=>{console.error("Provisioning failed. Verify configuration, workspace identity and that no users exist.");process.exitCode=1});
