// Run with an isolated database owner on a dedicated database, never with the API login.
const { Pool } = require("pg");
const { z } = require("zod");
const { DEFAULT_CHURN_DEFINITIONS } = require("@verakis/scoring");
const { runMigrations, defaultMigrationsDir } = require("./dist/db/migrate");
const { hashPassword } = require("./dist/http/auth");

const owner = z.object({
  DATABASE_URL: z.string().min(1),
  VERAKIS_RUNTIME_ROLE: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/).refine(v=>v!=="public"),
});
const provision = owner.extend({
  VERAKIS_ORG_NAME: z.string().trim().min(1).max(90),
  VERAKIS_ADMIN_NAME: z.string().trim().min(1).max(90),
  VERAKIS_ADMIN_EMAIL: z.string().trim().email().toLowerCase(),
  VERAKIS_ADMIN_PASSWORD: z.string().min(14).refine(s=>s.trim().length>=14 && Buffer.byteLength(s)<=72),
});
const migration = owner.extend({WORKSPACE_ID:z.string().uuid()});

async function manage(action, env) {
  if (action !== "provision" && action !== "migrate") throw Error("Expected provision or migrate");
  const creating=action==="provision";
  const cfg=(creating ? provision : migration).parse(env);
  require("./dist/shared-database").sharedDatabase(cfg.DATABASE_URL);
  const pool=new Pool({connectionString:cfg.DATABASE_URL,max:2});
  const db=await pool.connect();
  try {
    // One deployment per database. This lock coordinates privileged provisioning runs.
    await db.query("SELECT pg_advisory_lock(34271951)");
    const {rows:[role]}=await db.query(`
      SELECT quote_ident(rolname) AS login, quote_ident(current_database()) AS database
      FROM pg_roles WHERE rolname=$1 AND rolcanlogin AND NOT (rolsuper OR rolcreatedb OR
        rolcreaterole OR rolreplication OR rolbypassrls OR pg_has_role(rolname,current_user,'MEMBER'))
      AND rolname<>current_user AND current_database() NOT IN ('postgres','template0','template1')`,
      [cfg.VERAKIS_RUNTIME_ROLE]);
    if (!role) throw Error("Use a dedicated database and separate restricted login.");
    if (creating) {
      if ((await db.query("SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') LIMIT 1")).rowCount)
        throw Error("Provisioning requires an empty dedicated database");
    } else if ((await db.query("SELECT id FROM workspace_identity")).rows[0]?.id!==cfg.WORKSPACE_ID) {
      throw Error("Workspace mismatch");
    }
    await runMigrations(pool,defaultMigrationsDir());
    await db.query("BEGIN");
    const {rows:[workspace]}=await db.query("SELECT id FROM workspace_identity FOR UPDATE");
    if (!workspace || (!creating && workspace.id!==cfg.WORKSPACE_ID)) throw Error("Workspace mismatch");
    if (creating) {
      await db.query("LOCK TABLE users IN EXCLUSIVE MODE");
      if ((await db.query("SELECT 1 FROM users LIMIT 1")).rowCount) throw Error("Existing members");
      await db.query("UPDATE workspace_identity SET name=$1",[cfg.VERAKIS_ORG_NAME]);
      const {rows:[admin]}=await db.query(
        "INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id",
        [cfg.VERAKIS_ADMIN_NAME,cfg.VERAKIS_ADMIN_EMAIL,hashPassword(cfg.VERAKIS_ADMIN_PASSWORD)]);
      for(const [i,rule] of DEFAULT_CHURN_DEFINITIONS.entries()){
        await db.query("INSERT INTO churn_definitions(id,name,description,rule,active) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
          [rule.id,rule.name,rule.description,rule.rule,i===0]);
      }
      await db.query(`INSERT INTO audit_logs(actor_type,actor_id,action,trigger,approval_decision,outcome)
        VALUES('user',$1,'workspace.initialized','bootstrap','not_required','success')`,[admin.id]);
    }
    // Both identifiers below are quoted by PostgreSQL, never interpolated from the shell.
    await db.query(`
      REVOKE ALL ON DATABASE ${role.database} FROM PUBLIC;
      GRANT CONNECT ON DATABASE ${role.database} TO ${role.login};
      REVOKE ALL ON SCHEMA public FROM PUBLIC;
      GRANT USAGE ON SCHEMA public TO ${role.login};
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role.login};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role.login};
      REVOKE INSERT, UPDATE, DELETE ON workspace_identity,schema_migrations FROM ${role.login};
      GRANT UPDATE(name) ON workspace_identity TO ${role.login};
    `);
    await db.query("COMMIT");
    return workspace.id;
  } catch(err) {
    await db.query("ROLLBACK").catch(()=>{});
    throw err;
  } finally {
    db.release(true);
    await pool.end();
  }
}
module.exports=manage;
if (require.main===module) manage(process.argv[2],process.env)
  .then(id=>console.log("WORKSPACE_ID="+id))
  .catch(err=>{
    console.error("Workspace operation failed. Check the dedicated database, credentials, role, identity and migration state.",err.code||err.name);
    process.exitCode=1;
  });
