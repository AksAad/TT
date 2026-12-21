import { Portfolio } from "../components/Portfolio";
import { useState } from "react";
import { api } from "../api/client";
import type { DriftReport, DriftSeverity } from "../api/types";
import { ErrorPanel } from "../components/ErrorPanel";
import { TrendChart } from "../components/TrendChart";
import { Empty, Loading } from "../components/States";
import { useQuery } from "../hooks/useQuery";
import { formatCurrency, formatDate } from "../lib/format";

function modelStatus(severity: DriftSeverity): { label: string; tone: "ok" | "warn" | "bad" } {
  if (severity === "high") return { label: "At-Risk", tone: "bad" };
  if (severity === "moderate") return { label: "Warning", tone: "warn" };
  return { label: "Healthy", tone: "ok" };
}

function defaultExplanation(severity: DriftSeverity): string {
  switch (severity) {
    case "high":
      return "Significant drift detected. The model's predictions may no longer reflect current customer behavior. Recommend retraining.";
    case "moderate":
      return "Noticeable shift in feature importance. Monitor closely and consider retraining if the trend persists.";
    case "low":
      return "Minor variation within expected range. No action required.";
    default:
      return "No meaningful drift observed. Model is operating within tolerance.";
  }
}

export function ReportsPage() {
  const mrr = useQuery(() => api.getMrrAtRisk(), []);
  const drift = useQuery(() => api.getDriftReports(), []);

  return (
    <div>
      <h1 className="page-title">Reports</h1>
      <p className="page-sub">
        {mrr.data
          ? `${formatCurrency(mrr.data.total)} MRR exposed · ${formatCurrency(mrr.data.byCategory.red)} in red accounts`
          : "Revenue exposure and model drift monitoring."}
      </p>

      <Portfolio report />
      <h2 className="section-label">MRR At Risk</h2>
      {mrr.error != null && <ErrorPanel error={mrr.error} onRetry={mrr.refetch} />}
      {mrr.loading && <Loading label="Loading MRR report…" />}
      {mrr.data && (
        <>
          <div className="tile-strip">
            <div className="tile tile-hero">
              <div className="tile-label">Total MRR at risk</div>
              <div className="tile-value">{formatCurrency(mrr.data.total)}</div>
            </div>
            <div className="tile">
              <div className="tile-label">Red</div>
              <div className="tile-value" style={{ color: "var(--risk-red)" }}>
                {formatCurrency(mrr.data.byCategory.red)}
              </div>
            </div>
            <div className="tile">
              <div className="tile-label">Amber</div>
              <div className="tile-value" style={{ color: "var(--risk-amber)" }}>
                {formatCurrency(mrr.data.byCategory.amber)}
              </div>
            </div>
            <div className="tile">
              <div className="tile-label">Green</div>
              <div className="tile-value" style={{ color: "var(--risk-green)" }}>
                {formatCurrency(mrr.data.byCategory.green)}
              </div>
            </div>
          </div>
          <div className="panel">
            <h3 className="section-label">14-day risk trend using current MRR</h3>
            {mrr.data.trend.length < 2 ? (
              <Empty label="Trend appears after two days of risk scores." />
            ) : (
              <TrendChart
                points={mrr.data.trend.map((p) => ({ date: p.date, value: p.mrrAtRisk }))}
                yFormatter={(v) => formatCurrency(v)}
                height={160}
                ariaLabel="MRR at risk trend"
              />
            )}
          </div>
        </>
      )}

      <h2 className="section-label">Model Drift Reports</h2>
      {drift.error != null && <ErrorPanel error={drift.error} onRetry={drift.refetch} />}
      {drift.loading && <Loading label="Loading drift reports…" />}
      {drift.data && drift.data.items.length === 0 && <Empty label="No drift reports generated." />}
      {drift.data && drift.data.items.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {drift.data.items.map((d) => <DriftCard key={d.id} report={d} />)}
        </div>
      )}
    </div>
  );
}

function DriftCard({ report }: { report: DriftReport }) {
  const [showDetails, setShowDetails] = useState(false);
  const status = modelStatus(report.severity);
  const shifts = Object.entries(report.featureImportanceShift)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return (
    <div className="panel" style={{ marginBottom: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>
            Model Status: <span className={`health-pill ${status.tone}`}>{status.label}</span>
          </div>
          <div className="faint num" style={{ fontSize: 11, marginTop: 4 }}>
            {formatDate(report.periodStart)} – {formatDate(report.periodEnd)}
          </div>
        </div>
      </div>
      <p style={{ margin: "8px 0 0" }}>{report.summary || defaultExplanation(report.severity)}</p>
      <button
        type="button"
        className="collapsible-summary"
        style={{ background: "transparent", border: "none", padding: 0 }}
        onClick={() => setShowDetails(!showDetails)}
      >
        {showDetails ? "Hide technical details" : "Show technical details"}
      </button>
      {showDetails && (
        <div className="kv" style={{ marginTop: 8 }}>
          <dt>PSI (score dist)</dt>
          <dd className="num">{report.scoreDistributionShift.toFixed(3)}</dd>
          <dt>Severity</dt>
          <dd>{report.severity}</dd>
          <dt>Feature shifts</dt>
          <dd className="num" style={{ fontSize: 11 }}>
            {shifts.length === 0
              ? "—"
              : shifts.map(([k, v]) => `${k} ${v >= 0 ? "+" : ""}${v.toFixed(2)}`).join(" · ")}
          </dd>
        </div>
      )}
    </div>
  );
}
