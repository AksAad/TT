/**
 * Demo data seeder.
 * - Creates an admin user if missing.
 * - Seeds 12 sample accounts spanning industries, plan tiers, and risk
 *   trajectories (calm / amber / red).
 * - Seeds 30 days of realistic signal history per account so the scoring
 *   engine produces meaningful confidence and the drift agent has data.
 * - Recalculates scores, generates narratives + counterfactuals, and drafts
 *   outreach for the riskiest accounts so the briefing dashboard is populated.
 */
import { Pool } from "pg";
import { DEFAULT_CHURN_DEFINITIONS } from "@verakis/scoring";
import { loadConfig } from "./config";
import { runMigrations, defaultMigrationsDir } from "./db/migrate";
import { buildContainer } from "./container";
import { hashPassword } from "./http/auth";

const ADMIN_EMAIL = "admin@verakis.io";


interface SeedAccount {
  name: string;
  industry: string;
  geography: string;
  planTier: string;
  contractSizeBand: string;
  mrr: number;
  championName: string;
  renewalDays: number;
  qbrDays: number;
  profile: "red" | "amber" | "green";
}

const ACCOUNTS: SeedAccount[] = [
  { name: "Acme Robotics", industry: "Manufacturing", geography: "North America", planTier: "Enterprise", contractSizeBand: "Large", mrr: 18000, championName: "Priya Shah", renewalDays: 35, qbrDays: 9, profile: "red" },
  { name: "Northwind Logistics", industry: "Logistics", geography: "North America", planTier: "Enterprise", contractSizeBand: "Large", mrr: 24000, championName: "Mark Tan", renewalDays: 70, qbrDays: 20, profile: "red" },
  { name: "Helios Energy", industry: "Energy", geography: "EMEA", planTier: "Enterprise", contractSizeBand: "Large", mrr: 32000, championName: "Sven Olsen", renewalDays: 120, qbrDays: 45, profile: "amber" },
  { name: "Maple Health Network", industry: "Healthcare", geography: "North America", planTier: "Mid-Market", contractSizeBand: "Medium", mrr: 9500, championName: "Anita Rao", renewalDays: 25, qbrDays: 60, profile: "red" },
  { name: "BluePeak Analytics", industry: "Software", geography: "North America", planTier: "Mid-Market", contractSizeBand: "Medium", mrr: 7400, championName: "Jordan Liu", renewalDays: 200, qbrDays: 40, profile: "amber" },
  { name: "Cobalt Financial", industry: "Financial Services", geography: "EMEA", planTier: "Enterprise", contractSizeBand: "Large", mrr: 28000, championName: "Hannah Becker", renewalDays: 60, qbrDays: 12, profile: "amber" },
  { name: "Verdant Studios", industry: "Media", geography: "APAC", planTier: "Mid-Market", contractSizeBand: "Medium", mrr: 6200, championName: "Yuki Sato", renewalDays: 240, qbrDays: 80, profile: "green" },
  { name: "Pioneer Retail Group", industry: "Retail", geography: "North America", planTier: "Enterprise", contractSizeBand: "Large", mrr: 22000, championName: "Eric Bauer", renewalDays: 95, qbrDays: 30, profile: "green" },
  { name: "Lumen Education", industry: "Education", geography: "EMEA", planTier: "Mid-Market", contractSizeBand: "Medium", mrr: 5800, championName: "Mia Conti", renewalDays: 175, qbrDays: 90, profile: "green" },
  { name: "Orion Telecom", industry: "Telecommunications", geography: "APAC", planTier: "Enterprise", contractSizeBand: "Large", mrr: 31000, championName: "Raj Mehta", renewalDays: 50, qbrDays: 14, profile: "red" },
  { name: "Sierra Industrial", industry: "Manufacturing", geography: "North America", planTier: "Mid-Market", contractSizeBand: "Medium", mrr: 11200, championName: "Carla Diaz", renewalDays: 180, qbrDays: 22, profile: "amber" },
  { name: "Brightline Health", industry: "Healthcare", geography: "EMEA", planTier: "Enterprise", contractSizeBand: "Large", mrr: 19500, championName: "Felix Roux", renewalDays: 300, qbrDays: 65, profile: "green" },
];

interface SignalTarget {
  dau_wau_ratio: number;
  feature_adoption_pct: number;
  sessions_30d: number;
  days_since_last_login: number;
  open_ticket_count: number;
  avg_resolution_hours: number;
  latest_csat: number;
  champion_change: number;
  days_since_qbr: number;
  nps: number;
  renewal_days: number;
}

function targets(profile: "red" | "amber" | "green", renewalDays: number, qbrDays: number): SignalTarget {
  if (profile === "red") {
    return {
      dau_wau_ratio: 0.16,
      feature_adoption_pct: 38,
      sessions_30d: 22,
      days_since_last_login: 9,
      open_ticket_count: 6,
      avg_resolution_hours: 38,
      latest_csat: 2.6,
      champion_change: 1,
      days_since_qbr: 110,
      nps: 12,
      renewal_days: renewalDays,
    };
  }
  if (profile === "amber") {
    return {
      dau_wau_ratio: 0.35,
      feature_adoption_pct: 58,
      sessions_30d: 60,
      days_since_last_login: 3,
      open_ticket_count: 3,
      avg_resolution_hours: 18,
      latest_csat: 3.6,
      champion_change: 0,
      days_since_qbr: qbrDays,
      nps: 28,
      renewal_days: renewalDays,
    };
  }
  return {
    dau_wau_ratio: 0.58,
    feature_adoption_pct: 78,
    sessions_30d: 130,
    days_since_last_login: 1,
    open_ticket_count: 1,
    avg_resolution_hours: 7,
    latest_csat: 4.4,
    champion_change: 0,
    days_since_qbr: qbrDays,
    nps: 52,
    renewal_days: renewalDays,
  };
}

