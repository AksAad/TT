/**
 * Agent Inbox (Phase B + C).
 *
 * Cross-account view of every action proposal sorted by Impact Score
 * (Risk × MRR × RenewalProximity). Tabs filter by lifecycle state:
 * pending / approved / rejected / blocked.
 *
 * Each card shows the proposal's rationale, supporting signals, expected
 * impact, and a tooltip on the Impact pill that explains how the score was
 * computed (CLAUDE.md: AI outputs must be explainable). Raw confidence scores
 * are intentionally not surfaced — we lead with revenue/impact framing instead.
 *
 * Approve / Reject / Edit-Before-Approve are wired through the API client.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api/client";
import type { ActionKind, InboxItem } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Empty, Loading } from "../components/States";
import { RejectDialog } from "../components/RejectDialog";
import { formatCurrency } from "../lib/format";

type Tab = "pending" | "approved" | "rejected" | "blocked";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "blocked", label: "Blocked" },
];

const KIND_LABEL: Record<ActionKind, string> = {
  "outreach.send_email": "Send outreach email",
  "schedule.book_call": "Book a call",
  "task.create": "Create task",
  "task.escalate": "Escalate task",
  "save.run_playbook": "Run save playbook",
  "crm.update_field": "Update CRM field",
};

function ImpactPill({ item }: { item: InboxItem }) {
  const c = item.impact.components;
  const tip =
    `Impact = Risk × MRR × Renewal proximity\n` +
    `risk ${(c.riskWeight * 100).toFixed(0)}% · ` +
    `mrr ${(c.mrrWeight * 100).toFixed(0)}% · ` +
    `renewal ${(c.renewalProximityWeight * 100).toFixed(0)}%` +
    (c.daysToRenewal !== null ? `\n${c.daysToRenewal} days to renewal` : "");
  const cls =
    item.impact.score >= 50 ? "risk-pill risk-red" : item.impact.score >= 25 ? "risk-pill risk-amber" : "risk-pill risk-green";
  return (
    <span className={cls} title={tip}>
      <span className="risk-dot" />
      {item.impact.score.toFixed(1)}
    </span>
  );
}

function RiskPill({ score }: { score: number }) {
  const cls = score >= 71 ? "risk-pill risk-red" : score >= 40 ? "risk-pill risk-amber" : "risk-pill risk-green";
  return (
    <span className={cls}>
      <span className="risk-dot" />
      {score}
    </span>
  );
}

export default function InboxPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [tab, setTab] = useState<Tab>("pending");
  const [error, setError] = useState<string | null>(null);
  const [actionState, setActionState] = useState<Record<string, "approving" | "rejecting" | null>>({});
  const [rejectTarget, setRejectTarget] = useState<{ proposalId: string; label?: string } | null>(null);
  const canApprove = user?.role === "cs_manager" || user?.role === "admin" || user?.role === "cs_leadership";

  const load = useMemo(
    () => async () => {
      setItems(null);
      setError(null);
      try {
        const r = await api.getInbox(tab);
        setItems(r.items);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "Failed to load inbox");
        setItems([]);
      }
    },
    [tab],
  );

  useEffect(() => {
    load();
  }, [load]);

  const onApprove = async (proposalId: string) => {
    setActionState((s) => ({ ...s, [proposalId]: "approving" }));
    try {
      await api.approveProposal(proposalId);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Approve failed");
    } finally {
      setActionState((s) => ({ ...s, [proposalId]: null }));
    }
  };

  const onReject = (proposalId: string) => {
    const item = items?.find((i) => i.id === proposalId);
    setRejectTarget({ proposalId, label: item ? KIND_LABEL[item.kind] : undefined });
  };

  const submitReject = async (reason: string) => {
    if (!rejectTarget) return;
    const { proposalId } = rejectTarget;
    setActionState((s) => ({ ...s, [proposalId]: "rejecting" }));
    try {
      await api.rejectProposal(proposalId, reason);
      await load();
      setRejectTarget(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Reject failed");
    } finally {
      setActionState((s) => ({ ...s, [proposalId]: null }));
    }
  };

  return (
    <section className="page" aria-label="Agent Inbox">
      <header className="page-head">
        <div>
          <h1>Agent Inbox</h1>
          <p className="muted">
            Recommendations across every account, ranked by impact (risk × MRR × renewal proximity).
          </p>
        </div>
      </header>

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`tab${tab === t.id ? " is-active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="panel" style={{ borderColor: "var(--risk-red)" }}>
          <strong>Error.</strong> {error}
        </div>
      )}

      {items === null ? (
        <Loading label="Loading inbox" />
      ) : items.length === 0 ? (
        <Empty
          label={`No ${tab} proposals`}
          hint={
            tab === "pending"
              ? "When agents recommend actions on at-risk accounts, they will appear here."
              : "Switch tabs to see proposals in other lifecycle states."
          }
        />
      ) : (
        <div className="stack">
          {items.map((item) => (
            <article key={item.id} className="proposal-card">
              <header className="proposal-card-head">
                <div>
                  <button
                    type="button"
                    className="link"
                    onClick={() => navigate(`/accounts/${item.account.id}`)}
                  >
                    {item.account.name}
                  </button>
                  <span className="muted" style={{ marginLeft: 12 }}>
                    {formatCurrency(item.account.mrr)} MRR ·{" "}
                    {item.account.renewalDate
                      ? `renews ${new Date(item.account.renewalDate).toLocaleDateString()}`
                      : "no renewal date"}
                  </span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <RiskPill score={item.riskScore} />
                  <ImpactPill item={item} />
                </div>
              </header>
              <div className="proposal-kind">{KIND_LABEL[item.kind]}</div>
              <p className="proposal-rationale">{item.rationale}</p>
              <div className="proposal-meta">
                {item.expectedImpact && (
                  <span className="muted">
                    Expected {item.expectedImpact.metric}: {item.expectedImpact.estimate} ({item.expectedImpact.basis})
                  </span>
                )}
              </div>
              {item.supportingSignals.length > 0 && (
                <div className="proposal-signals">
                  {item.supportingSignals.map((s) => (
                    <span key={s} className="chip">{s}</span>
                  ))}
                </div>
              )}
              {item.latestApproval && (
                <div className="muted" style={{ marginTop: 6 }}>
                  Decision: <strong>{item.latestApproval.decision}</strong> — {item.latestApproval.reason}
                </div>
              )}
              {tab === "pending" && canApprove && (
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn primary approve"
                    disabled={actionState[item.id] === "approving"}
                    onClick={() => onApprove(item.id)}
                  >
                    {actionState[item.id] === "approving" ? "Approving…" : "Approve"}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={actionState[item.id] === "rejecting"}
                    onClick={() => onReject(item.id)}
                  >
                    {actionState[item.id] === "rejecting" ? "Rejecting…" : "Reject"}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <RejectDialog
        open={rejectTarget !== null}
        planLabel={rejectTarget?.label}
        busy={
          rejectTarget !== null && actionState[rejectTarget.proposalId] === "rejecting"
        }
        onCancel={() => setRejectTarget(null)}
        onSubmit={(reason) => void submitReject(reason)}
      />
    </section>
  );
}
