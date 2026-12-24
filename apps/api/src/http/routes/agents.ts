import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { agentEnabled, permissionKey, toolOwners } from "../../agents/permissions";
import { SUBAGENT_REGISTRY } from "../../agents/subagents";
import { crews } from "../../agents/goals";

export function registerAgentRoutes(app: FastifyInstance, c: Container): void {
  const directory = crews.flatMap(([crew, purpose, members]) => members.map(id => {
    const plugin = c.agents.find(a => a.manifest.id === id);
    return {
      id, crew, name: plugin?.manifest.name ?? id.replace(/_/g," "),
      kind: plugin ? "Background" : "Specialist",
      description: SUBAGENT_REGISTRY.get(id)?.description ?? purpose,
      tools: [...toolOwners].filter(([,owner]) => owner === id).map(([tool]) => tool),
    };
  }));

  app.get("/api/v1/agents/permissions", async () => {
    const {rows} = await c.pool.query<{key:string;value:unknown}>(
      "SELECT key,value FROM app_settings WHERE key=ANY($1::text[])",
      [directory.map(item => permissionKey(item.id))],
    );
    const paused = new Set(rows.filter(row => row.value !== true).map(row => row.key));
    return { items: directory.map(item => ({...item, enabled: !paused.has(permissionKey(item.id))})) };
  });

  app.patch("/api/v1/agents/permissions/:id", { preHandler: requireRole("admin") }, async req => {
    const { id } = req.params as { id: string };
    if (!directory.some(item => item.id === id)) throw Errors.notFound("Agent", id);
    const { enabled } = z.object({enabled:z.boolean()}).strict().parse(req.body);
    // Require the current admin and deployment identity at the point of mutation.
    // Commit the permission and immutable audit entry in one statement.
    const result = await c.pool.query(`
      WITH changed AS (
        INSERT INTO app_settings(key,value)
        SELECT $1::text,to_jsonb($2::boolean) FROM users u CROSS JOIN workspace_identity w
        WHERE u.id=$3::uuid AND u.enabled AND u.role='admin' AND w.id=$4::uuid
        ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value
        RETURNING value
      )
      INSERT INTO audit_logs(actor_type,actor_id,action,trigger,inputs,outputs,approval_decision,outcome)
      SELECT 'user',($3::uuid)::text,'agent.permission_changed','manual',
             jsonb_build_object('agentId',$5::text),jsonb_build_object('enabled',value),'not_required','success'
      FROM changed`, [permissionKey(id),enabled,req.user!.id,c.workspaceId,id]);
    if (!result.rowCount) throw Errors.forbidden("change agent permissions");
    return {id,enabled};
  });

  app.get("/api/v1/agents", async () => {
    const items = await Promise.all(
      c.agents.map(async (a) => ({
        id: a.manifest.id,
        enabled: await agentEnabled(c.repos.settings, a.manifest.id),
        name: a.manifest.name,
        version: a.manifest.version,
        schedule: a.schedule,
        subscribesTo: a.subscribesTo ?? [],
        lastRun: await c.repos.agentRuns.latestForAgent(a.manifest.id),
      }))
    );
    return { items };
  });

  // Agent execution is asynchronous: the run record is returned immediately
  // while the agent continues in the background (spec: PERFORMANCE).
  app.post("/api/v1/agents/:id/run", { preHandler: requireRole("cs_manager") }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const agent = c.agents.find((a) => a.manifest.id === id);
    if (!agent) throw Errors.notFound("Agent", id);
    if (await c.repos.agentRuns.isRunning(id)) {
      throw Errors.validation(`Agent "${id}" is already running`, { agentId: id });
    }
    const params:Record<string,unknown>={};
    if(id==="save-playbook") {
      const {accountId}=z.object({accountId:z.string().uuid()}).strict().parse(req.body);
      if(!await c.repos.accounts.get(accountId)) throw Errors.notFound("Account",accountId);
      params.accountId=accountId;
    } else if(agent.schedule===null && agent.subscribesTo?.length) {
      throw Errors.validation("This agent requires an event trigger.");
    }
    const runPromise = c.runner.run(agent, "manual", req.user!.id,params);
    // Give fast agents a moment to complete so the UI sees a final state,
    // but never block the request beyond two seconds.
    const run = await Promise.race([
      runPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    if (run) return run;
    runPromise.catch(() => undefined); // result is persisted by the runner
    reply.code(202);
    return c.repos.agentRuns.latestForAgent(id);
  });

  app.get("/api/v1/agents/runs", async (req) => {
    const q = z.object({ agentId: z.string().optional(), limit: z.coerce.number().max(200).default(50) }).parse(req.query);
    return { items: await c.repos.agentRuns.list(q) };
  });
}
