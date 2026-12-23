import { Summary } from "../components/Summary";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useNavigate, useLocation } from "react-router-dom";
import { Communication } from "../components/Communication";
import { AccountIntelligence } from "../components/Intelligence";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import type { ActionKind, ActionProposal, AuditEntry, GoogleStatus, OutreachDraft, ScheduledCall, Signal, TaskPriority, TaskStatus } from "../api/types";
import { ErrorPanel } from "../components/ErrorPanel";
import { RiskBadge } from "../components/RiskBadge";
import { Sparkline } from "../components/Sparkline";
import { TrendChart } from "../components/TrendChart";
import { StatusChip } from "../components/StatusChip";
import { Empty, Loading } from "../components/States";
import { ScheduleCallModal } from "../components/ScheduleCallModal";
import { RejectDialog } from "../components/RejectDialog";
import { ExecutionResultCard } from "../components/ExecutionResultCard";
import { useMutation, useQuery } from "../hooks/useQuery";
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatDays,
  riskColor,
} from "../lib/format";

function daysUntil(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  const ms = d.getTime() - Date.now();
  return Math.round(ms / (1000 * 60 * 60 * 24));
}

function useCanManageAccount() {
  const {user}=useAuth();
  return !!user && user.role !== "readonly";
}

export function AccountDetailPage() {
  const canWrite = useCanManageAccount();
  const navigate = useNavigate();
  const fromList = useLocation().state?.fromAccounts;
  const back = <button className="btn ghost sm" style={{marginBottom:12}} onClick={() => fromList ? navigate(-1) : navigate("/accounts", {replace:true})}>← Back to accounts</button>;
  const { id = "" } = useParams<{ id: string }>();
  const { data, loading, error, refetch } = useQuery(() => api.getAccount(id), [id]);
  const calls = useQuery(() => api.getScheduledCalls(id), [id]);
  const google = useQuery(() => api.getGoogleStatus(), []);

  const recalc = useMutation(() => api.recalculateRisk(id));
  const generate = useMutation(() => api.generateOutreach(id));
  const [showSchedule, setShowSchedule] = useState(false);
  const [showFollowUp, setShowFollowUp] = useState(false);
  const outreachRef = useRef<HTMLDivElement>(null);

  if (loading) return <Loading label="Loading account…" />;
  if (error != null) return <>{back}<ErrorPanel error={error} onRetry={refetch} /></>;
  if (!data) return <Empty label="Account not found." />;

  const { account, riskScore, signals, scoreHistory, narrative, counterfactual, outreach, tasks } = data;

  function scrollToOutreach() {
    outreachRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function onGenerateOutreach() {
    const result = await generate.run();
    if (result) {
      refetch();
      setTimeout(scrollToOutreach, 200);
    }
  }

  const daysToRenewal = daysUntil(account.renewalDate);
  const renewalCountdown = daysToRenewal === null
    ? "—"
    : daysToRenewal < 0
      ? `${formatDays(Math.abs(daysToRenewal))} past`
      : formatDays(daysToRenewal);
  const nextActionText = (() => {
    if (counterfactual) {
      return `Recommended: ${counterfactual.currentState} → ${counterfactual.targetState}. Projected risk ${Math.round(counterfactual.projectedScore)}.`;
    }
    if (narrative) return narrative.text;
    return "No recommended action yet. Run a recalculation to generate a fresh recommendation.";
  })();
  const prefill = encodeURIComponent(`Run a full account review on ${account.name}.`);

  return (
    <div>
      {back}
      {recalc.error != null && <ErrorPanel error={recalc.error} onRetry={() => recalc.run().then((r) => r && refetch())} />}
      {generate.error != null && <ErrorPanel error={generate.error} />}

      <div className="acct-grid">
        {/* Above-the-fold: name + risk + KPIs + next action. */}
        <div className="acct-fold">
          <div className="acct-fold-head">
            <div className="acct-fold-head-row">
              <div>
                <h1 className="acct-name">{account.name}</h1>
                <div className="acct-meta" style={{ marginTop: 4 }}>
                  <span>{account.industry}</span>
                  <span className="sep">·</span>
                  <span>{account.geography}</span>
                  <span className="sep">·</span>
                  <span>{account.planTier}</span>
                  <span className="sep">·</span>
                  <span>{account.contractSizeBand}</span>
                </div>
              </div>
              <div className="acct-fold-revenue">
                {/* Revenue-first: MRR + renewal countdown lead, risk badge second. */}
                <div className="acct-fold-mrr">
                  <span className="acct-fold-mrr-value num">{formatCurrency(account.mrr)}</span>
                  <span className="acct-fold-mrr-label">{(riskScore?.score ?? -1)>=40 ? "MRR at risk" : "Monthly revenue"}</span>
                </div>
                <div className="acct-fold-renewal">
                  <span className="acct-fold-renewal-value num">{renewalCountdown}</span>
                  <span className="acct-fold-renewal-label">to renewal</span>
                </div>
                {riskScore && (
                  <div className="acct-fold-risk">
                    <RiskBadge score={riskScore.score} category={riskScore.category} large />
                    <span className="faint" style={{ fontSize: 11 }}>
                      {riskScore.primaryRiskFactor}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="acct-kpis">
              <div className="acct-kpi">
                <div className="acct-kpi-label">MRR</div>
                <div className="acct-kpi-value">{formatCurrency(account.mrr)}</div>
              </div>
              <div className="acct-kpi">
                <div className="acct-kpi-label">Renewal in</div>
                <div className="acct-kpi-value">{renewalCountdown}</div>
              </div>
              <div className="acct-kpi">
                <div className="acct-kpi-label">Renewal date</div>
                <div className="acct-kpi-value" style={{ fontSize: 13, fontWeight: 500 }}>{formatDate(account.renewalDate)}</div>
              </div>
              <div className="acct-kpi">
                <div className="acct-kpi-label">Champion</div>
                <div className="acct-kpi-value" style={{ fontSize: 13, fontWeight: 500 }}>{account.championName ?? "—"}</div>
              </div>
              <div className="acct-kpi">
                <div className="acct-kpi-label">Next QBR</div>
                <div className="acct-kpi-value" style={{ fontSize: 13, fontWeight: 500 }}>{formatDate(account.nextQbrDate)}</div>
              </div>
            </div>

            <div className="row-actions">
              {canWrite && <><button
                type="button"
                className="btn sm"
                disabled={recalc.pending}
                onClick={async () => {
                  const result = await recalc.run();
                  if (result) refetch();
                }}
              >
                {recalc.pending ? "Recalculating…" : "Recalculate risk"}
              </button>
              <button type="button" className="btn sm" disabled={generate.pending || outreach !== null} onClick={onGenerateOutreach}>
                {generate.pending ? "Generating…" : "Generate outreach"}
              </button>
              <button type="button" className="btn sm" onClick={() => setShowSchedule(true)}>
                Schedule call
              </button>
              <button type="button" className="btn sm" onClick={() => setShowFollowUp(true)}>
                Create task
              </button></>}
              <Link className="btn sm" to={`/?prefill=${prefill}`}>
                Run Verakion on this account
              </Link>
            </div>
          </div>

          <div className="acct-next-action">
            <h3 className="acct-next-action-title">Next recommended action</h3>
            <p className="acct-next-action-body"><Summary text={nextActionText} /></p>
            {counterfactual && riskScore && (
              <div className="muted" style={{ fontSize: 12 }}>
                Risk{" "}
                <span className="num">{Math.round(riskScore.score)}</span> →{" "}
                <span className="num">{Math.round(counterfactual.projectedScore)}</span>
                {" "}(<Summary text={counterfactual.expectedImpact} />)
              </div>
            )}
          </div>
        </div>
      </div>

      <AccountIntelligence key={id} accountId={account.id} />

      {/* Section 1 — Why at risk: narrative + top 3 risk drivers. */}
      <div className="acct-grid" style={{ marginTop: 16 }}>
        <div className="acct-section half">
          <div className="panel" style={{ margin: 0, height: "100%" }}>
            <h2 className="section-label">Why at risk</h2>
            {narrative ? (
              <>
                <p className="ai-text ai-block" style={{ margin: "0 0 8px" }}><Summary text={narrative.text} /></p>
                <p className="faint" style={{ fontSize: 11, margin: 0 }}>
                  {narrative.generatedBy} · {formatDateTime(narrative.createdAt)}
                </p>
              </>
            ) : (
              <Empty label="No narrative generated yet." hint="Click Recalculate risk above to generate one." />
            )}
          </div>
        </div>
        <div className="acct-section half">
          <div className="panel" style={{ margin: 0, height: "100%" }}>
            <h2 className="section-label">Top risk drivers</h2>
            <TopRiskDrivers signals={signals} />
          </div>
        </div>
      </div>

      {/* Section 2 — Engagement trend + key metrics. */}
      <div className="panel" style={{ marginTop: 0 }}>
        <h2 className="section-label">Engagement trend</h2>
        <div className="eng-grid">
          <div>
            {scoreHistory.length === 0 ? (
              <div style={{ padding: 12 }}>
                <Sparkline points={[{ value: 0 }, { value: 0 }]} height={120} />
                <p className="faint" style={{ fontSize: 11, marginTop: 6 }}>No score history yet.</p>
              </div>
            ) : (
              <TrendChart
                points={scoreHistory.map((p) => ({
                  date: p.calculatedAt,
                  value: p.score,
                  color: riskColor(p.category),
                }))}
                fixedMin={0}
                fixedMax={100}
                height={160}
                ariaLabel="Historical risk score"
              />
            )}
          </div>
          <KeyMetricsSummary signals={signals} />
        </div>
      </div>

      {/* Section 3 — Recommended actions. */}
      <ProposalsPanel accountId={id} />

      {/* Section 4 — Open tasks. */}
      <TasksPanel accountId={id} tasks={tasks} onChanged={refetch} />

      <Communication key={"mail-"+id} accountId={account.id} onCallsChanged={calls.refetch} />
      {/* Section 5 — Recent outreach + scheduled calls. */}
      <div ref={outreachRef}>
        <OutreachPanel accountId={id} outreach={outreach} googleConnected={google.data?.connected ?? false} onChanged={refetch} />
      </div>
      <ScheduledCallsPanel calls={calls.data?.items ?? []} loading={calls.loading}
        error={calls.error} onRetry={calls.refetch} onSchedule={canWrite ? () => setShowSchedule(true) : undefined} />

      {/* Full signals reference table — denser, below the fold. */}
      <SignalsCard signals={signals} />

      {/* Section 6 — Audit (collapsed by default). */}
      <AccountAuditPanel accountId={id} />
      <div id="account-logs" />

      {showSchedule && (
        <ScheduleCallModal
          accountId={id}
          accountName={account.name}
          outreachId={outreach?.id ?? null}
          googleConnected={google.data?.connected ?? false}
          onClose={() => setShowSchedule(false)}
          onCreated={() => {
            setShowSchedule(false);
            calls.refetch();
          }}
        />
      )}

      {showFollowUp && (
        <FollowUpTaskModal
          accountId={id}
          onClose={() => setShowFollowUp(false)}
          onCreated={() => {
            setShowFollowUp(false);
            refetch();
          }}
        />
      )}
    </div>
  );
}

const signalNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function signalUnit(signal: Signal) {
  // Older workspaces can contain these aliases among newer catalog entries.
  if (["dau_wau_ratio","feature_adoption","feature_adoption_index"].includes(signal.type)) return "ratio";
  if (signal.type === "feature_adoption_pct") return "percent";
  if (signal.type === "overdue_days") return "days";
  return signal.unit;
}

function signalLabel(signal: Signal) {
  if (signal.label && signal.label !== signal.type) return signal.label;
  return signal.type.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
}

function formatSignalValue(signal: Signal, value = signal.value): string {
  if (!Number.isFinite(value)) return "Unavailable";
  if (signal.type === "latest_csat" || signal.type === "csat") return signalNumber.format(value) + "/5";
  if (signal.type === "champion_change") return value === 0 ? "Stable" : "Changed";
  switch (signalUnit(signal)) {
    case "ratio": return signalNumber.format(value * 100) + "%";
    case "percent": return signalNumber.format(value) + "%";
    case "hours": return signalNumber.format(value) + " h";
    case "days": return signalNumber.format(value) + (Math.abs(value) === 1 ? " day" : " days");
    case "boolean": return value ? "Yes" : "No";
    case "count": return signal.category === "custom" ? signalNumber.format(value) : Math.round(value).toLocaleString("en-US");
    default: return signalNumber.format(value);
  }
}

function SignalChange({ signal }: { signal: Signal }) {
  const { previousValue, value, direction } = signal;
  if (previousValue == null) return <span className="muted">First reading</span>;
  if (!Number.isFinite(value) || !Number.isFinite(previousValue)) return <span className="muted">Unavailable</span>;
  const unit = signalUnit(signal);
  const whole = unit === "count" && signal.category !== "custom";
  const delta = whole ? Math.round(value) - Math.round(previousValue) : (value - previousValue) * (unit === "ratio" ? 100 : 1);
  if (delta === 0) return <span className="muted">No change</span>;
  const suffix = unit === "percent" || unit === "ratio" ? " pp" : unit === "hours" ? " h" : unit === "days" ? " d" : "";
  const worse = (delta > 0) === (direction === "increases_risk");
  const color = !direction ? "var(--fg-muted)" : worse ? "var(--risk-red)" : "var(--risk-green)";
  const amount = Math.abs(delta) < 0.005 ? "<0.01" : signalNumber.format(Math.abs(delta));
  return <span style={{ color, fontWeight: 500 }} title={suffix === " pp" ? "Change in percentage points" : undefined}>
    {unit === "boolean" ? "Changed" : (delta > 0 ? "+" : "−") + amount + suffix}
  </span>;
}

function TopRiskDrivers({ signals }: { signals: Signal[] }) {
  // Pick the canonical signals with the biggest delta vs. previous value, weighted
  // toward signals known to drive churn (logins, tickets, CSAT, NPS, adoption).
  const weights: Record<string, number> = {
    days_since_last_login: 1.6,
    open_ticket_count: 1.4,
    csat: 1.3,
    latest_csat: 1.3,
    feature_adoption_pct: 1.2,
    nps: 1.2,
    feature_adoption_index: 1.2,
    feature_adoption: 1.2,
    dau_wau_ratio: 1.1,
    sessions_30d: 1.0,
    avg_resolution_hours: 1.0,
    champion_change: 1.5,
  };
  const scored = signals
    .map((s) => {
      const w = weights[s.type] ?? 0.8;
      const prev = s.previousValue ?? s.value;
      const delta = s.value - prev;
      // For metrics where higher is worse, positive delta = worse. For others
      // (CSAT, NPS, adoption), negative delta = worse. Normalise the sign so
      // bigger magnitudes always mean "more risky".
      const inversed = s.direction === "decreases_risk" ? -delta : delta;
      return { s, score: w * Math.abs(inversed), delta: inversed };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (scored.length === 0 || scored.every((x) => x.score === 0)) {
    return <Empty label="Not enough signal history to rank drivers." hint="Drivers appear once previous-value comparisons are available." />;
  }

  return (
    <div>
      {scored.map(({ s }) => {
        const label = signalLabel(s);
        const valueLabel = formatSignalValue(s);
        const prevLabel = s.previousValue == null ? "—" : formatSignalValue(s, s.previousValue);
        return (
          <div key={s.type} className="risk-driver">
            <div style={{ minWidth: 0 }}>
              <div className="risk-driver-label">{label}</div>
              <div className="risk-driver-sub">
                {valueLabel} (was {prevLabel})
              </div>
            </div>
            <div className="risk-driver-delta num"><SignalChange signal={s}/></div>
          </div>
        );
      })}
    </div>
  );
}

function KeyMetricsSummary({ signals }: { signals: Signal[] }) {
  const find = (type: string) => signals.find((s) => s.type === type);
  const sessions = find("sessions_30d");
  const lastLogin = find("days_since_last_login");
  const tickets = find("open_ticket_count");
  const csat = find("latest_csat") ?? find("csat");

  return (
    <div className="metric-stack">
      <div className="metric-row">
        <span className="metric-row-label">Sessions (30d)</span>
        <span className="metric-row-value">{sessions ? formatSignalValue(sessions) : "—"}</span>
      </div>
      <div className="metric-row">
        <span className="metric-row-label">Last login</span>
        <span className="metric-row-value">
          {lastLogin ? `${formatSignalValue(lastLogin)} ago` : "—"}
        </span>
      </div>
      <div className="metric-row">
        <span className="metric-row-label">Open tickets</span>
        <span className="metric-row-value">{tickets ? formatSignalValue(tickets) : "—"}</span>
      </div>
      <div className="metric-row">
        <span className="metric-row-label">CSAT</span>
        <span className="metric-row-value">{csat ? formatSignalValue(csat) : "—"}</span>
      </div>
    </div>
  );
}

export function SignalsCard({ signals }: { signals: Signal[] }) {
  const order = ["product", "support", "relationship", "billing", "custom"];
  const rows = [...signals].sort((a,b) => order.indexOf(a.category) - order.indexOf(b.category) ||
    signalLabel(a).localeCompare(signalLabel(b)));
  return (
    <section className="panel" aria-labelledby="account-signals-heading">
      <h2 id="account-signals-heading" className="section-label">Signals</h2>
      {rows.length === 0 ? <Empty label="No signals recorded for this account." /> : <>
        <div className="table-wrap" style={{ boxShadow: "none" }}>
          <table className="data" aria-label="Account signals">
            <thead>
              <tr>
                <th>Signal</th>
                <th className="num">Value</th>
                <th className="num">Previous</th>
                <th className="num">Change</th>
                <th>Last observed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(signal => (
                <tr key={signal.type}>
                  <td style={{overflowWrap:"anywhere", minWidth:140}}>
                    <div className="signal-row-label">{signalLabel(signal)}</div>
                    <div className="muted" style={{fontSize:12, marginTop:2}}>
                      {signal.category.replace(/^./, c => c.toUpperCase())}{signal.source && " · " + signal.source}
                    </div>
                  </td>
                  <td className="num" style={{whiteSpace:"nowrap",fontWeight:600}} title={String(signal.value)}>
                    {formatSignalValue(signal)}
                  </td>
                  <td className="num" style={{whiteSpace:"nowrap", color:"var(--fg-muted)"}} title={signal.previousAt ? formatDateTime(signal.previousAt) : undefined}>
                    {signal.previousValue == null ? "—" : formatSignalValue(signal, signal.previousValue)}
                  </td>
                  <td className="num" style={{whiteSpace:"nowrap"}}><SignalChange signal={signal}/></td>
                  <td><time dateTime={signal.observedAt} title={formatDateTime(signal.observedAt)}>{formatDate(signal.observedAt)}</time></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{fontSize:12, margin:"12px 0 0"}}>
          Change compares the two latest readings. Percentages change in percentage points (pp).
        </p>
      </>}
    </section>
  );
}

function AccountAuditPanel({ accountId }: { accountId: string }) {
  const [open, setOpen] = useState(false);
  const { data, loading, error, refetch } = useQuery(
    () => (open ? api.getAudit({ accountId, page: 1, pageSize: 20 }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 20 })),
    [accountId, open],
  );
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    if (!data || data.items.length === 0) return;
    let canceled = false;
    const ids = data.items.map((e) => e.id);
    (async () => {
      try {
        const batch = await api.getAuditSummariesBatch(ids);
        if (canceled) return;
        setSummaries((prev) => ({ ...prev, ...batch.existing }));
        const missing = ids.filter((id) => !(id in batch.existing));
        for (const id of missing) {
          if (canceled) break;
          setPending((p) => new Set(p).add(id));
          try {
            const result = await api.getAuditSummary(id);
            if (canceled) break;
            setSummaries((prev) => ({ ...prev, [id]: result.summary }));
          } catch {
            // ignore
          } finally {
            setPending((p) => {
              const n = new Set(p);
              n.delete(id);
              return n;
            });
          }
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      canceled = true;
    };
  }, [data, open]);

  return (
    <div className="panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <h2 className="section-label" style={{ margin: 0 }}>Audit trail</h2>
        <button type="button" className="btn sm ghost" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {!open && (
        <p className="faint" style={{ fontSize: 12, margin: "8px 0 0" }}>
          Immutable record of actions taken on this account. Click Show to load.
        </p>
      )}
      {open && error != null && <ErrorPanel error={error} onRetry={refetch} />}
      {open && loading && <Loading label="Loading audit…" />}
      {open && data && data.items.length === 0 && <Empty label="No audit entries for this account." />}
      {open && data && data.items.length > 0 && (
        <div className="table-wrap" style={{ border: "none", marginTop: 12 }}>
          <table className="data">
            <thead>
              <tr>
                <th className="num">When</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Decision</th>
                <th>Outcome</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry: AuditEntry) => (
                <tr key={entry.id}>
                  <td className="num">{formatDateTime(entry.timestamp)}</td>
                  <td>
                    <span className="chip">{entry.actorType}</span>
                  </td>
                  <td className="num">{entry.action}</td>
                  <td>{entry.approvalDecision ? <StatusChip value={entry.approvalDecision} /> : <span className="faint">—</span>}</td>
                  <td>{entry.outcome ? <StatusChip value={entry.outcome} /> : <span className="faint">—</span>}</td>
                  <td style={{ fontSize: 11, maxWidth: 360 }}>
                    {summaries[entry.id] ? (
                      <span>{summaries[entry.id]}</span>
                    ) : pending.has(entry.id) ? (
                      <span className="faint">Generating…</span>
                    ) : (
                      <span className="faint">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FollowUpTaskModal({
  accountId,
  onClose,
  onCreated,
}: {
  accountId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [owner, setOwner] = useState("");
  const create = useMutation(() =>
    api.createTask({
      accountId,
      title,
      description: description || undefined,
      priority,
      dueDate: dueDate || undefined,
      suggestedOwner: owner || undefined,
    }),
  );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const result = await create.run();
    if (result) onCreated();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Create follow-up task</h3>
        {create.error != null && <ErrorPanel error={create.error} />}
        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="fu-title">Title</label>
            <input id="fu-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="form-row">
            <div className="field">
              <label htmlFor="fu-priority">Priority</label>
              <select id="fu-priority" className="select" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                {(["low", "medium", "high", "critical"] as TaskPriority[]).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="fu-due">Due date</label>
              <input id="fu-due" className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="fu-owner">Suggested owner</label>
              <input id="fu-owner" className="input" value={owner} onChange={(e) => setOwner(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="fu-desc">Description</label>
            <textarea id="fu-desc" className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="btn sm" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={create.pending}>
              {create.pending ? "Creating…" : "Create task"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function callLink(value: string | null, host: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    // Calendar sometimes returns its legacy www.google.com/calendar/event URL.
    if (host === "calendar.google.com" && url.hostname === "www.google.com" && url.pathname.startsWith("/calendar/event")) {
      url.hostname = host;
    }
    return url.hostname === host ? url.href : null;
  } catch { return null; }
}

function CallRow({ call }: { call: ScheduledCall }) {
  const google = call.provider === "google";
  const teams = call.provider === "teams_deeplink";
  const provider = google ? "Google Calendar" : teams ? "Microsoft Teams" : "Outlook";
  const booked = google && !!call.externalEventId;
  const calendar = google && callLink(call.eventLink, "calendar.google.com");
  const meet = booked && callLink(call.meetLink, "meet.google.com");
  const prepared = !google && callLink(call.deepLink ?? call.meetLink, teams ? "teams.microsoft.com" : "outlook.office.com");
  const agenda = call.agenda?.trim();
  const title = call.subject?.trim() || agenda?.split(/\r?\n/)[0] || provider + " meeting";
  const sameDay = formatDate(call.startTime) === formatDate(call.endTime);
  const start = formatDateTime(call.startTime);
  const end = formatDateTime(call.endTime);
  const duration = Math.round((Date.parse(call.endTime) - Date.parse(call.startTime)) / 60000);
  return (
    <tr>
      <td style={{minWidth:180, overflowWrap:"anywhere"}}>
        <strong>{title}</strong>
        {call.attendees.length > 0 && <div className="muted" style={{fontSize:12, marginTop:4}}>{call.attendees.join(", ")}</div>}
        {agenda && agenda !== title && <details style={{marginTop:4}}>
          <summary className="muted" style={{cursor:"pointer",fontSize:12}}>Agenda</summary>
          <div style={{whiteSpace:"pre-line",marginTop:6}}>{agenda}</div>
        </details>}
      </td>
      <td style={{fontVariantNumeric:"tabular-nums", whiteSpace:"nowrap"}}>
        <time dateTime={call.startTime}>{formatDate(call.startTime)}</time>
        <div className="muted" style={{fontSize:12,marginTop:4}}>
          {start.slice(-5)}–{sameDay ? end.slice(-5) : end}{duration > 0 && " · " + duration + " min"}
        </div>
      </td>
      <td style={{whiteSpace:"nowrap"}}>
        <div>{provider}</div>
        <div style={{fontSize:12,marginTop:4,color:booked ? "var(--risk-green)" : "var(--fg-muted)"}}>
          {booked ? Date.parse(call.endTime) < Date.now() ? "Past booking" : "Booked" : prepared ? "Link prepared" : "Unconfirmed"}
        </div>
      </td>
      <td>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
          {meet && <a href={meet} className="btn sm" target="_blank" rel="noopener noreferrer">Google Meet</a>}
          {calendar && <a href={calendar} className="btn sm ghost" target="_blank" rel="noopener noreferrer">Calendar</a>}
          {prepared && <a href={prepared} className="btn sm" target="_blank" rel="noopener noreferrer">Open in {teams ? "Teams" : "Outlook"}</a>}
          {!meet && !calendar && !prepared && <span className="muted">No saved link</span>}
        </div>
      </td>
    </tr>
  );
}

export function ScheduledCallsPanel({ calls, loading, error, onRetry, onSchedule }: {
  calls: ScheduledCall[];
  loading: boolean;
  error?: unknown;
  onRetry?: () => void;
  onSchedule?: () => void;
}) {
  const now = Date.now();
  const ordered = [...calls].sort((a,b) => {
    const pastA = Date.parse(a.endTime) < now;
    const pastB = Date.parse(b.endTime) < now;
    return pastA !== pastB ? Number(pastA) - Number(pastB) :
      (Date.parse(a.startTime) - Date.parse(b.startTime)) * (pastA ? -1 : 1);
  });
  return (
    <section className="panel" aria-labelledby="scheduled-calls-heading">
      <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:12}}>
        <h2 id="scheduled-calls-heading" className="section-label" style={{margin:0}}>Scheduled calls</h2>
        <span className="muted" style={{fontSize:12,marginRight:"auto"}}>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
        {onRetry && !error && <button type="button" className="btn ghost sm" disabled={loading} onClick={onRetry}>Refresh calls</button>}
        {onSchedule && <button type="button" className="btn sm" onClick={onSchedule}>Schedule call</button>}
      </div>
      {error != null ? <ErrorPanel error={error} onRetry={onRetry}/> :
        loading ? <Loading label="Loading calls…" /> :
        calls.length === 0 ? <Empty label="No calls scheduled for this account." /> : <>
          <div className="table-wrap" style={{boxShadow:"none"}}>
            <table className="data" aria-label="Account calls">
              <thead><tr><th>Subject</th><th>When</th><th>Provider</th><th>Links</th></tr></thead>
              <tbody>{ordered.map(call => <CallRow key={call.id} call={call}/>)}</tbody>
            </table>
          </div>
          {calls.some(call => call.provider !== "google") &&
            <p className="muted" style={{fontSize:12,margin:"12px 0 0"}}>Prepared links open a draft. Send the invitation in the calendar app to complete the booking.</p>}
        </>}
    </section>
  );
}

/**
 * Map a `generation_source` value to a human label + visual variant.
 * Returns `null` when no provenance is available so callers can opt out of
 * rendering the pill rather than showing "Unknown".
 */
function describeOutreachSource(
  outreach: OutreachDraft | null,
): { label: string; variant: "llm" | "fallback" } | null {
  const inputs = outreach?.reasoningInputs;
  if (!inputs) return null;
  const source = inputs.generationSource;
  if (!source) return null;
  const model = typeof inputs.modelVersion === "string" ? inputs.modelVersion : null;
  if (source === "llm") {
    return { label: model ? `${model} · LLM` : "LLM-generated", variant: "llm" };
  }
  if (source === "deterministic_fallback") {
    return { label: "Template fallback", variant: "fallback" };
  }
  // Pass through unknown source labels verbatim but mark them as fallback-ish.
  return { label: String(source), variant: "fallback" };
}

function OutreachSourcePill({ outreach }: { outreach: OutreachDraft | null }) {
  const meta = describeOutreachSource(outreach);
  if (!meta) return null;
  return (
    <span
      className={`outreach-source-pill outreach-source-${meta.variant}`}
      title={
        meta.variant === "llm"
          ? "Generated by an LLM. Review carefully before sending."
          : "Generated by a deterministic template (LLM unavailable or skipped)."
      }
    >
      {meta.label}
    </span>
  );
}

function OutreachPanel({
  accountId,
  outreach,
  googleConnected,
  onChanged,
}: {
  accountId: string;
  outreach: OutreachDraft | null;
  googleConnected: boolean;
  onChanged: () => void;
}) {
  const canWrite = useCanManageAccount();
  const [subject, setSubject] = useState(outreach?.subject ?? "");
  const [body, setBody] = useState(outreach?.body ?? "");
  const [note, setNote] = useState("");
  const [deliveryRecipient, setDeliveryRecipient] = useState("");
  const [askingRecipient, setAskingRecipient] = useState(false);

  useEffect(() => {
    setSubject(outreach?.subject ?? "");
    setBody(outreach?.body ?? "");
  }, [outreach?.id, outreach?.subject, outreach?.body]);

  const generate = useMutation(() => api.generateOutreach(accountId));
  const save = useMutation(() => api.updateOutreach(outreach!.id, { subject, body }));
  const decide = useMutation((decision: "approved" | "rejected") =>
    api.approveOutreach(accountId, { outreachId: outreach!.id, decision, note: note || undefined }),
  );
  const deliver = useMutation((channel: "gmail" | "outlook_mailto", to: string) =>
    api.deliverOutreach(outreach!.id, { channel, to }),
  );

  const mutationError = generate.error ?? save.error ?? decide.error ?? deliver.error;
  const decided = outreach?.status === "approved" || outreach?.status === "rejected" || outreach?.status === "sent";
  const canDeliver = outreach?.status === "approved" || outreach?.status === "sent";
  const dirty = outreach !== null && (subject !== outreach.subject || body !== outreach.body);

  async function onDeliver(channel: "gmail" | "outlook_mailto") {
    if (!outreach) return;
    const recipient = deliveryRecipient.trim() || window.prompt("Recipient email") || "";
    if (!recipient) {
      setAskingRecipient(true);
      return;
    }
    setDeliveryRecipient(recipient);
    const result = await deliver.run(channel, recipient);
    if (!result) return;
    if (channel === "gmail") {
      window.open(result.openUrl, "_blank", "noopener");
    } else {
      window.location.href = result.openUrl;
    }
    setAskingRecipient(false);
  }

  return (
    <div className="panel">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <h2 className="section-label" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
          Outreach {outreach && <StatusChip value={outreach.status} />}
          <OutreachSourcePill outreach={outreach} />
        </h2>
        {canWrite && !outreach && (
          <button
            type="button"
            className="btn"
            disabled={generate.pending}
            onClick={async () => {
              const result = await generate.run();
              if (result) onChanged();
            }}
          >
            {generate.pending ? "Generating…" : "Generate outreach draft"}
          </button>
        )}
      </div>

      {mutationError != null && <ErrorPanel error={mutationError} />}

      {!outreach && <Empty label="No outreach draft exists for this account." />}

      {outreach && (
        <>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="outreach-subject">Subject</label>
            <input
              id="outreach-subject"
              className={`input${outreach?.status === "draft" ? " ai-text" : ""}`}
              value={subject}
              disabled={decided || !canWrite}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="outreach-body">
              Body
              {outreach?.status === "draft" && <span className="ai-indicator">AI draft</span>}
            </label>
            <textarea
              id="outreach-body"
              className={`textarea${outreach?.status === "draft" ? " ai-text ai-block" : ""}`}
              rows={20}
              style={{ minHeight: 360 }}
              value={body}
              disabled={decided || !canWrite}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>

          {decided || !canWrite ? (
            <>
              <p className="muted" style={{ margin: 0 }}>
                <StatusChip value={outreach.status} />{" "}
                {outreach.approvedBy
                  ? `by ${outreach.approvedBy} at ${formatDateTime(outreach.approvedAt)}`
                  : `Created ${formatDateTime(outreach.createdAt)}`}
              </p>
              {canWrite && canDeliver && (
                <div style={{ marginTop: 10 }}>
                  {askingRecipient && (
                    <div className="field">
                      <label htmlFor="deliver-to">Recipient email</label>
                      <input
                        id="deliver-to"
                        className="input"
                        type="email"
                        value={deliveryRecipient}
                        onChange={(e) => setDeliveryRecipient(e.target.value)}
                        placeholder="champion@customer.com"
                      />
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={deliver.pending || !googleConnected}
                      title={googleConnected ? undefined : "Connect Google in Settings to send via Gmail"}
                      onClick={() => onDeliver("gmail")}
                    >
                      {deliver.pending ? "Opening…" : "Open in Gmail"}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={deliver.pending}
                      onClick={() => onDeliver("outlook_mailto")}
                    >
                      {deliver.pending ? "Opening…" : "Open in Outlook"}
                    </button>
                  </div>
                  <div className="disclaimer">AI-generated and reviewed before sending — never auto-sent.</div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="notice">
                Human approval checkpoint: approving authorizes this outreach to be sent to the customer. Nothing is
                sent without explicit approval.
              </div>
              <div className="field">
                <label htmlFor="outreach-note">Decision note (optional)</label>
                <input
                  id="outreach-note"
                  className="input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Why are you approving or rejecting?"
                />
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn"
                  disabled={!dirty || save.pending}
                  onClick={async () => {
                    const result = await save.run();
                    if (result) onChanged();
                  }}
                >
                  {save.pending ? "Saving…" : "Save edits"}
                </button>
                <button
                  type="button"
                  className="btn approve"
                  disabled={decide.pending || dirty}
                  title={dirty ? "Save your edits before approving" : undefined}
                  onClick={async () => {
                    const result = await decide.run("approved");
                    if (result) onChanged();
                  }}
                >
                  {decide.pending ? "Submitting…" : "Approve"}
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={decide.pending}
                  onClick={async () => {
                    const result = await decide.run("rejected");
                    if (result) onChanged();
                  }}
                >
                  Reject
                </button>
                {dirty && <span className="faint" style={{ alignSelf: "center" }}>Unsaved edits — save before approving.</span>}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

const PRIORITIES: TaskPriority[] = ["low", "medium", "high", "critical"];
const NEXT_STATUS: Partial<Record<TaskStatus, TaskStatus>> = {
  open: "in_progress",
  in_progress: "done",
};

function TasksPanel({
  accountId,
  tasks,
  onChanged,
}: {
  accountId: string;
  tasks: import("../api/types").Task[];
  onChanged: () => void;
}) {
  const canWrite = useCanManageAccount();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [owner, setOwner] = useState("");

  const create = useMutation(() =>
    api.createTask({
      accountId,
      title,
      description: description || undefined,
      priority,
      dueDate: dueDate || undefined,
      suggestedOwner: owner || undefined,
    }),
  );
  const advance = useMutation((taskId: string, status: TaskStatus) => api.updateTask(taskId, { status }));

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const result = await create.run();
    if (result) {
      setTitle("");
      setDescription("");
      setPriority("medium");
      setDueDate("");
      setOwner("");
      onChanged();
    }
  }

  return (
    <div className="panel">
      <h2 className="section-label">Tasks</h2>
      {(create.error ?? advance.error) != null && <ErrorPanel error={create.error ?? advance.error} />}

      {tasks.length === 0 ? (
        <Empty label="No tasks for this account." />
      ) : (
        <div className="table-wrap" style={{ border: "none" }}>
          <table className="data">
            <thead>
              <tr>
                <th>Title</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Due</th>
                <th>Owner</th>
                <th>CRM Sync</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => (
                <tr key={t.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{t.title}</div>
                    {t.description && <div className="muted">{t.description}</div>}
                  </td>
                  <td><StatusChip value={t.priority} /></td>
                  <td><StatusChip value={t.status} /></td>
                  <td className="num">{formatDate(t.dueDate)}</td>
                  <td className="muted">{t.suggestedOwner ?? "—"}</td>
                  <td className="muted">{t.crmSyncStatus ?? "—"}</td>
                  <td>
                    {canWrite && NEXT_STATUS[t.status] && (
                      <button
                        type="button"
                        className="btn sm"
                        disabled={advance.pending}
                        onClick={async () => {
                          const result = await advance.run(t.id, NEXT_STATUS[t.status]!);
                          if (result) onChanged();
                        }}
                      >
                        Mark {NEXT_STATUS[t.status]!.replace(/_/g, " ")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canWrite && <form onSubmit={onCreate} style={{ marginTop: 12 }}>
        <h3 className="section-label">New Task</h3>
        <div className="form-row">
          <div className="field">
            <label htmlFor="task-title">Title</label>
            <input id="task-title" className="input" required value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="task-priority">Priority</label>
            <select
              id="task-priority"
              className="select"
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="task-due">Due date</label>
            <input id="task-due" className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="task-owner">Suggested owner</label>
            <input id="task-owner" className="input" value={owner} onChange={(e) => setOwner(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="task-desc">Description</label>
          <input id="task-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <button type="submit" className="btn" disabled={create.pending}>
          {create.pending ? "Creating…" : "Create task"}
        </button>
      </form>}
    </div>
  );
}

// Avoid an unused-import warning in strict mode when GoogleStatus is only used as a hint.
export type _GoogleStatusHint = GoogleStatus;

// ---------------------------------------------------------------------------
// ProposalsPanel — ADR-004 Phase 2.
// Read-only by design: shows active ActionProposals for the account with
// rationale, supporting signals, confidence, and expected impact. The
// "Regenerate" action is gated on cs_manager+ (see backend route). No
// approve/reject controls until Phase 3 lands the Approval Gate.
// ---------------------------------------------------------------------------

const ACTION_LABEL: Record<ActionKind, string> = {
  "outreach.send_email": "Send outreach email",
  "schedule.book_call": "Book customer call",
  "task.create": "Create follow-up task",
  "task.escalate": "Escalate to leadership",
  "save.run_playbook": "Run save playbook",
  "crm.update_field": "Update CRM field",
};

function impactLabel(metric: ActionProposal["expectedImpact"]["metric"]): string {
  switch (metric) {
    case "risk_score_delta":
      return "risk score points";
    case "mrr_retained":
      return "MRR retained";
    case "task_closed":
      return "task closed";
  }
}

function ProposalsPanel({ accountId }: { accountId: string }) {
  const { user } = useAuth();
  const canApprove =
    user?.role === "admin" || user?.role === "cs_manager" || user?.role === "cs_leadership";
  const proposals = useQuery(() => api.getProposals(accountId), [accountId]);
  const regenerate = useMutation(() => api.generateProposals(accountId));
  const approve = useMutation((id: string, note?: string) => api.approveProposal(id, note));
  const reject = useMutation((id: string, reason: string) => api.rejectProposal(id, reason));
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [executorResult, setExecutorResult] = useState<string | null>(null);
  /**
   * Inline execution result card rendered under the proposal list when a
   * recently-approved proposal auto-executed. Maps proposal.kind → tool
   * name + links so the user gets one-click access to the artefact (Gmail
   * draft, calendar event, task).
   */
  const [executionCard, setExecutionCard] = useState<{
    toolName: string;
    links: Record<string, string>;
  } | null>(null);
  const [rejectTarget, setRejectTarget] = useState<{ proposalId: string; label?: string } | null>(null);

  async function onRegenerate() {
    const result = await regenerate.run();
    if (result) proposals.refetch();
  }

  async function onApprove(id: string) {
    setDecidingId(id);
    setExecutorResult(null);
    setExecutionCard(null);
    const proposal = proposals.data?.items.find((p) => p.id === id) ?? null;
    const result = await approve.run(id);
    setDecidingId(null);
    if (result) {
      proposals.refetch();
      if (result.executor && "ok" in result.executor) {
        setExecutorResult(
          result.executor.ok
            ? "Approved. A draft was generated and is ready for review in the Outreach panel."
            : `Approved. ${result.executor.reason}`,
        );
        // Surface an ExecutionResultCard for the user to open the artefact
        // directly (Gmail draft, calendar event, task) when the executor
        // succeeded and we can map proposal.kind → a known tool.
        if (proposal && result.executor.ok) {
          const links: Record<string, string> = {
            account: `/accounts/${proposal.accountId}`,
          };
          if (proposal.kind === "outreach.send_email") {
            setExecutionCard({ toolName: "outreach.send_email", links });
          } else if (proposal.kind === "schedule.book_call") {
            setExecutionCard({ toolName: "schedule.book_call", links });
          } else if (proposal.kind === "task.create") {
            setExecutionCard({ toolName: "task.create", links: { task: links.account } });
          }
        }
      } else {
        setExecutorResult("Approved.");
      }
    }
  }

  function onReject(id: string) {
    const proposal = proposals.data?.items.find((p) => p.id === id);
    setRejectTarget({ proposalId: id, label: proposal ? ACTION_LABEL[proposal.kind] : undefined });
  }

  async function submitReject(reason: string) {
    if (!rejectTarget) return;
    const { proposalId } = rejectTarget;
    setDecidingId(proposalId);
    const result = await reject.run(proposalId, reason);
    setDecidingId(null);
    if (result) {
      proposals.refetch();
      setRejectTarget(null);
    }
  }

  return (
    <div className="panel" style={{ marginBottom: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <h2 className="section-label" style={{ margin: 0 }}>Recommended Next Actions</h2>
        <button
          type="button"
          className="btn sm"
          disabled={!canApprove || regenerate.pending}
          title={canApprove ? "Regenerate proposals from the current account context" : "cs_manager+ required"}
          onClick={onRegenerate}
        >
          {regenerate.pending ? "Generating…" : "Regenerate"}
        </button>
      </div>
      {executorResult && (
        <div className="banner ok" role="status" style={{ marginTop: 10 }}>
          <span>{executorResult}</span>
          <button type="button" className="btn sm ghost" onClick={() => setExecutorResult(null)}>Dismiss</button>
        </div>
      )}
      {executionCard && (
        <div style={{ marginTop: 10 }}>
          <ExecutionResultCard
            toolName={executionCard.toolName}
            result={{}}
            links={executionCard.links}
            autoApproved={false}
          />
        </div>
      )}
      {approve.error != null && <ErrorPanel error={approve.error} />}
      {reject.error != null && <ErrorPanel error={reject.error} />}
      {proposals.error != null && <ErrorPanel error={proposals.error} onRetry={proposals.refetch} />}
      {regenerate.error != null && <ErrorPanel error={regenerate.error} />}
      {proposals.loading && <Loading label="Loading proposals…" />}
      {proposals.data && proposals.data.items.length === 0 && (
        <Empty label="No active proposals for this account. Risk may be below the outreach threshold, or recent activity has already addressed it." />
      )}
      {proposals.data && proposals.data.items.length > 0 && (
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          {proposals.data.items.map((p) => {
            const decided = p.latestApproval && p.latestApproval.decision !== "rejected";
            const busy = decidingId === p.id;
            return (
              <li key={p.id} className="proposal-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                  <strong>{ACTION_LABEL[p.kind]}</strong>
                </div>
                <p style={{ margin: "8px 0" }}>{p.rationale}</p>
                {p.supportingSignals.length > 0 && (
                  <p className="faint" style={{ fontSize: 12, margin: "0 0 6px" }}>
                    Supporting signals: {p.supportingSignals.join(" · ")}
                  </p>
                )}
                <p className="faint" style={{ fontSize: 12, margin: 0 }}>
                  Expected impact: <span className="num">{p.expectedImpact.estimate}</span> {impactLabel(p.expectedImpact.metric)}
                  {" "}· basis: {p.expectedImpact.basis} · generated {formatDateTime(p.createdAt)}
                </p>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, gap: 10, flexWrap: "wrap" }}>
                  <div>
                    {p.latestApproval && (
                      <span className={`chip ${p.latestApproval.decision === "approved" ? "ok" : p.latestApproval.decision === "rejected" ? "bad" : ""}`}>
                        {p.latestApproval.decision === "approved" ? "Approved" : p.latestApproval.decision === "rejected" ? "Rejected" : p.latestApproval.decision}
                      </span>
                    )}
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn sm"
                      disabled={!canApprove || busy || Boolean(decided)}
                      title={canApprove ? "Reject this proposal with a reason" : "cs_manager+ required"}
                      onClick={() => onReject(p.id)}
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      className="btn sm approve"
                      disabled={!canApprove || busy || Boolean(decided)}
                      title={canApprove ? "Approve and execute this proposal" : "cs_manager+ required"}
                      onClick={() => onApprove(p.id)}
                    >
                      {busy ? "Working…" : decided ? "Approved" : "Approve"}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="disclaimer" style={{ marginTop: 12 }}>
        Approvals are recorded in the audit log. Approving an outreach proposal generates a draft for review;
        nothing is sent to the customer until you explicitly approve the draft itself.
      </p>

      <RejectDialog
        open={rejectTarget !== null}
        planLabel={rejectTarget?.label}
        busy={decidingId === rejectTarget?.proposalId}
        onCancel={() => setRejectTarget(null)}
        onSubmit={(reason) => void submitReject(reason)}
      />
    </div>
  );
}
