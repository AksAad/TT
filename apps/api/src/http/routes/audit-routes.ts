import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Container } from "../../container";

/**
 * P1 #15: friendly category filters. Each maps to a set of audit actions or a
 * predicate on the row. The DB query supports a single exact `action`; for
 * categories we filter in memory across a wider initial page. Pagination still
 * applies after filtering.
 */
const CATEGORIES = {
  user_actions: (r: { actorType: string }) => r.actorType === "user",
  agent_actions: (r: { actorType: string }) => r.actorType === "agent",
  approvals: (r: { approvalDecision: string | null }) => r.approvalDecision === "approved" || r.approvalDecision === "rejected",
  failures: (r: { outcome: string }) => r.outcome === "failure",
  outreach: (r: { action: string }) => r.action.startsWith("outreach."),
  tasks: (r: { action: string }) => r.action.startsWith("task."),
  meetings: (r: { action: string }) => r.action === "call.scheduled" || r.action.startsWith("call."),
} as const;
type CategoryKey = keyof typeof CATEGORIES;

export function registerAuditRoutes(app: FastifyInstance, c: Container): void {
  app.get("/api/v1/audit", async (req) => {
    const q = z
      .object({
        accountId: z.string().uuid().optional(),
        actorId: z.string().optional(),
        action: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        page: z.coerce.number().min(1).default(1),
        pageSize: z.coerce.number().min(1).max(200).default(50),
        // Comma-separated list of category keys, e.g. "outreach,approvals"
        categories: z.string().optional(),
      })
      .parse(req.query);

    if (!q.categories) {
      return c.repos.audit.query(q);
    }
    // When categories are requested, fetch a larger page from the DB and
    // filter in memory. We cap at 1000 to keep memory predictable; if a user
    // needs more, they should refine with action / date filters.
    const requested = q.categories
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is CategoryKey => Object.prototype.hasOwnProperty.call(CATEGORIES, s));
    const wide = await c.repos.audit.query({ ...q, page: 1, pageSize: 1000 });
    const matched = wide.items.filter((row) => requested.some((cat) => CATEGORIES[cat](row)));
    const start = (q.page - 1) * q.pageSize;
    return {
      items: matched.slice(start, start + q.pageSize),
      total: matched.length,
    };
  });

  // Static catalog for the SPA — keeps the chip labels in sync with the
  // backend predicates.
  app.get("/api/v1/audit/categories", async () => ({
    categories: [
      { key: "user_actions", label: "User actions" },
      { key: "agent_actions", label: "Agent actions" },
      { key: "approvals", label: "Approvals" },
      { key: "failures", label: "Failures" },
      { key: "outreach", label: "Outreach" },
      { key: "tasks", label: "Tasks" },
      { key: "meetings", label: "Meetings" },
    ],
  }));
}
