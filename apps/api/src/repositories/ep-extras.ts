/**
 * Extra repositories introduced by EP1–EP10: dashboard exec summaries,
 * scheduled calls, audit log AI summaries, user preferences.
 * Grouped in one file because each is a thin CRUD wrapper.
 */
import type { Pool } from "pg";

export interface DashboardSummary {
  id: string;
  day: string;
  generatedAt: string;
  generatedByLabel: string;
  generatedByUserId: string | null;
  summary: string;
  inputs: Record<string, unknown>;
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export class DashboardSummaryRepository {
  constructor(private pool: Pool) {}

  async getForDay(day: string = todayUtc()): Promise<DashboardSummary | null> {
    const r = await this.pool.query("SELECT * FROM dashboard_summaries WHERE day = $1", [day]);
    if (!r.rows[0]) return null;
    const row = r.rows[0];
    return {
      id: row.id,
      day: (row.day as Date).toISOString().slice(0, 10),
      generatedAt: (row.generated_at as Date).toISOString(),
      generatedByLabel: row.generated_by_label,
      generatedByUserId: row.generated_by ?? null,
      summary: row.summary,
      inputs: row.inputs ?? {},
    };
  }

  /**
   * Upsert today's summary. Refresh overwrites — only one summary per day.
   */
  async save(
    summary: string,
    inputs: Record<string, unknown>,
    actor: { userId: string | null; label: string }
  ): Promise<DashboardSummary> {
    const r = await this.pool.query(
      `INSERT INTO dashboard_summaries (day, summary, inputs, generated_by, generated_by_label)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (day) DO UPDATE SET
         summary = EXCLUDED.summary,
         inputs = EXCLUDED.inputs,
         generated_at = now(),
         generated_by = EXCLUDED.generated_by,
         generated_by_label = EXCLUDED.generated_by_label
       RETURNING *`,
      [todayUtc(), summary, JSON.stringify(inputs), actor.userId, actor.label]
    );
    const row = r.rows[0];
    return {
      id: row.id,
      day: (row.day as Date).toISOString().slice(0, 10),
      generatedAt: (row.generated_at as Date).toISOString(),
      generatedByLabel: row.generated_by_label,
      generatedByUserId: row.generated_by ?? null,
      summary: row.summary,
      inputs: row.inputs ?? {},
    };
  }
}

// ---------------------------------------------------------------------------

export interface ScheduledCall {
  id: string;
  accountId: string;
  outreachId: string | null;
  provider: "google" | "teams_deeplink" | "outlook_deeplink";
  externalEventId: string | null;
  subject: string | null;
  eventLink: string | null;
  deepLink: string | null;
  startTime: string;
  endTime: string;
  attendees: string[];
  agenda: string;
  meetLink: string | null;
  createdBy: string | null;
  createdAt: string;
}

function mapCall(r: Record<string, unknown>): ScheduledCall {
  const deepLink = r.provider === "google" ? null : (r.meet_link as string | null);
  // Earlier Teams drafts kept the actual title in the prepared URL only.
  const preparedSubject = deepLink && URL.canParse(deepLink)
    ? new URL(deepLink).searchParams.get("subject")?.trim() : null;
  return {
    id: r.id as string,
    accountId: r.account_id as string,
    outreachId: (r.outreach_id as string) ?? null,
    provider: r.provider as ScheduledCall["provider"],
    externalEventId: (r.external_event_id as string) ?? null,
    subject: (r.subject as string | null)?.trim() || preparedSubject || null,
    eventLink: (r.event_link as string) ?? null,
    deepLink,
    startTime: (r.start_time as Date).toISOString(),
    endTime: (r.end_time as Date).toISOString(),
    attendees: (r.attendees as string[]) ?? [],
    agenda: r.agenda as string,
    meetLink: r.provider === "google" ? (r.meet_link as string) ?? null : null,
    createdBy: (r.created_by as string) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export class ScheduledCallRepository {
  constructor(private pool: Pool) {}

  async insert(call: Omit<ScheduledCall, "id" | "createdAt" | "deepLink">): Promise<ScheduledCall> {
    const r = await this.pool.query(
      `WITH booked AS (INSERT INTO scheduled_calls
         (account_id, outreach_id, provider, external_event_id, start_time, end_time, attendees, agenda, meet_link, created_by, subject, event_link)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *),
       follow_up AS (
         INSERT INTO tasks(account_id,outreach_id,title,description,priority,due_date)
         SELECT account_id,outreach_id,'Follow up after customer review',
          'Record decisions and next steps for meeting ' || id::text,'medium',
          (end_time AT TIME ZONE 'UTC')::date + 1 FROM booked
         WHERE provider='google' AND external_event_id IS NOT NULL
       ) SELECT * FROM booked`,
      [
        call.accountId,
        call.outreachId,
        call.provider,
        call.externalEventId,
        call.startTime,
        call.endTime,
        JSON.stringify(call.attendees),
        call.agenda,
        call.meetLink,
        call.createdBy,
        call.subject,
        call.eventLink,
      ]
    );
    return mapCall(r.rows[0]);
  }

  async listForAccount(accountId: string): Promise<ScheduledCall[]> {
    const r = await this.pool.query(
      "SELECT * FROM scheduled_calls WHERE account_id = $1 AND canceled_at IS NULL ORDER BY start_time DESC",
      [accountId]
    );
    return r.rows.map(mapCall);
  }

  /**
   * Upcoming scheduled calls for a user (start at or after `fromIso`), soonest
   * first. Used by the landing briefing's "Already prepared" section to name
   * actual scheduled call times.
   */
  async listUpcomingForUser(userId: string, fromIso: string, limit = 5): Promise<ScheduledCall[]> {
    const r = await this.pool.query(
      `SELECT * FROM scheduled_calls
        WHERE created_by = $1 AND canceled_at IS NULL AND start_time >= $2 AND external_event_id IS NOT NULL
        ORDER BY start_time ASC
        LIMIT $3`,
      [userId, fromIso, limit],
    );
    return r.rows.map(mapCall);
  }

  /** Latest scheduled-call end time for a user, used by EP7 to enforce a 30-minute gap. */
  async latestEndForUser(userId: string, fromIso: string): Promise<Date | null> {
    const r = await this.pool.query(
      `SELECT max(end_time) AS end_time FROM scheduled_calls
       WHERE created_by = $1 AND canceled_at IS NULL AND end_time >= $2`,
      [userId, fromIso]
    );
    const v = r.rows[0]?.end_time;
    return v ? (v as Date) : null;
  }
}

// ---------------------------------------------------------------------------

export class AuditSummaryRepository {
  constructor(private pool: Pool) {}

  async get(auditId: string): Promise<string | null> {
    const r = await this.pool.query("SELECT summary FROM audit_log_summaries WHERE audit_id = $1", [auditId]);
    return r.rows[0]?.summary ?? null;
  }

  async getMany(auditIds: string[]): Promise<Record<string, string>> {
    if (auditIds.length === 0) return {};
    const r = await this.pool.query(
      "SELECT audit_id, summary FROM audit_log_summaries WHERE audit_id = ANY($1::uuid[])",
      [auditIds]
    );
    const out: Record<string, string> = {};
    for (const row of r.rows) out[row.audit_id as string] = row.summary as string;
    return out;
  }

  async save(auditId: string, summary: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO audit_log_summaries (audit_id, summary) VALUES ($1, $2)
       ON CONFLICT (audit_id) DO UPDATE SET summary = EXCLUDED.summary, generated_at = now()`,
      [auditId, summary]
    );
  }
}

// ---------------------------------------------------------------------------

export type ThemePreference = "light";

export interface UserPreferences {
  userId: string;
  theme: ThemePreference;
  sidebarCollapsed: boolean;
  updatedAt: string;
}

export class UserPreferenceRepository {
  constructor(private pool: Pool) {}

  async get(userId: string): Promise<UserPreferences> {
    const r = await this.pool.query("SELECT * FROM user_preferences WHERE user_id = $1", [userId]);
    if (!r.rows[0]) {
      return { userId, theme: "light", sidebarCollapsed: false, updatedAt: new Date().toISOString() };
    }
    const row = r.rows[0];
    // Defensively map any historical "system" rows to "light".
    const theme: ThemePreference = "light";
    return {
      userId: row.user_id,
      theme,
      sidebarCollapsed: Boolean(row.sidebar_collapsed),
      updatedAt: (row.updated_at as Date).toISOString(),
    };
  }

  async save(userId: string, p: Partial<Pick<UserPreferences, "theme" | "sidebarCollapsed">>): Promise<UserPreferences> {
    await this.pool.query(
      `INSERT INTO user_preferences (user_id, theme, sidebar_collapsed)
       VALUES ($1, COALESCE($2, 'light'), COALESCE($3, false))
       ON CONFLICT (user_id) DO UPDATE SET
         theme = COALESCE($2, user_preferences.theme),
         sidebar_collapsed = COALESCE($3, user_preferences.sidebar_collapsed),
         updated_at = now()`,
      [userId, p.theme ?? null, p.sidebarCollapsed ?? null]
    );
    return this.get(userId);
  }
}
