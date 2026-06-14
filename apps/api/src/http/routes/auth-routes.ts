import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { signToken, verifyPassword } from "../auth";
import { publicUser } from "../../repositories/users";

export function registerAuthRoutes(app: FastifyInstance, c: Container): void {
  app.post("/api/v1/auth/login", async (req) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const u = await c.repos.users.findByEmail(body.email);
    if (!u || !(await verifyPassword(body.password, u.passwordHash))) {
      throw Errors.unauthorized();
    }
    const user = publicUser(u);
    const token = signToken(
      { id: user.id, email: user.email, name: user.name, role: user.role },
      c.config.JWT_SECRET,
      c.config.JWT_EXPIRES_IN
    );
    return { token, user };
  });

  app.get("/api/v1/auth/me", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    return { user: req.user };
  });
}
