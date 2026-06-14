import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api/client";
import type { AuditEntry } from "../api/types";
import { ErrorPanel } from "../components/ErrorPanel";
import { StatusChip } from "../components/StatusChip";
import { Empty, Loading } from "../components/States";
import { useQuery } from "../hooks/useQuery";
import { formatDateTime } from "../lib/format";

const PAGE_SIZE = 50;
const MAX_CONCURRENT = 5;

export function AuditPage() {
  const [filters, setFilters] = useState({ action: "", accountId: "", actorId: "" });
  const [form, setForm] = useState({ action: "", accountId: "", actorId: "" });
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [selectedCats, setSelectedCats] = useState<Set<string>>(new Set());
  const inFlight = useRef(0);

  const categories = useQuery(() => api.getAuditCategories(), []);

  const catsParam = Array.from(selectedCats).join(",");

  const { data, loading, error, refetch } = useQuery(
    () =>
      api.getAudit({
        action: filters.action || undefined,
        accountId: filters.accountId || undefined,
        actorId: filters.actorId || undefined,
        categories: catsParam || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
    [filters, page, catsParam],
  );

  function toggleCategory(key: string) {
    setSelectedCats((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setPage(1);
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  // Reset summaries when page changes.
  useEffect(() => {
    setSummaries({});
    setPending(new Set());
  }, [filters, page]);

  // Batch-fetch cached summaries for visible rows, then lazily request the rest.
  useEffect(() => {
    if (!data || data.items.length === 0) return;
    let canceled = false;
    const ids = data.items.map((e) => e.id);

    (async () => {
      try {
        const batch = await api.getAuditSummariesBatch(ids);
        if (canceled) return;
        setSummaries((prev) => ({ ...prev, ...batch.existing }));

        // Now sequentially fetch the missing ones, max MAX_CONCURRENT in flight.
        const missing = ids.filter((id) => !(id in batch.existing));
        const queue = [...missing];

        const runOne = async (id: string) => {
          inFlight.current += 1;
          setPending((p) => {
            const next = new Set(p);
            next.add(id);
            return next;
          });
          try {
            const result = await api.getAuditSummary(id);
            if (canceled) return;
            setSummaries((prev) => ({ ...prev, [id]: result.summary }));
          } catch {
            // leave it as missing; the placeholder will remain
          } finally {
            inFlight.current -= 1;
            setPending((p) => {
              const next = new Set(p);
              next.delete(id);
              return next;
            });
            if (!canceled && queue.length > 0) {
              const nextId = queue.shift();
              if (nextId) void runOne(nextId);
            }
          }
        };

        const starters = queue.splice(0, MAX_CONCURRENT);
        starters.forEach((id) => void runOne(id));
      } catch {
        // ignore — column will show placeholder
      }
    })();

    return () => {
      canceled = true;
    };
  }, [data]);

  function onFilter(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setFilters(form);
  }

  return (
    <div>
      <h1 className="page-title">Audit Log</h1>
      <p className="page-sub">
        Immutable record of every significant action: trigger, actor, inputs, outputs, decision, outcome.
        AI-generated summaries are written once per row and cached.
      </p>

      {categories.data && categories.data.categories.length > 0 && (
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <span className="muted" style={{ fontSize: 11, marginRight: 4 }}>Category:</span>
          {categories.data.categories.map((c) => (
            <span
              key={c.key}
              className={`chip cat-chip${selectedCats.has(c.key) ? " selected" : ""}`}
              onClick={() => toggleCategory(c.key)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === "Enter") toggleCategory(c.key); }}
            >
              {c.label}
            </span>
          ))}
          {selectedCats.size > 0 && (
            <button type="button" className="btn sm" onClick={() => setSelectedCats(new Set())}>Clear</button>
          )}
        </div>
      )}

      <form className="toolbar" onSubmit={onFilter}>
        <input
          className="input"
          placeholder="Action…"
          aria-label="Filter by action"
          value={form.action}
          onChange={(e) => setForm({ ...form, action: e.target.value })}
        />
        <input
          className="input"
          placeholder="Account ID…"
          aria-label="Filter by account"
          value={form.accountId}
          onChange={(e) => setForm({ ...form, accountId: e.target.value })}
        />
        <input
          className="input"
          placeholder="Actor ID…"
          aria-label="Filter by actor"
          value={form.actorId}
          onChange={(e) => setForm({ ...form, actorId: e.target.value })}
        />
        <button type="submit" className="btn">Filter</button>
      </form>

      {error != null && <ErrorPanel error={error} onRetry={refetch} />}
      {loading && <Loading label="Loading audit entries…" />}
      {data && data.items.length === 0 && <Empty label="No audit entries match the current filters." />}

      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th className="num">Timestamp</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Trigger</th>
                <th>Account</th>
                <th>Decision</th>
                <th>Outcome</th>
                <th></th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry) => (
                <AuditRow
                  key={entry.id}
                  entry={entry}
                  summary={summaries[entry.id]}
                  pending={pending.has(entry.id)}
                  expanded={expanded === entry.id}
                  onToggle={() => setExpanded(expanded === entry.id ? null : entry.id)}
                />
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
            Page {page} of {totalPages} · {data.total} entries
          </span>
          <button type="button" className="btn sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}

function AuditRow({
  entry,
  summary,
  pending,
  expanded,
  onToggle,
}: {
  entry: AuditEntry;
  summary: string | undefined;
  pending: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr>
        <td className="num">{formatDateTime(entry.timestamp)}</td>
        <td>
          <span className="chip">{entry.actorType}</span>{" "}
          <span className="muted num">{entry.actorId ?? ""}</span>
        </td>
        <td className="num">{entry.action}</td>
        <td className="muted">{entry.trigger ?? "—"}</td>
        <td className="muted num">{entry.accountId ?? "—"}</td>
        <td>{entry.approvalDecision ? <StatusChip value={entry.approvalDecision} /> : <span className="faint">—</span>}</td>
        <td>{entry.outcome ? <StatusChip value={entry.outcome} /> : <span className="faint">—</span>}</td>
        <td>
          <button type="button" className="btn sm" onClick={onToggle} aria-expanded={expanded}>
            {expanded ? "Hide" : "Details"}
          </button>
        </td>
        <td style={{ maxWidth: 360 }}>
          {summary ? (
            <span className="ai-text">{summary}</span>
          ) : pending ? (
            <span className="faint">Generating…</span>
          ) : (
            <span className="faint">—</span>
          )}
        </td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={9}>
            <div className="kv">
              <dt>Inputs</dt>
              <dd>
                <pre className="json">{JSON.stringify(entry.inputs ?? null, null, 2)}</pre>
              </dd>
              <dt>Outputs</dt>
              <dd>
                <pre className="json">{JSON.stringify(entry.outputs ?? null, null, 2)}</pre>
              </dd>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
