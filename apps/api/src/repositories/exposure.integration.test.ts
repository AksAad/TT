import { Pool } from "pg";
import { expect, it } from "vitest";
import { RiskScoreRepository } from "./scores";

// Use transaction-local tables to avoid reading or changing customer records.
it.skipIf(!process.env.DATABASE_URL)("reports gross exposure using each day's latest score, beyond the first page", async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    await pool.query("BEGIN");
    await pool.query(`
      CREATE TEMP TABLE accounts (id int, mrr numeric) ON COMMIT DROP;
      CREATE TEMP TABLE risk_scores (id serial, account_id int, score int, calculated_at timestamptz) ON COMMIT DROP;
      INSERT INTO accounts SELECT n, 100 FROM generate_series(1, 201) AS seq(n);
      INSERT INTO risk_scores (account_id, score, calculated_at)
        SELECT id, 39, now() - interval '48 hours' FROM accounts;
      INSERT INTO risk_scores (account_id, score, calculated_at)
        SELECT id, 40, now() - interval '24 hours' FROM accounts;
      INSERT INTO risk_scores (account_id, score, calculated_at)
        VALUES (1, 71, now()), (2, 39, now());
    `);
    const history = await new RiskScoreRepository(pool).exposureHistory();
    expect(history.map(row => row.mrrAtRisk)).toEqual([0, 20100, 20000]);
  } finally {
    await pool.query("ROLLBACK").catch(() => undefined);
    await pool.end();
  }
});
