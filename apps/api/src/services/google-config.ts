import { z } from "zod";
import { protect, reveal } from "./connector-settings";
import type { Config } from "../config";
import type { SettingsRepository } from "../repositories/settings";
import type { Container } from "../container";
import type { FastifyInstance } from "fastify";
import { requireRole } from "../http/auth";

const key = "oauth.google.client";
const schema = z.object({
  clientId:z.string().trim().max(255).regex(/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/),
  clientSecret:z.string().trim().min(8).max(512).regex(/^\S+$/),
}).strict();

function apply(config: Config, input: z.infer<typeof schema>) {
  config.GOOGLE_CLIENT_ID = input.clientId;
  config.GOOGLE_CLIENT_SECRET = input.clientSecret;
}

export async function loadGoogleClient(settings: SettingsRepository, config: Config, workspaceId: string) {
  if (config.GOOGLE_CLIENT_ID || config.GOOGLE_CLIENT_SECRET) return;
  const saved = await settings.get<Record<string,unknown>|null>(key,null);
  if (!saved) return;
  const {workspace, ...credentials} = reveal(saved, config.ENCRYPTION_KEY);
  if (workspace !== workspaceId) throw Error("Google configuration belongs to a different organization.");
  apply(config,schema.parse(credentials));
}

export function registerGoogleClient(app: FastifyInstance, c: Container) {
  const path = "/api/v1/workspace/google";
  const guard = { preHandler:requireRole("admin") };
  const describe = () => ({
    configured:c.google.available(),
    redirectUri:c.config.GOOGLE_REDIRECT_URI,
    secure:/^[a-f0-9]{64}$/i.test(c.config.ENCRYPTION_KEY) && c.config.ENCRYPTION_KEY !== "0".repeat(64),
    managed:Boolean(process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_SECRET),
  });
  app.get(path,guard,async () => describe());
  app.put(path,guard,async (req,reply)=>{
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:{message:"Check the Google OAuth client ID and client secret."}});
    if (describe().managed) return reply.code(409).send({error:{message:"Google credentials are managed by the deployment."}});
    if (c.config.GOOGLE_CLIENT_ID !== parsed.data.clientId &&
      (await c.pool.query("SELECT 1 FROM google_tokens LIMIT 1")).rowCount) {
      return reply.code(409).send({error:{message:"Disconnect all Google accounts before changing the client ID."}});
    }
    const encrypted = protect({workspace:c.workspaceId,...parsed.data},c.config.ENCRYPTION_KEY);
    await c.repos.settings.set(key,encrypted);
    apply(c.config,parsed.data);
    await c.audit.record({ actorType:"user",actorId:req.user!.id,action:"google.client_configured",trigger:"manual",
      accountId:null,inputs:{},outputs:{},approvalDecision:"not_required",outcome:"success" });
    return describe();
  });
}
