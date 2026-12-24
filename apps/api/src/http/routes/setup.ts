import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { DEFAULT_CHURN_DEFINITIONS } from "@verakis/scoring";
import { z } from "zod";
import type { Container } from "../../container";
import { hashPassword, requireRole } from "../auth";

const text = z.string().trim().min(1).max(90);
const creation = z.object({
  organization: text,
  name: text,
  email: z.string().trim().max(254).email().toLowerCase(),
  password: z.string().min(14).refine(s => s.trim().length >= 14 && Buffer.byteLength(s) <= 72),
}).strict();
const envelope = z.object({ token: z.string().max(512), create: creation.optional() }).strict();

// No public registration. Only the isolated desktop process can provision a blank database.
export function registerSetup(app: FastifyInstance, c: Container, token = process.env.VERAKIS_SETUP_TOKEN) {
  if (token && token.length >= 32 && c.config.API_HOST === "127.0.0.1" && c.config.WORKSPACE_ID === c.workspaceId) {
    app.post("/desktop/setup", { bodyLimit: 4096 }, async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const provided = (req.body as {token?:unknown} | null)?.token;
      if (req.ip !== "127.0.0.1" || req.headers.origin !== "verakis://workspace" ||
          typeof provided !== "string" || Buffer.byteLength(provided) !== Buffer.byteLength(token) ||
          !timingSafeEqual(Buffer.from(provided), Buffer.from(token))) {
        return reply.code(403).send({error:{message:"Open setup from the installed Verakis application."}});
      }
      const parsed = envelope.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({error:{message:"Check the organization, administrator email and password requirements."}});
      const input = parsed.data.create;
      if (!input) {
        const result = await c.pool.query("SELECT 1 FROM users LIMIT 1");
        return {required: result.rowCount === 0};
      }
      const db = await c.pool.connect();
      try {
        await db.query("BEGIN");
        const workspace = await db.query("SELECT id FROM workspace_identity WHERE id=$1 FOR UPDATE", [c.workspaceId]);
        if (!workspace.rowCount) throw Error("Workspace identity mismatch");
        await db.query("LOCK TABLE users IN EXCLUSIVE MODE");
        if ((await db.query("SELECT 1 FROM users LIMIT 1")).rowCount) {
          await db.query("ROLLBACK");
          return reply.code(409).send({error:{message:"This workspace already has an administrator. Sign in instead."}});
        }
        await db.query("UPDATE workspace_identity SET name=$1 WHERE id=$2", [input.organization, c.workspaceId]);
        const admin = await db.query(
          "INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id",
          [input.name, input.email, hashPassword(input.password)]);
        for (const [i, def] of DEFAULT_CHURN_DEFINITIONS.entries()) {
          await db.query("INSERT INTO churn_definitions(id,name,description,rule,active) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
            [def.id, def.name, def.description, def.rule, i === 0]);
        }
        await db.query("INSERT INTO audit_logs(actor_type,actor_id,action,trigger,approval_decision,outcome) VALUES('user',$1,'workspace.initialized','bootstrap','not_required','success')",
          [admin.rows[0].id]);
        await db.query("COMMIT");
        return reply.code(201).send({required:false});
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      } finally { db.release(); }
    });
  }
  app.get("/api/v1/workspace/setup", { preHandler:requireRole("admin") }, async () => {
    const { rows: [state] } = await c.pool.query(`
      SELECT name,
        (SELECT count(*)::int FROM users WHERE enabled) AS members,
        (SELECT count(*)::int FROM accounts) AS accounts,
        (SELECT count(*)::int FROM integrations WHERE last_sync_status='success') AS synced,
        (SELECT max(version) FROM health_models) AS model
      FROM workspace_identity WHERE id=$1`, [c.workspaceId]);
    return { ...state, google:c.google.available() };
  });
}
