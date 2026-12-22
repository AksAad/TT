import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Errors, UserRole } from "@verakis/core";
import type { Container } from "../container";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

/** Role-based access: which roles may perform write-class actions. */
const ROLE_RANK: Record<UserRole, number> = {
  readonly: 0,
  cs_manager: 1,
  cs_leadership: 2,
  revops: 2,
  admin: 3,
};

export function signToken(user: AuthUser, secret: string, expiresIn: string, workspaceId: string, version:number): string {
  return jwt.sign({ sub: user.id, version, email: user.email, name: user.name, role: user.role }, secret, {
    expiresIn, audience: workspaceId, issuer: 'verakis', algorithm:'HS256',
  } as jwt.SignOptions);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function makeAuthHook(container: Container) {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const header = req.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      try {
        const payload = jwt.verify(header.slice(7), container.config.JWT_SECRET, {
          algorithms:["HS256"], issuer:"verakis", audience:container.workspaceId,
        }) as jwt.JwtPayload;
        const user=await container.repos.users.get(String(payload.sub));
        if (!user?.enabled || user.sessionVersion!==payload.version) throw Errors.unauthorized();
        req.user = {id:user.id,email:user.email,name:user.name,role:user.role};
        return;
      } catch {
        throw Errors.unauthorized();
      }
    }
    const apiKey = req.headers["x-api-key"];
    if (typeof apiKey === "string" && apiKey.length > 0) {
      // API keys are stored hashed; compare against all users with keys.
      const users = await container.repos.users.all();
      for (const u of users) {
        if (u.enabled && u.apiKeyHash && (await bcrypt.compare(apiKey, u.apiKeyHash))) {
          req.user = { id: u.id, email: u.email, name: u.name, role: u.role };
          return;
        }
      }
    }
    throw Errors.unauthorized();
  };
}

export function requireRole(minRole: UserRole) {
  return async (req: FastifyRequest): Promise<void> => {
    if (!req.user) throw Errors.unauthorized();
    if (!Object.hasOwn(ROLE_RANK, req.user.role) || ROLE_RANK[req.user.role] < ROLE_RANK[minRole]) {
      throw Errors.forbidden(`perform this action (requires ${minRole})`);
    }
  };
}
