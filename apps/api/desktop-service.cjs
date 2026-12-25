// Desktop utility process. Never read configuration from the launch directory.
const { Pool } = require("pg");
const path = require("node:path");
const port = process.parentPort;
const { runMigrations } = require("./src/db/migrate");
const { main } = require("./src/index");

async function start({ dbPort, apiPort, keys, setupToken }) {
  const database = (user, password) =>
    "postgres://" + user + ":" + password + "@127.0.0.1:" + dbPort + "/postgres";
  const pool = new Pool({connectionString:database("postgres",keys.owner), connectionTimeoutMillis:5000});
  let id;
  try {
    if (keys.workspace) {
      const result = await pool.query("SELECT id FROM workspace_identity");
      if (keys.workspace !== result.rows[0]?.id) throw Error("Workspace identity mismatch");
    }
    await runMigrations(pool, path.join(__dirname,"migrations"));
    id = (await pool.query("SELECT id FROM workspace_identity")).rows[0].id;
    if (!(await pool.query("SELECT 1 FROM pg_roles WHERE rolname='verakis_runtime'")).rowCount) {
      if (!/^[a-f0-9]{64}$/.test(keys.runtime)) throw Error("Bad role configuration");
      await pool.query("CREATE ROLE verakis_runtime LOGIN PASSWORD '"+keys.runtime+"'");
    }
    await pool.query(`
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT USAGE ON SCHEMA public TO verakis_runtime;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO verakis_runtime;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO verakis_runtime;
      REVOKE INSERT, UPDATE, DELETE ON workspace_identity, schema_migrations FROM verakis_runtime;
      GRANT UPDATE(name) ON workspace_identity TO verakis_runtime;`);
  } finally { await pool.end(); }
  Object.assign(process.env,{
    NODE_ENV:"production",WORKSPACE_ID:id,JWT_SECRET:keys.jwt,ENCRYPTION_KEY:keys.encryption,
    DATABASE_URL:database("verakis_runtime",keys.runtime),API_HOST:"127.0.0.1",API_PORT:String(apiPort),
    GOOGLE_REDIRECT_URI:"http://127.0.0.1:"+apiPort+"/api/v1/integrations/google/callback",
    WEB_BASE_URL:"verakis://workspace",AI_PROVIDER:"deterministic",VERAKIS_SETUP_TOKEN:setupToken,
  });
  await main(stop=>{
    port.on("message",({data})=>{if(data==="stop") void stop()});
    port.postMessage({ready:true,workspace:id});
  });
}

port.once("message",({data})=>start(data).catch(err=>{
  port.postMessage({failure:err.code || err.name});
  process.exitCode=1;
}));
