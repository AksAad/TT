import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { signToken, verifyPassword } from "../auth";
import { publicUser } from "../../repositories/users";
import { registerSetup } from "./setup";

export function registerAuthRoutes(app: FastifyInstance, c: Container): void {
  registerSetup(app, c);
  const attempts = new Map<string,{count:number;until:number}>();
  app.post("/api/v1/auth/login", async (req,reply) => {
    const now=Date.now();
    for (const [key,bucket] of attempts) if (bucket.until<=now) attempts.delete(key);
    const bucket=attempts.get(req.ip) ?? {count:0,until:now+60000};
    if (++bucket.count>12) return reply.code(429).header("Retry-After","60").send({error:{
      code:"LOGIN_THROTTLED",message:"Too many attempts. Try again in one minute.",retryable:true}});
    attempts.set(req.ip,bucket);
    const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const u = await c.repos.users.findByEmail(body.email);
    if (!u?.enabled || !(await verifyPassword(body.password, u.passwordHash))) {
      throw Errors.unauthorized();
    }
    attempts.delete(req.ip);
    const user = publicUser(u);
    const token = signToken(
      { id: user.id, email: user.email, name: user.name, role: user.role },
      c.config.JWT_SECRET,
      c.config.JWT_EXPIRES_IN, c.workspaceId, u.sessionVersion
    );
    return { token, user };
  });

  app.get("/api/v1/auth/me", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    return { user: req.user };
  });
}
