/**
 * Dashboard — secondary surface.
 *
 * The orchestrator's landing greeting now lives on the Verakion page. This
 * dashboard is purposely compact: four metric tiles up top, a recent-activity
 * feed, the top 5 at-risk accounts, and the ranked briefing rows for power
 * users who prefer the table.
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { DashboardIntelligence } from "../components/Intelligence";
import { api } from "../api/client";
import type {
  BriefingItem,
  BulkGenerateOutreachResult,
  BulkScheduleCallsResult,
} from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Delta } from "../components/Delta";
import { ErrorPanel } from "../components/ErrorPanel";
import { RiskBadge } from "../components/RiskBadge";
import { TrendChart } from "../components/TrendChart";
import { StatusChip } from "../components/StatusChip";
import { Empty, Loading } from "../components/States";
import { ScheduleCallModal } from "../components/ScheduleCallModal";
import { useMutation, useQuery } from "../hooks/useQuery";
import { formatCount, formatCurrency, formatDate, formatDateTime, relativeTime } from "../lib/format";

export function DashboardPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, loading, error, refetch } = useQuery(() => api.getBriefing(), []);
  const summary = useQuery(() => api.getExecutiveSummary(), []);
  const mrr = useQuery(() => api.getMrrAtRisk(), []);
  const forecast = useQuery(() => api.getMrrForecast(), []);
  const google = useQuery(() => api.getGoogleStatus(), []);
  const header = useQuery(() => api.getHeaderMetrics(), []);
  const refreshSummary = useMutation(() => api.refreshExecutiveSummary());
  const bulkOutreach = useMutation(() => api.bulkGenerateOutreach({ minScore: 70 }));
  const bulkCalls = useMutation(() => api.bulkScheduleCalls({ minScore: 70 }));
  const rowOutreach = useMutation((accountId: string) => api.generateOutreach(accountId));
  const [expanded, setExpanded] = useState<string | null>(null);
  const [outreachResult, setOutreachResult] = useState<BulkGenerateOutreachResult | null>(null);
  const [callsResult, setCallsResult] = useState<BulkScheduleCallsResult | null>(null);
  const [scheduleFor, setScheduleFor] = useState<{ id: string; name: string } | null>(null);

  const isManager = !!user && user.role !== "readonly";

  async function onRefreshSummary() {
    const result = await refreshSummary.run();
    if (result) summary.refetch();
  }

  async function onBulkOutreach() {
    const result = await bulkOutreach.run();
    if (result) setOutreachResult(result);
  }

  async function onBulkCalls() {
    const result = await bulkCalls.run();
    if (result) setCallsResult(result);
  }

  async function onRowGenerate(accountId: string) {
    const result = await rowOutreach.run(accountId);
    if (result) navigate(`/accounts/${accountId}`);
  }

  const topAtRisk = (data?.items ?? []).slice(0, 5);
  const pendingApprovals = (() => {
    if (!data) return 0;
    return data.items.filter((i) => i.outreach && i.outreach.status === "draft").length;
  })();

  // Renewal risk: MRR renewing within 30 days among at-risk accounts. Prefer
  // the dedicated forecast window when available, falling back to a derived sum
  // from the briefing so the tile never reads "—" once data has loaded.
  const renewalRisk = (() => {
    const window30 = forecast.data?.windows.find((w) => w.days === 30);
    if (window30) return { mrr: window30.mrrAtRisk, accounts: window30.accounts };
    if (!data) return null;
    const soon = data.items.filter((i) => {
      if (!i.account.renewalDate) return false;
      const days = Math.round(
        (new Date(i.account.renewalDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
      );
      return days >= 0 && days <= 30;
    });
    return {
      mrr: soon.reduce((sum, i) => sum + i.account.mrr, 0),
      accounts: soon.length,
    };
  })();

  return (
    <div>
      <div className="page-header-row">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            {(() => {
              const mrr = header.data?.mrrAtRisk ?? data?.totals.mrrAtRisk;
              const n = header.data?.accountsAtRisk ?? data?.totals.red;
              if (mrr !== undefined && n !== undefined) {
                return `${formatCurrency(mrr)} MRR exposed across ${formatCount(n, "account")}`;
              }
              return data
                ? `Refreshed ${relativeTime(data.generatedAt)} · ${formatDate(data.generatedAt)}`
                : "Risk, revenue, approvals.";
            })()}
          </p>
        </div>
        {isManager && <div className="page-header-actions">
          <button type="button" className="btn sm" disabled={bulkOutreach.pending} onClick={onBulkOutreach}>
            {bulkOutreach.pending ? "Generating…" : "Generate outreach (high-risk)"}
          </button>
          <button type="button" className="btn sm" disabled={bulkCalls.pending} onClick={onBulkCalls}>
            {bulkCalls.pending ? "Scheduling…" : "Schedule calls (high-risk)"}
          </button>
        </div>}
      </div>

      {bulkOutreach.error != null && <ErrorPanel error={bulkOutreach.error} />}
      {bulkCalls.error != null && <ErrorPanel error={bulkCalls.error} />}
      {rowOutreach.error != null && <ErrorPanel error={rowOutreach.error} />}

      {outreachResult && (
        <div className="banner ok">
          <div>
            <strong>Outreach drafts:</strong>{" "}
            <span className="num">{outreachResult.generated}</span> generated ·{" "}
            <span className="num">{outreachResult.failed}</span> failed.
            <div className="disclaimer">Approval still required for each draft.</div>
          </div>
          <button type="button" className="btn sm" onClick={() => setOutreachResult(null)}>Dismiss</button>
        </div>
      )}

      {callsResult && (
        <div className="banner ok">
          <div>
            <strong>Calls:</strong>{" "}
            <span className="num">{callsResult.scheduled}</span> scheduled ·{" "}
            <span className="num">{callsResult.failed}</span> failed.
          </div>
          <button type="button" className="btn sm" onClick={() => setCallsResult(null)}>Dismiss</button>
        </div>
      )}

      {/* Revenue-first metric tiles: MRR exposed is the hero, then renewal
          risk, pending approvals, at-risk accounts. */}
      <div className="tile-strip">
        <div className="tile tile-hero">
          <div className="tile-label">MRR exposed</div>
          <div className="tile-value">
            {header.data ? formatCurrency(header.data.mrrAtRisk) : data ? formatCurrency(data.totals.mrrAtRisk) : "—"}
          </div>
          <div className="tile-sub">
            {(() => {
              const n = header.data?.accountsAtRisk ?? data?.totals.red;
              return n !== undefined ? `Across ${formatCount(n, "account")}` : "Sum across at-risk accounts";
            })()}
          </div>
        </div>
        <div className="tile">
          <div className="tile-label">Renewal risk (&lt;30d)</div>
          <div className="tile-value">{renewalRisk ? formatCurrency(renewalRisk.mrr) : "—"}</div>
          <div className="tile-sub">
            {renewalRisk ? `${formatCount(renewalRisk.accounts, "account")} renewing soon` : "MRR renewing within 30 days"}
          </div>
        </div>
        <div className="tile">
          <div className="tile-label">Pending approvals</div>
          <div className="tile-value">{pendingApprovals}</div>
          <div className="tile-sub">Outreach drafts awaiting review</div>
        </div>
        <div className="tile">
          <div className="tile-label">At-risk accounts</div>
          <div className="tile-value">{header.data?.accountsAtRisk ?? data?.totals.red ?? "—"}</div>
          <div className="tile-sub">Scores of 40 or higher</div>
        </div>
      </div>

      <DashboardIntelligence />
      <div className="grid-2">
        <div className="panel" style={{ margin: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <h2 className="section-label" style={{ margin: 0 }}>Executive summary</h2>
            {isManager && (
              <button type="button" className="btn sm" disabled={refreshSummary.pending} onClick={onRefreshSummary}>
                {refreshSummary.pending ? "Refreshing…" : "Refresh"}
              </button>
            )}
          </div>
          {summary.error != null && <ErrorPanel error={summary.error} onRetry={summary.refetch} />}
          {refreshSummary.error != null && <ErrorPanel error={refreshSummary.error} />}
          {summary.loading && <Loading label="Loading summary…" />}
          {summary.data && (
            <>
              <p className="exec-summary-text ai-text ai-block">{summary.data.summary}</p>
              <p className="faint" style={{ fontSize: 11, margin: 0 }}>
                {summary.data.generatedByLabel} · {formatDateTime(summary.data.generatedAt)}
              </p>
            </>
          )}
        </div>

        <div className="panel" style={{ margin: 0 }}>
          <h2 className="section-label">Top 5 at-risk accounts</h2>
          {loading && <Loading label="Loading accounts…" />}
          {topAtRisk.length === 0 && !loading && <Empty label="No at-risk accounts." hint="When risk scores climb, accounts appear here." />}
          {topAtRisk.length > 0 && (
            <div className="mini-list">
              {topAtRisk.map((item) => (
                <div
                  key={item.account.id}
                  className="mini-list-row"
                  role="link"
                  tabIndex={0}
                  onClick={() => navigate(`/accounts/${item.account.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") navigate(`/accounts/${item.account.id}`);
                  }}
                >
                  <span className="mini-list-name">{item.account.name}</span>
                  <RiskBadge score={item.riskScore.score} category={item.riskScore.category} />
                  <span className="num muted" style={{ textAlign: "right" }}>
                    {formatCurrency(item.account.mrr)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="panel">
        <h2 className="section-label">MRR at risk by renewal window</h2>
        {forecast.error != null && <ErrorPanel error={forecast.error} onRetry={forecast.refetch} />}
        {forecast.loading && <Loading label="Loading forecast…" />}
        {forecast.data && (
          <div className="forecast-tiles">
            {forecast.data.windows.map((w) => (
              <div className="forecast-tile" key={w.days}>
                <div className="tile-label">{w.days}d window</div>
                <div className="tile-value num">{formatCurrency(w.mrrAtRisk)}</div>
                <div className="tile-sub">{formatCount(w.accounts, "account")} exposed</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {error != null && <ErrorPanel error={error} onRetry={refetch} />}

      {data && (
        <>
          <h2 className="section-label" style={{ marginTop: 20 }}>Ranked risk briefing</h2>
          {data.items.length === 0 && <Empty label="No at-risk accounts in today's briefing." />}
          {data.items.map((item) => (
            <BriefingRow
              key={item.account.id}
              item={item}
              expanded={expanded === item.account.id}
              onToggle={() => setExpanded(expanded === item.account.id ? null : item.account.id)}
              canWrite={isManager}
              onGenerate={() => onRowGenerate(item.account.id)}
              onSchedule={() => setScheduleFor({ id: item.account.id, name: item.account.name })}
            />
          ))}
        </>
      )}

      <div className="panel" style={{ marginTop: 16 }}>
        <h2 className="section-label">MRR at risk over 14 days, using current MRR</h2>
        {mrr.loading && <Loading label="Loading trend…" />}
        {mrr.error != null && <ErrorPanel error={mrr.error} onRetry={mrr.refetch} />}
        {mrr.data && mrr.data.trend.length > 1 ? (
          <TrendChart
            points={mrr.data.trend.map((p) => ({ date: p.date, value: p.mrrAtRisk }))}
            height={160}
            yFormatter={(v) => formatCurrency(v)}
            ariaLabel="MRR at risk trend, 14 days"
          />
        ) : (
          mrr.data && <Empty label="Trend appears after two days of risk scores." />
        )}
      </div>

      {scheduleFor && (
        <ScheduleCallModal
          accountId={scheduleFor.id}
          accountName={scheduleFor.name}
          googleConnected={google.data?.connected ?? false}
          onClose={() => setScheduleFor(null)}
          onCreated={() => setScheduleFor(null)}
        />
      )}
    </div>
  );
}

function BriefingRow({
  item,
  expanded,
  onToggle,
  canWrite,
  onGenerate,
  onSchedule,
}: {
  item: BriefingItem;
  expanded: boolean;
  onToggle: () => void;
  canWrite: boolean;
  onGenerate: () => void;
  onSchedule: () => void;
}) {
  const { account, riskScore, scoreDelta7d, narrative, counterfactual, outreach } = item;
  return (
    <div className="briefing-row">
      <button type="button" className="briefing-head" onClick={onToggle} aria-expanded={expanded}>
        <span style={{ fontWeight: 500, display: "flex", alignItems: "center", gap: 6 }}>
          <span aria-hidden="true" style={{ color: "var(--fg-subtle)" }}>
            {expanded ? "▾" : "▸"}
          </span>
          {account.name}
        </span>
        <span>
          <RiskBadge score={riskScore.score} category={riskScore.category} />
        </span>
        <span>
          <Delta value={scoreDelta7d} />
        </span>
        <span className="muted hide-mobile">{riskScore.primaryRiskFactor}</span>
        <span className="num hide-mobile" style={{ fontWeight: 500 }}>{formatCurrency(account.mrr)}</span>
      </button>
      <div className="row-actions" style={{ padding: "4px 12px 8px", justifyContent: "flex-end", display: "flex" }}>
        <Link to={`/accounts/${account.id}`} className="btn sm">View account</Link>
        {canWrite && <><button type="button" className="btn sm" onClick={(e) => { e.stopPropagation(); onGenerate(); }}>
          Generate outreach
        </button>
        <button type="button" className="btn sm" onClick={(e) => { e.stopPropagation(); onSchedule(); }}>
          Schedule call
        </button></>}
      </div>
      {expanded && (
        <div className="briefing-body">
          <div className="briefing-cell">
            <h4>Why at risk</h4>
            {narrative ? <p className="ai-text ai-block">{narrative.text}</p> : <p className="faint">No narrative yet.</p>}
            <p className="faint">
              {account.industry} · {account.planTier} · Renewal {formatDate(account.renewalDate)} ·{" "}
              {formatCurrency(account.mrr)} MRR exposed
            </p>
          </div>
          <div className="briefing-cell">
            <h4>Recommended intervention</h4>
            {counterfactual ? (
              <>
                <div className="counterfactual-flow">
                  <span className="state-box">{counterfactual.currentState}</span>
                  <span className="arrow" aria-hidden="true">→</span>
                  <span className="state-box">{counterfactual.targetState}</span>
                </div>
                <p style={{ marginTop: 6 }}>
                  Risk{" "}
                  <span className="num">{Math.round(riskScore.score)}</span> →{" "}
                  <span className="num">{Math.round(counterfactual.projectedScore)}</span>
                </p>
                <p className="ai-text ai-block faint" style={{ margin: 0 }}>{counterfactual.expectedImpact}</p>
              </>
            ) : (
              <p className="faint">No counterfactual available.</p>
            )}
          </div>
          <div className="briefing-cell">
            <h4>Outreach</h4>
            {outreach ? (
              <>
                <p>
                  <StatusChip value={outreach.status} /> {outreach.subject}
                </p>
                <Link to={`/accounts/${account.id}`}>Review</Link>
              </>
            ) : (
              <>
                <p className="faint">No outreach draft.</p>
                <Link to={`/accounts/${account.id}`}>Open account</Link>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
