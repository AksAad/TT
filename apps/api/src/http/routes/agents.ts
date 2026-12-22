import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";

export function registerAgentRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/agents", async () => {
    const items = await Promise.all(
      c.agents.map(async (a) => ({
        id: a.manifest.id,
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
