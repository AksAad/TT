/**
 * Minimal forward-only SQL migration runner.
 * Applies files in src/db/migrations (copied to dist at build via raw read from
 * the package directory) in lexical order, recording each in schema_migrations.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { loadConfig } from "../config";

export async function runMigrations(pool: Pool, migrationsDir: string): Promise<string[]> {
  await pool.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
  );
  const applied = new Set(
    (await pool.query("SELECT name FROM schema_migrations")).rows.map((r: { name: string }) => r.name)
  );
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      ran.push(file);
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    } finally {
      client.release();
    }
  }
  return ran;
}

/** Default migrations directory: source SQL lives beside the compiled runner's package. */
export function defaultMigrationsDir(): string {
  return join(__dirname, "..", "..", "src", "db", "migrations");
}

if (require.main === module) {
  const config = loadConfig();
  const pool = new Pool({ connectionString: config.DATABASE_URL });
  runMigrations(pool, defaultMigrationsDir())
    .then((ran) => {
      console.log(ran.length ? `Applied migrations: ${ran.join(", ")}` : "Database already up to date");
      return pool.end();
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
