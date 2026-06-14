/**
 * ADR-004 Phase 2/3 + Phase B (Approval Gateway v2).
 *
 *   GET  /api/v1/accounts/:id/proposals             list active proposals (readonly)
 *   POST /api/v1/accounts/:id/proposals             regenerate proposals (cs_manager+)
 *   POST /api/v1/proposals/:id/approve              standard approve via gateway
 *   POST /api/v1/proposals/:id/approve-with-edit    Edit-Before-Approve (cs_manager+)
 *   POST /api/v1/proposals/:id/reject               reject + reason
 *   GET  /api/v1/inbox                              cross-account inbox sorted by impact
 *
 * The Approval Gateway resolves the active policy and may auto-approve
 * (autonomous / approved_once) or block. Executors run only after the gateway
 * issues a positive decision. Every transition writes an audit row with the
 * extended Phase B columns (prompt/model/connector/evidence).
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { requireRole } from "../auth";
import { HeuristicRecommender } from "../../services/recommender";
import { computeImpact, sortByImpactDesc } from "../../services/impact-score";

export function registerProposalRoutes(app: FastifyInstance, c: Container): void {
  const recommender = new HeuristicRecommender();

  app.get("/api/v1/accounts/:id/proposals", async (req) => {
    const { id } = req.params as { id: string };
    const account = await c.repos.accounts.get(id);
    if (!account) throw Errors.notFound("Account", id);
    const proposals = await c.repos.proposals.listActiveForAccount(id);
    const approvals = await c.repos.proposalApprovals.listByProposalIds(proposals.map((p) => p.id));
    const byProposal = new Map(approvals.map((a) => [a.proposalId, a]));
    return {
      items: proposals.map((p) => ({ ...p, latestApproval: byProposal.get(p.id) ?? null })),
    };
  });

  app.post(
    "/api/v1/accounts/:id/proposals",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      const { id } = req.params as { id: string };
      const account = await c.repos.accounts.get(id);
      if (!account) throw Errors.notFound("Account", id);

      const [riskScore, narrative, counterfactual, outreach, tasks, calls, thresholdOverrides] =
        await Promise.all([
          c.repos.scores.latest(id),
          c.repos.narratives.latest(id),
          c.repos.counterfactuals.latest(id),
          c.repos.outreach.latest(id),
          c.repos.tasks.list({ accountId: id, status: "open" }),
          c.repos.scheduledCalls.listForAccount(id),
          c.repos.settings.get<{ outreachRiskThreshold?: number; criticalRiskThreshold?: number }>(
            "thresholds",
            {},
          ),
        ]);

      const thresholds = {
        outreachRiskThreshold:
          thresholdOverrides.outreachRiskThreshold ?? c.config.OUTREACH_RISK_THRESHOLD,
        criticalRiskThreshold:
          thresholdOverrides.criticalRiskThreshold ?? c.config.CRITICAL_RISK_THRESHOLD,
      };

      const proposals = recommender.propose(
        {
          accountId: id,
          riskScore,
          latestNarrative: narrative,
          latestCounterfactual: counterfactual,
          latestOutreach: outreach,
          openTasks: tasks,
          lastScheduledCallAt:
            calls.length === 0
              ? null
              : calls
                  .map((c2) => c2.createdAt)
                  .sort()
                  .pop() ?? null,
        },
        thresholds,
      );
      const persisted = await c.repos.proposals.createBatch(proposals);

      await c.audit.record({
        actorType: "user",
        actorId: req.user?.id ?? "system",
        action: "proposals.generated",
        trigger: "manual",
        accountId: id,
        inputs: { thresholds },
        outputs: { count: persisted.length, kinds: persisted.map((p) => p.kind) },
        approvalDecision: "not_required",
        outcome: "success",
      });

      return { items: persisted };
    },
  );

  // ---- Inbox: cross-account proposals sorted by Impact Score (Phase C) ----
  app.get("/api/v1/inbox", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const status = (req.query as { status?: string }).status ?? "pending";
    const rows = await c.repos.proposals.listActive();
    const approvals = await c.repos.proposalApprovals.listByProposalIds(rows.map((r) => r.id));
    const byProposal = new Map(approvals.map((a) => [a.proposalId, a]));

    const accounts = new Map(
      (await c.repos.accounts.list({ pageSize: 200 })).items.map((a) => [a.id, a]),
    );
    const scoreById = new Map<string, number>();
    for (const a of accounts.values()) {
      const s = await c.repos.scores.latest(a.id);
      if (s) scoreById.set(a.id, s.score);
    }
    const today = new Date();
    const enriched = rows
      .map((p) => {
        const account = accounts.get(p.accountId);
        if (!account) return null;
        const risk = scoreById.get(p.accountId) ?? 50;
        const impact = computeImpact({
          riskScore: risk,
          mrr: Number(account.mrr ?? 0),
          renewalDate: account.renewalDate,
          now: today,
        });
        const approval = byProposal.get(p.id) ?? null;
        return {
          ...p,
          latestApproval: approval,
          account: { id: account.id, name: account.name, mrr: Number(account.mrr ?? 0), renewalDate: account.renewalDate },
          riskScore: risk,
          impact,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .filter((x) => {
        if (status === "pending") return !x.latestApproval;
        if (status === "approved")
          return x.latestApproval && ["approved", "approved_once", "edited_approved", "autonomous"].includes(x.latestApproval.decision);
        if (status === "rejected") return x.latestApproval?.decision === "rejected";
        if (status === "blocked") return x.latestApproval?.decision === "blocked";
        return true;
      });
    return { items: sortByImpactDesc(enriched) };
  });

  // -------- Phase B: Approval gate with policies --------------------------

  app.post(
    "/api/v1/proposals/:id/approve",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = z.object({ note: z.string().max(2000).optional() }).parse(req.body ?? {});
      return runApprovalDispatch(c, id, req.user!.id, { note: body.note, edited: false });
    },
  );

  app.post(
    "/api/v1/proposals/:id/approve-with-edit",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = z
        .object({
          note: z.string().max(2000).optional(),
          payload: z.record(z.unknown()),
        })
        .parse(req.body);
      return runApprovalDispatch(c, id, req.user!.id, {
        note: body.note,
        edited: true,
        editedPayload: body.payload,
      });
    },
  );

  app.post(
    "/api/v1/proposals/:id/reject",
    { preHandler: requireRole("cs_manager") },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = z.object({ reason: z.string().min(1).max(2000) }).parse(req.body ?? {});
      const proposal = await c.repos.proposals.get(id);
      if (!proposal) throw Errors.notFound("Proposal", id);
      const approval = await c.repos.proposalApprovals.record({
        proposalId: id,
        decidedBy: req.user!.id,
        decision: "rejected",
        reason: body.reason,
      });
      await c.audit.record({
        actorType: "user",
        actorId: req.user!.id,
        action: "proposal.rejected",
        trigger: "manual",
        accountId: proposal.accountId,
        inputs: { proposalId: id, kind: proposal.kind },
        outputs: { reason: body.reason },
        approvalDecision: "rejected",
        outcome: "success",
      });
      return { approval };
    },
  );
}

// ----- helpers --------------------------------------------------------------

type DispatchOpts = {
  note?: string;
  edited: boolean;
  editedPayload?: Record<string, unknown>;
};

async function runApprovalDispatch(
  c: Container,
  proposalId: string,
  userId: string,
  opts: DispatchOpts,
): Promise<unknown> {
  const proposal = await c.repos.proposals.get(proposalId);
  if (!proposal) throw Errors.notFound("Proposal", proposalId);
  if (proposal.supersededBy !== null) {
    throw Errors.validation("This proposal has been superseded by a newer recommendation.", {
      proposalId,
    });
  }
  const prior = await c.repos.proposalApprovals.latestForProposal(proposalId);
  if (prior && prior.decision !== "rejected") {
    throw Errors.validation(`Proposal already has decision: ${prior.decision}`, { proposalId });
  }

  // Persist edit before gateway (so the trail exists even if executor fails).
  if (opts.edited && opts.editedPayload) {
    const before = proposal.payload;
    await c.repos.proposalEdits.insert({
      proposalId,
      editedBy: userId,
      beforePayload: before,
      afterPayload: opts.editedPayload,
      diffSummary: summariseDiff(before, opts.editedPayload),
    });
  }

  const gateway = await c.gateway.decideApprove({
    ownerUserId: userId,
    proposalId,
    kind: proposal.kind,
    accountId: proposal.accountId,
    note: opts.note,
    edited: opts.edited,
  });

  if (gateway.decision === "blocked") {
    const approval = await c.repos.proposalApprovals.record({
      proposalId,
      decidedBy: userId,
      decision: "blocked",
      reason: gateway.reason,
    });
    await c.audit.record({
      actorType: "user",
      actorId: userId,
      action: "proposal.blocked",
      trigger: "manual",
      accountId: proposal.accountId,
      inputs: { proposalId, policyId: gateway.policyId },
      outputs: { reason: gateway.reason },
      approvalDecision: "blocked",
      outcome: "failure",
    });
    return { approval, executor: { ok: false, reason: gateway.reason } };
  }

  const approval = await c.repos.proposalApprovals.record({
    proposalId,
    decidedBy: userId,
    decision: gateway.decision,
    reason: gateway.reason,
  });

  const correlationId = randomUUID();
  const effectivePayload = opts.editedPayload ?? proposal.payload;

  // Dispatch to executor by kind. Only outreach.send_email is wired in this
  // phase; other kinds record the approval and surface a clear "pending plugin"
  // outcome instead of pretending to execute.
  let executorResult: { ok: true; outreachId: string } | { ok: false; reason: string };
  let connectorTouched: string | null = null;
  let modelVersion: string | null = null;
  if (proposal.kind === "outreach.send_email") {
    const riskScoreId = (effectivePayload as { riskScoreId?: string }).riskScoreId;
    if (!riskScoreId) {
      executorResult = { ok: false, reason: "Proposal payload is missing riskScoreId." };
    } else {
      const draft = await c.services.outreach.generateDraft(proposal.accountId, riskScoreId);
      executorResult = { ok: true, outreachId: draft.id };
      modelVersion = c.config.AI_NARRATIVE_MODEL;
    }
  } else {
    executorResult = {
      ok: false,
      reason: `Executor for kind "${proposal.kind}" is not yet wired (Phase 4+).`,
    };
  }

  await c.audit.record({
    actorType: "user",
    actorId: userId,
    action: opts.edited ? "proposal.edited_approved" : "proposal.approved",
    trigger: "manual",
    accountId: proposal.accountId,
    inputs: {
      proposalId,
      kind: proposal.kind,
      policyId: gateway.policyId,
      edited: opts.edited,
      budgetAfter: gateway.budgetAfter,
    },
    outputs: executorResult,
    approvalDecision: gateway.decision,
    outcome: executorResult.ok ? "success" : "failure",
    correlationId,
    promptVersion: modelVersion ? "v1" : null,
    modelVersion,
    connectorId: connectorTouched,
    evidenceRefs: proposal.supportingSignals.map((s) => ({ signal: s })),
  });

  return { approval, executor: executorResult, gateway };
}

function summariseDiff(before: Record<string, unknown>, after: Record<string, unknown>): string {
  const changed: string[] = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const k of keys) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) changed.push(k);
  }
  return changed.length === 0 ? "no fields changed" : `changed: ${changed.join(", ")}`;
}