function noise(seed: number, day: number): number {
  // Deterministic pseudo-noise so the demo is reproducible.
  const x = Math.sin(seed * 9.301 + day * 1.7) * 10000;
  return (x - Math.floor(x)) - 0.5;
}

async function main(): Promise<void> {
  if(process.env.NODE_ENV==="production") throw new Error("Demo seeding is disabled in production.");
  const ADMIN_PASSWORD = process.env.VERAKIS_TEST_PASSWORD;
  if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 14 || Buffer.byteLength(ADMIN_PASSWORD) > 72) {
    throw new Error("Set VERAKIS_TEST_PASSWORD for this disposable workspace (14+ characters, up to 72 bytes).");
  }
  const config = loadConfig();
  const migrationPool = new Pool({ connectionString: config.DATABASE_URL });
  try {
    await runMigrations(migrationPool, defaultMigrationsDir());
  } finally {
    await migrationPool.end();
  }

  const c = await buildContainer(config);

  // Churn definitions (referenced by risk_scores via FK)
  for (let idx = 0; idx < DEFAULT_CHURN_DEFINITIONS.length; idx++) {
    const def = DEFAULT_CHURN_DEFINITIONS[idx];
    await c.repos.settings.upsertChurnDefinition({ ...def, active: idx === 0 });
  }

  // Admin user
  const existing = await c.repos.users.findByEmail(ADMIN_EMAIL);
  if (!existing) {
    await c.repos.users.create({
      email: ADMIN_EMAIL,
      name: "Demo Admin",
      role: "admin",
      passwordHash: hashPassword(ADMIN_PASSWORD),
    });
    console.log(`Created admin user ${ADMIN_EMAIL}`);
  } else {
    console.log(`Admin user already exists (${ADMIN_EMAIL})`);
  }

  // Accounts + signals
  const today = new Date();
  for (let i = 0; i < ACCOUNTS.length; i++) {
    const a = ACCOUNTS[i];
    const renewal = new Date(today.getTime() + a.renewalDays * 86400000);
    const qbr = new Date(today.getTime() + a.qbrDays * 86400000);
    const account = await c.repos.accounts.upsert({
      name: a.name,
      externalIds: { seed: a.name },
      industry: a.industry,
      geography: a.geography,
      planTier: a.planTier,
      contractSizeBand: a.contractSizeBand,
      mrr: a.mrr,
      championName: a.championName,
      renewalDate: renewal.toISOString().slice(0, 10),
      nextQbrDate: qbr.toISOString().slice(0, 10),
    });

    const tgt = targets(a.profile, a.renewalDays, a.qbrDays);
    // 30 days of history: linear walk toward target with noise
    for (let day = 29; day >= 0; day--) {
      const observedAt = new Date(today.getTime() - day * 86400000).toISOString();
      const progress = (29 - day) / 29; // 0 at start, 1 today
      const drift = a.profile === "red" ? 0.7 : a.profile === "amber" ? 0.5 : 0.3;
      const insert = async (type: keyof SignalTarget, base: number) => {
        const value = base + (tgt[type] - base) * progress + noise(i + (type as string).length, day) * drift * Math.abs(tgt[type] - base) * 0.15;
        await c.repos.signals.insert({
          accountId: account.id,
          type: type as string,
          value: Math.max(0, value),
          source: "seed",
          observedAt,
          metadata: {},
        });
      };
      const start = a.profile === "green" ? tgt : targets("green", a.renewalDays, a.qbrDays);
      await insert("dau_wau_ratio", start.dau_wau_ratio);
      await insert("feature_adoption_pct", start.feature_adoption_pct);
      await insert("sessions_30d", start.sessions_30d);
      await insert("days_since_last_login", start.days_since_last_login);
      await insert("open_ticket_count", start.open_ticket_count);
      await insert("avg_resolution_hours", start.avg_resolution_hours);
      await insert("latest_csat", start.latest_csat);
      await insert("days_since_qbr", start.days_since_qbr);
      await insert("nps", start.nps);
    }
    // Static-ish: champion_change and renewal_days are end-state only.
    const nowIso = today.toISOString();
    await c.repos.signals.insert({ accountId: account.id, type: "champion_change", value: tgt.champion_change, source: "seed", observedAt: nowIso, metadata: {} });
    await c.repos.signals.insert({ accountId: account.id, type: "renewal_days", value: tgt.renewal_days, source: "seed", observedAt: nowIso, metadata: {} });

    // Score + narrative + counterfactual
    const score = await c.services.scoring.recalculate(account.id);
    if (score.score >= 40) {
      await c.services.narratives.generate(account.id, score.id);
      await c.services.counterfactuals.generate(account.id, score.id);
    }
    if (score.score >= config.OUTREACH_RISK_THRESHOLD) {
      await c.services.outreach.generateDraft(account.id, score.id);
    }
    console.log(`  ${a.name}: score=${score.score} (${score.category})`);
  }

  c.scheduler.stop();
  await c.pool.end();
  console.log("Seed complete.");
  console.log(`\nLogin: ${ADMIN_EMAIL}`);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
