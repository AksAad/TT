import type { Pool } from "pg";
import type { Account } from "@verakis/core";

function toIso(v: Date | string | null): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

export function mapAccount(r: Record<string, unknown>): Account {
  return {
    id: r.id as string,
    externalIds: (r.external_ids as Record<string, string>) ?? {},
    name: r.name as string,
    industry: (r.industry as string) ?? null,
    geography: (r.geography as string) ?? null,
    planTier: (r.plan_tier as string) ?? null,
    contractSizeBand: (r.contract_size_band as string) ?? null,
    mrr: Number(r.mrr),
    renewalDate: r.renewal_date instanceof Date ? r.renewal_date.toLocaleDateString("sv-SE") : (r.renewal_date as string | null),
    ownerUserId: (r.owner_user_id as string) ?? null,
    championName: (r.champion_name as string) ?? null,
    nextQbrDate: r.next_qbr_date instanceof Date ? r.next_qbr_date.toLocaleDateString("sv-SE") : (r.next_qbr_date as string | null),
    createdAt: toIso(r.created_at as Date)!,
    updatedAt: toIso(r.updated_at as Date)!,
  };
}

export interface AccountListFilter {
  search?: string;
  page?: number;
  pageSize?: number;
}

export class AccountRepository {
  constructor(private pool: Pool) {}

  async list(filter: AccountListFilter = {}): Promise<{ items: Account[]; total: number }> {
    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filter.pageSize ?? 50));
    const where = filter.search ? "WHERE lower(name) LIKE $1" : "";
    const params: unknown[] = filter.search ? [`%${filter.search.toLowerCase()}%`] : [];
    const total = Number(
      (await this.pool.query(`SELECT count(*) AS c FROM accounts ${where}`, params)).rows[0].c
    );
    const rows = await this.pool.query(
      `SELECT * FROM accounts ${where} ORDER BY name LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params
    );
    return { items: rows.rows.map(mapAccount), total };
  }

  async all(): Promise<Account[]> {
    return (await this.pool.query("SELECT * FROM accounts ORDER BY name")).rows.map(mapAccount);
  }

  async get(id: string): Promise<Account | null> {
    const r = await this.pool.query("SELECT * FROM accounts WHERE id = $1", [id]);
    return r.rows[0] ? mapAccount(r.rows[0]) : null;
  }

  async withUpcomingQbr(withinHours: number): Promise<Account[]> {
    const r = await this.pool.query(
      `SELECT * FROM accounts
       WHERE next_qbr_date IS NOT NULL
         AND next_qbr_date >= CURRENT_DATE
         AND next_qbr_date <= CURRENT_DATE + ($1 || ' hours')::interval`,
      [withinHours]
    );
    return r.rows.map(mapAccount);
  }

  /** Insert or update by name+source external id (used by ingestion). */
  async byExternalId(system: string, value: string): Promise<string | null> {
    const r = await this.pool.query(
      "SELECT id FROM accounts WHERE external_ids ->> $1::text = $2 LIMIT 2", [system,value]
    );
    return r.rows.length === 1 ? r.rows[0].id : null;
  }

  async upsert(partial: Partial<Account>): Promise<Account> {
    if (!partial.name) throw new Error("Account upsert requires a name");
    const existing = await this.pool.query("SELECT * FROM accounts WHERE lower(name) = lower($1)", [partial.name]);
    if (existing.rows.length > 1) throw new Error("Ambiguous account name");
    for (const [system, value] of Object.entries(partial.externalIds ?? {})) {
      if (system === "csv") continue;
      const current = existing.rows[0]?.external_ids?.[system];
      const conflict = await this.pool.query(
        "SELECT id FROM accounts WHERE external_ids ->> $1::text = $2 AND lower(name) <> lower($3) LIMIT 1",
        [system, value, partial.name]
      );
      if ((current && current !== value) || conflict.rows.length)
        throw new Error("Conflicting external account identifier for "+system);
    }
    if (existing.rows[0]) {
      const cur = existing.rows[0];
      const merged = { ...((cur.external_ids as object) ?? {}), ...(partial.externalIds ?? {}) };
      const r = await this.pool.query(
        `UPDATE accounts SET
           external_ids = $2,
           industry = COALESCE($3, industry),
           geography = COALESCE($4, geography),
           plan_tier = COALESCE($5, plan_tier),
           contract_size_band = COALESCE($6, contract_size_band),
           mrr = COALESCE($7, mrr),
           renewal_date = COALESCE($8, renewal_date),
           champion_name = COALESCE($9, champion_name),
           next_qbr_date = COALESCE($10, next_qbr_date),
           updated_at = now()
         WHERE id = $1 RETURNING *`,
        [
          cur.id,
          JSON.stringify(merged),
          partial.industry ?? null,
          partial.geography ?? null,
          partial.planTier ?? null,
          partial.contractSizeBand ?? null,
          partial.mrr ?? null,
          partial.renewalDate ?? null,
          partial.championName ?? null,
          partial.nextQbrDate ?? null,
        ]
      );
      return mapAccount(r.rows[0]);
    }
    const r = await this.pool.query(
      `INSERT INTO accounts (external_ids, name, industry, geography, plan_tier, contract_size_band, mrr, renewal_date, champion_name, next_qbr_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        JSON.stringify(partial.externalIds ?? {}),
        partial.name,
        partial.industry ?? null,
        partial.geography ?? null,
        partial.planTier ?? null,
        partial.contractSizeBand ?? null,
        partial.mrr ?? 0,
        partial.renewalDate ?? null,
        partial.championName ?? null,
        partial.nextQbrDate ?? null,
      ]
    );
    return mapAccount(r.rows[0]);
  }
}
