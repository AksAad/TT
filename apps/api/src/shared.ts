import { readFileSync, readdirSync } from "node:fs";
import { isAbsolute } from "node:path";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Config } from "./config";
import { defaultMigrationsDir } from "./db/migrate";
import { sharedDatabase } from "./shared-database";

export const clientOrigin = "verakis://workspace";
const callback = "/api/v1/integrations/google/callback";

export function sharedServer(config: Config, env: NodeJS.ProcessEnv = process.env) {
  if (env.SHARED_HTTPS === undefined || env.SHARED_HTTPS === "false") {
    if (env.PUBLIC_API_ORIGIN || env.TLS_CERT_FILE || env.TLS_KEY_FILE)
      throw Error("Set SHARED_HTTPS=true to serve the shared workspace.");
    if (config.NODE_ENV === "production" && !["127.0.0.1", "localhost", "::1"].includes(config.API_HOST))
      throw Error("A non-loopback production API requires shared HTTPS.");
    return;
  }
  if (env.SHARED_HTTPS !== "true" || config.NODE_ENV !== "production" || !config.WORKSPACE_ID ||
      !env.DATABASE_URL || !env.API_HOST || env.VERAKIS_SETUP_TOKEN || env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
    throw Error("Shared mode requires production, a pinned workspace, database, explicit host and TLS verification.");
  if (config.JWT_SECRET.length < 32 || !/^[a-f0-9]{64}$/i.test(config.ENCRYPTION_KEY) ||
      config.JWT_SECRET === config.ENCRYPTION_KEY || /^0+$/.test(config.ENCRYPTION_KEY))
    throw Error("Provide distinct high-entropy workspace signing and encryption secrets.");
  sharedDatabase(config.DATABASE_URL);
  const origin = z.string().url().parse(env.PUBLIC_API_ORIGIN);
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin || Number(url.port || 443) !== config.API_PORT)
    throw Error("PUBLIC_API_ORIGIN must be a canonical HTTPS origin with the listening port, without a path.");
  const files = z.object({
    TLS_KEY_FILE: z.string().refine(isAbsolute),
    TLS_CERT_FILE: z.string().refine(isAbsolute),
  }).parse(env);
  // The external browser completes OAuth with a static receipt. No token is sent to a web UI.
  config.WEB_BASE_URL = clientOrigin;
  config.GOOGLE_REDIRECT_URI = origin + callback;
  return {
    host: url.host,
    https: { key:readFileSync(files.TLS_KEY_FILE), cert:readFileSync(files.TLS_CERT_FILE), minVersion:"TLSv1.2" as const }
  };
}

// Shared hosts apply migrations separately, without granting DDL to the running API.
export async function checkSharedDatabase(pool: Pool) {
  const { rows:[role] } = await pool.query(`
    SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
      OR has_schema_privilege('public','CREATE')
      OR has_table_privilege('workspace_identity','UPDATE')
      OR has_column_privilege('workspace_identity','id','UPDATE')
      OR has_table_privilege('workspace_identity','DELETE')
      OR has_table_privilege('workspace_identity','INSERT')
      OR has_table_privilege('schema_migrations','INSERT') AS elevated
    FROM pg_roles WHERE rolname=current_user`);
  if (role?.elevated !== false) throw Error("Shared API requires a restricted database runtime role.");
  const expected = readdirSync(defaultMigrationsDir()).filter(name=>name.endsWith(".sql"));
  const current = new Set((await pool.query("SELECT name FROM schema_migrations")).rows.map(row=>row.name));
  if (expected.length !== current.size || expected.some(name=>!current.has(name)))
    throw Error("Shared workspace needs a matching API and schema. Run shared-host.cjs migrate before starting.");
}

export function guardSharedHost(app: FastifyInstance, host:string, workspaceId:string, pool:Pool) {
  app.addHook("onRequest", async (req,reply)=>{
    reply.header("Cache-Control","no-store").header("X-Content-Type-Options","nosniff")
      .header("Referrer-Policy","no-referrer").header("Strict-Transport-Security","max-age=31536000");
    if (req.headers.host !== host || (req.headers.origin !== undefined && req.headers.origin !== clientOrigin)) {
      return reply.code(403).send({error:{code:"ORIGIN_DENIED", message:"Unexpected origin or host."}});
    }
    // CORS preflights carry header names only. Never admit a different workspace
    // based on user input. The expected ID comes from the pinned server database.
    const route = req.routeOptions.url;
    if (req.method === "OPTIONS" || route === callback || route === "/health" || route === "/workspace/identity") return;
    if (req.headers["x-verakis-workspace"] !== workspaceId)
      return reply.code(421).send({error:{code:"WORKSPACE_MISMATCH", message:"Check your workspace address and organization ID."}});
    if (req.headers["x-api-key"] !== undefined)
      return reply.code(401).send({error:{code:"SIGN_IN_REQUIRED",message:"Sign in with a workspace account."}});
  });
  app.get("/workspace/identity", async (_req, reply)=>{
    const {rows:[db]} = await pool.query("SELECT name FROM workspace_identity WHERE id=$1",[workspaceId]);
    if (!db) return reply.code(503).send({error:{message:"Workspace unavailable."}});
    return { workspaceId, name: db.name, protocol:1 };
  });
}
