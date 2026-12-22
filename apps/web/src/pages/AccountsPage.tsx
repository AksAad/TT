import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getPortfolioOverview } from "../components/Intelligence";
import { useAuth } from "../auth/AuthContext";
import { api } from "../api/client";
import type { BulkGenerateOutreachResult, BulkScheduleCallsResult } from "../api/types";
import { ErrorPanel } from "../components/ErrorPanel";
import { RiskBadge } from "../components/RiskBadge";
import { Empty, Loading } from "../components/States";
import { useMutation, useQuery } from "../hooks/useQuery";
import { formatCurrency, formatDate } from "../lib/format";

const CATEGORIES = ["all", "red", "amber", "green"] as const;
const PAGE_SIZE = 25;

export function AccountsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const overview = useQuery(getPortfolioOverview);
  const details = new Map(overview.data?.accounts.map(a => [a.id, a]));
  const prior = useLocation().state?.accounts;
  const [search, setSearch] = useState<string>(prior?.search ?? "");
  const [searchInput, setSearchInput] = useState<string>(prior?.searchInput ?? "");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>(prior?.category ?? "all");
  const [page, setPage] = useState<number>(prior?.page ?? 1);
  const [sort, setSort] = useState<string>(prior?.sort ?? "risk");
  const restore = useRef(prior?.top);
  const open = (id: string) => {
    const accounts = { search, searchInput, category, page, sort, top: document.getElementById("workspace")?.scrollTop };
    window.history.replaceState({ ...window.history.state, usr: { accounts } }, "");
    navigate("/accounts/" + id, { state: { fromAccounts: true } });
  };

  const { data, loading, error, refetch } = useQuery(
    () =>
      api.getAccounts({
        search: search || undefined,
        category: category === "all" ? undefined : category,
        page,
        sort, pageSize: PAGE_SIZE,
      }),
    [search, category, page, sort],
  );
  useLayoutEffect(() => {
    if (data && restore.current != null) {
      document.getElementById("workspace")?.scrollTo(0, restore.current);
      restore.current = null;
    }
  }, [data]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const highRiskCount = data ? data.items.filter((a) => (a.latestScore?.score ?? 0) >= 70).length : 0;
  const bulkOutreach = useMutation(() => api.bulkGenerateOutreach({ minScore: 70 }));
  const bulkCalls = useMutation(() => api.bulkScheduleCalls({ minScore: 70 }));
  const [outreachResult, setOutreachResult] = useState<BulkGenerateOutreachResult | null>(null);
  const [callsResult, setCallsResult] = useState<BulkScheduleCallsResult | null>(null);

  return (
    <div>
      <h1 className="page-title">Accounts</h1>
      <p className="page-sub">All tracked accounts and their latest risk classification.</p>

      {user && user.role !== "readonly" && highRiskCount >= 1 && (
        <div className="banner warn">
          <div>
            <strong className="num">{highRiskCount}</strong> high-risk account{highRiskCount === 1 ? "" : "s"} (score ≥ 70).
            <div className="disclaimer">This count covers the current page. Bulk actions apply to all accounts scoring 70 or higher.</div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn sm"
              disabled={bulkOutreach.pending}
              onClick={async () => {
                const r = await bulkOutreach.run();
                if (r) setOutreachResult(r);
              }}
            >
              {bulkOutreach.pending ? "Generating…" : "Generate outreach"}
            </button>
            <button
              type="button"
              className="btn sm"
              disabled={bulkCalls.pending}
              onClick={async () => {
                const r = await bulkCalls.run();
                if (r) setCallsResult(r);
              }}
            >
              {bulkCalls.pending ? "Scheduling…" : "Schedule calls"}
            </button>
          </div>
        </div>
      )}

      {bulkOutreach.error != null && <ErrorPanel error={bulkOutreach.error} />}
      {bulkCalls.error != null && <ErrorPanel error={bulkCalls.error} />}
      {outreachResult && (
        <div className="banner ok">
          <div>
            Outreach: <span className="num">{outreachResult.generated}</span> generated ·{" "}
            <span className="num">{outreachResult.failed}</span> failed.
            <div className="faint">{outreachResult.reminder}</div>
          </div>
          <button type="button" className="btn sm" onClick={() => setOutreachResult(null)}>Dismiss</button>
        </div>
      )}
      {callsResult && (
        <div className="banner ok">
          <div>
            Calls: <span className="num">{callsResult.scheduled}</span> scheduled ·{" "}
            <span className="num">{callsResult.failed}</span> failed.
          </div>
          <button type="button" className="btn sm" onClick={() => setCallsResult(null)}>Dismiss</button>
        </div>
      )}

      <div className="toolbar">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setSearch(searchInput);
          }}
          style={{ display: "flex", gap: 6 }}
        >
          <input
            className="input"
            type="search"
            placeholder="Search accounts…"
            aria-label="Search accounts"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <button type="submit" className="btn">Search</button>
        </form>
        <select className="input" aria-label="Sort accounts" style={{width:"auto"}} value={sort} onChange={e => { setSort(e.target.value); setPage(1); }}>
          <option value="risk">Highest risk</option><option value="name">Name A–Z</option><option value="mrr">Highest MRR</option>
        </select>
        <div className="tabs" role="tablist" aria-label="Risk category filter">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={category === c}
              className={category === c ? "active" : ""}
              onClick={() => {
                setCategory(c);
                setPage(1);
              }}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {error != null && <ErrorPanel error={error} onRetry={refetch} />}
      {loading && <Loading label="Loading accounts…" />}
      {overview.error != null && <ErrorPanel error={overview.error} onRetry={overview.refetch} />}
      {data && data.items.length === 0 && <Empty label="No accounts match the current filters." />}

      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Name</th>
                <th>Risk</th>
                <th>Health</th>
                <th>Owner</th>
                <th>Primary Risk Factor</th>
                <th className="num">MRR</th>
                <th>Plan</th>
                <th>Renewal</th>
                <th>Industry</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr
                  key={a.id}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => open(a.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") open(a.id);
                  }}
                >
                  <td style={{ fontWeight: 600 }}>{a.name}</td>
                  <td>
                    {a.latestScore ? (
                      <RiskBadge score={a.latestScore.score} category={a.latestScore.category} />
                    ) : (
                      <span className="faint">—</span>
                    )}
                  </td>
                  <td className="num" title={details.has(a.id) ? details.get(a.id)!.coverage + "% signal coverage" : undefined}>{details.get(a.id)?.health ?? "—"}</td>
                  <td>{details.has(a.id) ? details.get(a.id)?.owner ?? "Unassigned" : "—"}</td>
                  <td className="muted">{a.latestScore?.primaryRiskFactor ?? "—"}</td>
                  <td className="num">{formatCurrency(a.mrr)}</td>
                  <td>{a.planTier}</td>
                  <td className="num">{formatDate(a.renewalDate)}</td>
                  <td className="muted">{a.industry}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && (
        <div className="pagination">
          <button type="button" className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="num">
            Page {data.page} of {totalPages} · {data.total} accounts
          </span>
          <button type="button" className="btn sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}
