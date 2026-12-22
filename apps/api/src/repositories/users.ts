import type { Pool } from "pg";
import type { User, UserRole } from "@verakis/core";

export interface UserWithSecrets extends User {
  enabled: boolean;
  sessionVersion: number;
  passwordHash: string;
  apiKeyHash: string | null;
  /**
   * When the user last received a landing snapshot. Anchors the "since last
   * session" executive digest. NULL on first-ever login.
   */
  lastBriefedAt: string | null;
}

function mapUser(r: Record<string, unknown>): UserWithSecrets {
  return {
    id: r.id as string,
    email: r.email as string,
    name: r.name as string,
    role: r.role as UserRole,
    createdAt: (r.created_at as Date).toISOString(),
    enabled: r.enabled !== false,
    sessionVersion: Number(r.session_version),
    passwordHash: r.password_hash as string,
    apiKeyHash: (r.api_key_hash as string) ?? null,
    lastBriefedAt: (r.last_briefed_at as Date | null)?.toISOString() ?? null,
  };
}

export function publicUser(u: UserWithSecrets): User {
  return { id: u.id, email: u.email, name: u.name, role: u.role, createdAt: u.createdAt };
}

export class UserRepository {
  constructor(private pool: Pool) {}

  async findByEmail(email: string): Promise<UserWithSecrets | null> {
    const r = await this.pool.query("SELECT * FROM users WHERE lower(email) = lower($1)", [email]);
    return r.rows[0] ? mapUser(r.rows[0]) : null;
  }

  async get(id: string): Promise<UserWithSecrets | null> {
    const r = await this.pool.query("SELECT * FROM users WHERE id = $1", [id]);
    return r.rows[0] ? mapUser(r.rows[0]) : null;
  }

  async create(u: { email: string; name: string; role: UserRole; passwordHash: string }): Promise<UserWithSecrets> {
    const r = await this.pool.query(
      `INSERT INTO users (email, name, role, password_hash) VALUES ($1,$2,$3,$4) RETURNING *`,
      [u.email, u.name, u.role, u.passwordHash]
    );
    return mapUser(r.rows[0]);
  }

  async all(): Promise<UserWithSecrets[]> {
    return (await this.pool.query("SELECT * FROM users ORDER BY created_at")).rows.map(mapUser);
  }

  /**
   * Stamp the user's last-briefed marker. Called after a landing snapshot is
   * built so the next "since last session" digest is computed relative to now.
   * Returns the timestamp written.
   */
  async markBriefed(id: string, at: Date = new Date()): Promise<string> {
    await this.pool.query("UPDATE users SET last_briefed_at = $2 WHERE id = $1", [id, at.toISOString()]);
    return at.toISOString();
  }
}
