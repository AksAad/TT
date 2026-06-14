/**
 * AutopilotSettingsRepository.upsert — REAL Postgres integration test.
 *
 * The unit test (services/autopilot.test.ts) mocks the repository, so it never
 * exercised the actual SQL — which is why the text[] type-mismatch
 * (SQLSTATE 42804: "column allowed_kinds is of type text[] but expression is
 * of type text") shipped silently and made every PUT /verakion/autopilot 500.
 *
 * This test runs the upsert against a live Postgres so the regression can never
 * slip through again. It is self-sufficient: it probes for a database, runs the
 * forward-only migrations to guarantee the schema, and creates a throwaway user
 * to satisfy the autopilot_settings.user_id foreign key. When no database is
 * reachable (e.g. a CI lane without Postgres) the whole suite skips rather than
 * failing — the connection string defaults to the local docker stack.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { runMigrations, defaultMigrationsDir } from "../db/migrate";
import { AutopilotSettingsRepository } from "./verakion";
import { UserRepository } from "./users";

const CONN = process.env.DATABASE_URL ?? "postgres://verakis:verakis@localhost:5432/verakis";

// Resolved in beforeAll. When false (no reachable Postgres), each test calls
// ctx.skip() so the suite is a no-op rather than a failure in DB-less CI lanes.
// (Top-level await is unavailable here — the package compiles to CommonJS.)
let dbAvailable = false;
let pool: Pool | null = null;
let repo: AutopilotSettingsRepository;
let userId: string;

describe("AutopilotSettingsRepository.upsert (integration — real Postgres)", () => {
  beforeAll(async () => {
    const probe = new Pool({ connectionString: CONN, connectionTimeoutMillis: 2000 });
    try {
      await probe.query("SELECT 1");
      dbAvailable = true;
    } catch {
      dbAvailable = false;
    } finally {
      await probe.end().catch(() => undefined);
    }
    if (!dbAvailable) return;

    pool = new Pool({ connectionString: CONN });
    // Idempotent: already-applied migrations are skipped. Guarantees the
    // autopilot_settings table exists even on a fresh database.
    await runMigrations(pool, defaultMigrationsDir());
    const users = new UserRepository(pool);
    const u = await users.create({
      email: `autopilot-it-${Date.now()}@test.local`,
      name: "Autopilot Integration Test",
      role: "admin",
      passwordHash: "test-only",
    });
    userId = u.id;
    repo = new AutopilotSettingsRepository(pool);
  });

  afterAll(async () => {
    if (pool) {
      // ON DELETE CASCADE on autopilot_settings.user_id cleans the row.
      if (userId) await pool.query("DELETE FROM users WHERE id = $1", [userId]).catch(() => undefined);
      await pool.end();
    }
  });

  it("persists a fully-specified payload (the original HTTP 500 repro)", async (ctx) => {
    if (!dbAvailable) return ctx.skip();
    const saved = await repo.upsert(userId, {
      enabled: true,
      allowedKinds: ["task"],
      dailyActionCap: 5,
      requireReviewAboveMrr: 25000,
    });
    expect(saved.allowedKinds).toEqual(["task"]);

    // Read-after-write proves it actually landed, not just RETURNING echo.
    const read = await repo.get(userId);
    expect(read.enabled).toBe(true);
    expect(read.allowedKinds).toEqual(["task"]);
    expect(read.dailyActionCap).toBe(5);
    expect(read.requireReviewAboveMrr).toBe(25000);
  });

  it("accepts an empty array for allowed_kinds", async (ctx) => {
    if (!dbAvailable) return ctx.skip();
    const saved = await repo.upsert(userId, { allowedKinds: [] });
    expect(saved.allowedKinds).toEqual([]);
    expect((await repo.get(userId)).allowedKinds).toEqual([]);
  });

  it("accepts a multi-element array", async (ctx) => {
    if (!dbAvailable) return ctx.skip();
    const saved = await repo.upsert(userId, { allowedKinds: ["outreach", "call", "task"] });
    expect(saved.allowedKinds).toEqual(["outreach", "call", "task"]);
  });

  it("preserves existing allowed_kinds when the field is omitted (COALESCE-to-existing path)", async (ctx) => {
    if (!dbAvailable) return ctx.skip();
    await repo.upsert(userId, { allowedKinds: ["outreach", "call"] });
    // Second upsert changes only `enabled`; allowed_kinds must be retained,
    // which exercises `COALESCE($3::text[], autopilot_settings.allowed_kinds)`.
    const saved = await repo.upsert(userId, { enabled: false });
    expect(saved.allowedKinds).toEqual(["outreach", "call"]);
    expect(saved.enabled).toBe(false);
  });
});
