import { Portfolio } from "../components/Portfolio";
import { useState } from "react";
import { api } from "../api/client";
import type { SegmentDimension } from "../api/types";
import { ErrorPanel } from "../components/ErrorPanel";
import { RiskBadge } from "../components/RiskBadge";
import { Empty, Loading } from "../components/States";
import { useQuery } from "../hooks/useQuery";
import { formatCurrency } from "../lib/format";

const DIMENSIONS: Array<{ value: SegmentDimension; label: string }> = [
  { value: "industry", label: "Industry" },
  { value: "geography", label: "Geography" },
  { value: "plan_tier", label: "Plan Tier" },
  { value: "contract_size", label: "Contract Size" },
];

export function SegmentsPage() {
  const [dimension, setDimension] = useState<SegmentDimension>("industry");
  const { data, loading, error, refetch } = useQuery(() => api.getSegmentReports(dimension), [dimension]);

  return (
    <div>
      <h1 className="page-title">Segments</h1>
      <p className="page-sub">Explore current membership or save a combination of filters.</p>
      <Portfolio />
      <h2 className="section-label">Published segment reports</h2>
      <p className="muted">Snapshots from the Segment Health agent. Run it in Agents to refresh these figures.</p>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Segment dimension">
          {DIMENSIONS.map((d) => (
            <button
              key={d.value}
              type="button"
              role="tab"
              aria-selected={dimension === d.value}
              className={dimension === d.value ? "active" : ""}
              onClick={() => setDimension(d.value)}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      {error != null && <ErrorPanel error={error} onRetry={refetch} />}
      {loading && <Loading label="Loading segments…" />}
      {data && data.items.length === 0 && <Empty label="No segment reports for this dimension." />}

      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Segment</th>
                <th className="num">Accounts</th>
                <th>Avg Risk</th>
                <th className="num">MRR At Risk</th>
                <th>Trend</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((s) => (
                <tr key={s.id}>
                  <td style={{ fontWeight: 600 }}>{s.segmentValue}</td>
                  <td className="num">{s.accountCount}</td>
                  <td>
                    <RiskBadge score={s.avgRiskScore} />
                  </td>
                  <td className="num">{formatCurrency(s.mrrAtRisk)}</td>
                  <td>{s.previousAvgRiskScore == null ? "No baseline" : s.deteriorating ? <span className="chip bad">DETERIORATING</span> : <span className="chip ok">STABLE</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
