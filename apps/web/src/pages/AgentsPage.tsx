import { portfolio } from "../components/Operations";
import { useAuth } from "../auth/AuthContext";
import { Crews } from "../components/Crews";
import { Link, useSearchParams } from "react-router-dom";
import "./agents.css";
import { useEffect, useState } from "react";
import { api, request } from "../api/client";
import type { AgentRun } from "../api/types";
import { ErrorPanel } from "../components/ErrorPanel";
import { StatusChip } from "../components/StatusChip";
import { Empty, Loading } from "../components/States";
import { useMutation, useQuery } from "../hooks/useQuery";
import { formatDuration, humanizeCron, relativeTime } from "../lib/format";

function getRunSummary(run: AgentRun | null | undefined): string {
  if (!run) return "";
  if (typeof run.summary === "string" && run.summary) return run.summary;
  const out = run.outputSummary as { summary?: unknown } | null | undefined;
  if (out && typeof out === "object" && typeof out.summary === "string") return out.summary;
  return "";
}

function getOutputField(run: AgentRun | null | undefined, key: string): string {
  if (!run) return "";
  const out = run.outputSummary as Record<string, unknown> | null | undefined;
  if (!out || typeof out !== "object") return "";
  const inner = (out as { outputs?: Record<string, unknown> }).outputs;
  const source = inner && typeof inner === "object" ? inner : out;
  const v = (source as Record<string, unknown>)[key];
  if (typeof v === "string") return v;
  return "";
}

function displayStatus(status: string | null | undefined): string {
  if (status === "succeeded") return "Completed";
  if (!status) return "—";
  return status.replace(/_/g, " ");
}

/**
 * Translate a raw agent error string into something a non-engineer can act on.
 * Preserve technical information in the run output for support.
 */
function friendlyError(raw: string | null | undefined): { headline: string; detail: string } | null {
  if (!raw) return null;
  const text = raw.trim();
  if (/params.accountId/.test(text)) return {headline:"This run lacked an account. Choose an account to run it again.",detail:text};
  if (/manual_not_supported|event-driven/i.test(text)) {
    return {
      headline: "This agent is event-driven and runs automatically.",
      detail: text,
    };
  }
  if (/zod|validation_error|invalid_type/i.test(text) || text.startsWith("{")) {
    return {
      headline: "The agent received an unexpected input shape.",
      detail: text,
    };
  }
  if (/timeout|ETIMEDOUT|ECONNRESET/i.test(text)) {
    return {
      headline: "The agent timed out reaching an upstream service.",
      detail: text,
    };
  }
  if (/unauthorized|401|forbidden|403/i.test(text)) {
    return {
      headline: "The agent does not have permission to run this action.",
      detail: text,
    };
  }
  if (/connector|integration|connection/i.test(text)) {
    return {
      headline: "An upstream integration failed during this run.",
      detail: text,
    };
  }
  return {
    headline: "The agent failed. Check the run output.",
    detail: text,
  };
}

function AgentErrorPanel({ error }: { error: string }) {
  const f = friendlyError(error);
  if (!f) return null;
  return (
    <div className="error-panel" role="alert">
      <p className="error-title">{f.headline}</p>
      <pre className="json" style={{ marginTop: 8 }}>{f.detail}</pre>
    </div>
  );
}

function InlineAgentError({ error }: { error: string }) {
  const f = friendlyError(error);
  if (!f) return null;
  return <div className="muted" style={{ color: "var(--risk-red)", fontSize: 12 }}>{f.headline}</div>;
}

const sections = [
  ["crews", "Crews", "Choose an agent to see its responsibilities, tools and recent activity."],
  ["background", "Background agents", "Check schedules and event triggers, or start an eligible run."],
  ["runs", "Recent runs", "Review the latest 20 background runs and their results."],
  ["delegations", "Delegations", "See which specialists and tools Verakion used for each request."],
  ["permissions", "Permissions", "Control which agents may run in this organization."],
] as const;

type AgentPermission = {
  id: string;
  crew: string;
  kind: "Background" | "Specialist";
  name: string;
  description: string;
  tools: string[];
  enabled: boolean;
};

function AgentPermissions({ refresh }: { refresh: () => void }) {
  const admin = useAuth().user?.role === "admin";
  const path = "/api/v1/agents/permissions";
  const list = useQuery(() => request<{items:AgentPermission[]}>(path));
  const [notice, setNotice] = useState("");
  const changes = useMutation((item: AgentPermission) =>
    request<{enabled:boolean}>(path + "/" + encodeURIComponent(item.id), {
      method: "PATCH", body: { enabled: !item.enabled },
    }));
  async function toggle(item: AgentPermission) {
    setNotice("");
    const saved = await changes.run(item);
    if (!saved) return;
    setNotice(item.name + (saved.enabled ? " enabled." : " paused."));
    list.refetch();
    refresh();
  }
  return <section className="agent-surface permission-list" aria-label="Agent permissions">
    <div>
      <p>Pausing a background agent stops new manual, scheduled and event runs. Pausing a specialist blocks its delegated work and listed tools across goals, chat and local MCP.</p>
      <p className="muted">Actions already underway can finish. Pausing shared tools can affect other agents. Direct account controls follow user roles.</p>
      {!admin && <p>Only administrators can change these permissions.</p>}
      <span role="status">{notice}</span>
      {list.loading && !list.data && <Loading label="Loading permissions…" />}
      {list.error != null && <ErrorPanel error={list.error} onRetry={list.refetch} />}
      {changes.error != null && <ErrorPanel error={changes.error} />}
    </div>
    {list.data?.items.map(item => <div key={item.id} className="permission-row">
      <div>
        <small className="muted">{item.crew} · {item.kind}</small>
        <strong>{item.name}</strong>
        <p>{item.description}</p>
        {!!item.tools.length && <small className="muted">Tools · {item.tools.map(name=>name.replace(/_/g," ")).join(", ")}</small>}
      </div>
      <span>{item.enabled ? "Enabled" : "Paused"}</span>
      {admin && <button className="btn sm" type="button" onClick={()=>void toggle(item)}
        aria-label={(item.enabled ? "Pause " : "Enable ") + item.name}
        disabled={changes.pending || list.loading || list.error != null}>
        {item.enabled ? "Pause" : "Enable"}
      </button>}
    </div>)}
  </section>;
}

export function AgentsPage() {
  const [params, setParams] = useSearchParams();
  const [section, title, description] = sections.find(([key]) => key === params.get("section")) ?? sections[0];
  const agents = useQuery(() => api.getAgents(), []);
  const runs = useQuery(() => api.getAgentRuns(), []);
  const [runningId, setRunningId] = useState<string | null>(null);
  const canRun=useAuth().user?.role!=="readonly";
  const [accountId,choose]=useState("");
  const accounts=useQuery(()=>canRun ? portfolio() : Promise.resolve([]));
  const runAgent = useMutation((id: string) => api.runAgent(id,id==="save-playbook"?accountId:undefined));
  const [expandedRun, setExpandedRun] = useState<string | null>(null);
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [liveRun, setLiveRun] = useState<AgentRun | null>(null);

  async function onRun(id: string) {
    setRunningId(id);
    const result = await runAgent.run(id);
    setRunningId(null);
    if (result) {
      setOpenRunId(result.id);
      setLiveRun(result);
      agents.refetch();
      runs.refetch();
    }
  }

  // Poll the active run every 2s while it is running.
  useEffect(() => {
    if (!openRunId) return;
    if (liveRun && liveRun.status !== "running") return;
    const id = window.setInterval(async () => {
      try {
        const resp = await api.getAgentRuns();
        const updated = resp.items.find((r) => r.id === openRunId);
        if (updated) {
          setLiveRun(updated);
          if (updated.status !== "running") {
            window.clearInterval(id);
            agents.refetch();
            runs.refetch();
          }
        }
      } catch {
        // ignore transient errors during polling
      }
    }, 2000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRunId, liveRun?.status]);

  return (
    <div className="agents-page">
      <header className="agent-heading">
        <h1 className="page-title">Agents</h1>
        <nav aria-label="Related work">
          <Link to="/?view=goals">Goals</Link>
          <Link to="/?view=tasks">Tasks</Link>
          <Link to="/?view=approvals">Approvals</Link>
        </nav>
      </header>
      <div className="tabs" role="group" aria-label="Agent sections">
        {sections.map(([key, label]) => <button key={key} type="button" aria-pressed={section === key}
          className={section === key ? "active" : ""} onClick={() => setParams({ section: key })}>{label}</button>)}
      </div>
      <div className="agent-heading">
        <div><h2>{title}</h2><p className="muted">{description}</p></div>
        {section === "background" && <Link to="/settings?section=risk">Risk settings</Link>}
        {section === "runs" && <button className="btn sm" disabled={runs.loading} onClick={runs.refetch}>Refresh runs</button>}
        {section === "delegations" && <Link to="/?view=tools">Available tools</Link>}
      </div>

      {section === "permissions" && <AgentPermissions refresh={agents.refetch} />}
      {(section === "crews" || section === "background") && <>
      {agents.error != null && <ErrorPanel error={agents.error} onRetry={agents.refetch} />}
      {agents.loading && <Loading label="Loading agents…" />}
      {agents.data && agents.data.items.length === 0 && <Empty label="No agents registered." />}
      </>}
      {section !== "permissions" && section !== "delegations" && runs.error != null && <ErrorPanel error={runs.error} onRetry={runs.refetch} />}
      {((section === "crews" && agents.data) || section === "delegations") &&
        <Crews view={section} agents={agents.data?.items ?? []} runs={runs.data?.items ?? []}
          refresh={() => { agents.refetch(); runs.refetch(); }} />}

      {section === "background" && <>
      {runAgent.error != null && <ErrorPanel error={runAgent.error} />}
      {!canRun && <p className="muted">Manual runs require manager access.</p>}
      {liveRun && (
        <div className="panel">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <h2 className="section-label" style={{ margin: 0 }}>
              {liveRun.status === "running" && <span className="live-dot" aria-label="Live" />}
              Run output — {liveRun.agentId}
              {liveRun.status === "running" && (
                <span className="muted" style={{ marginLeft: 8, fontSize: 11 }}>Live</span>
              )}
            </h2>
            <button type="button" className="btn sm" onClick={() => { setLiveRun(null); setOpenRunId(null); }}>
              Close
            </button>
          </div>
          <div style={{ marginTop: 8, display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12 }}>
            <span><StatusChip value={liveRun.status} /></span>
            <span className="muted num">Started {relativeTime(liveRun.startedAt)}</span>
            {liveRun.progressState && (
              <span className="muted">Stage: <span className="num">{liveRun.progressState}</span></span>
            )}
            {liveRun.durationMs != null && (
              <span className="muted num">Duration {formatDuration(liveRun.durationMs)}</span>
            )}
          </div>
          {getRunSummary(liveRun) && (
            <p className="ai-text ai-block" style={{ marginTop: 10 }}>{getRunSummary(liveRun)}</p>
          )}
          {liveRun.error && liveRun.status === "failed" && !/manual_not_supported|event-driven/i.test(getRunSummary(liveRun)) && (
            <AgentErrorPanel error={liveRun.error} />
          )}
        </div>
      )}

      {agents.data && agents.data.items.length > 0 && (
        <div className="table-wrap" style={{ marginBottom: 16 }}>
          <table className="data">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Schedule</th>
                <th>Subscribes To</th>
                <th>Last Run</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {agents.data.items.map((a) => {
                const isRunning = runningId === a.id || a.lastRun?.status === "running";
                const recovery=a.id==="save-playbook";
                const isEventDriven = !recovery && a.schedule === null && a.subscribesTo.length > 0;
                const lastSummary = (() => {
                  if (!a.lastRun) return "";
                  // We don't have full lastRun details from the agents endpoint; look at runs list instead.
                  const full = runs.data?.items.find((r) => r.id === a.lastRun!.id);
                  return getRunSummary(full);
                })();
                const findings = (() => {
                  const full = runs.data?.items.find((r) => r.id === a.lastRun?.id);
                  return getOutputField(full, "findings");
                })();
                const recommended = (() => {
                  const full = runs.data?.items.find((r) => r.id === a.lastRun?.id);
                  return getOutputField(full, "recommendedAction");
                })();
                return (
                  <tr key={a.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{a.name}</div>
                      <div className="faint num" style={{ fontSize: 10 }}>v{a.version}</div>
                      {lastSummary && (
                        <div className="muted" style={{ marginTop: 4 }}>
                          <strong className="faint">Last summary:</strong>{" "}
                          <span className="ai-text">{lastSummary}</span>
                        </div>
                      )}
                      {findings && (
                        <div className="muted" style={{ marginTop: 2 }}>
                          <strong className="faint">Last findings:</strong>{" "}
                          <span className="ai-text">{findings}</span>
                        </div>
                      )}
                      {recommended && (
                        <div className="muted" style={{ marginTop: 2 }}>
                          <strong className="faint">Last recommended action:</strong>{" "}
                          <span className="ai-text">{recommended}</span>
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="num">{a.schedule ?? "—"}</div>
                      <div className="faint" style={{ fontSize: 11 }}>{humanizeCron(a.schedule)}</div>
                    </td>
                    <td className="muted" style={{ fontSize: 11 }}>{a.subscribesTo.join(", ") || "—"}</td>
                    <td>
                      {a.lastRun ? (
                        <>
                          {isRunning && <span className="spinner" aria-hidden="true" />}
                          <span className={`chip ${a.lastRun.status === "succeeded" ? "ok" : a.lastRun.status === "failed" ? "bad" : a.lastRun.status === "running" ? "warn" : ""}`}>
                            {displayStatus(a.lastRun.status)}
                          </span>{" "}
                          <span className="muted num">{relativeTime(a.lastRun.startedAt)}</span>
                          {a.lastRun.error && <InlineAgentError error={a.lastRun.error} />}
                        </>
                      ) : (
                        <span className="faint">Never run</span>
                      )}
                    </td>
                    <td>
                      {recovery && canRun && <div className="op-row">
                        <select className="select" aria-label="Save playbook account" value={accountId} disabled={isRunning} onChange={e=>choose(e.target.value)}>
                          <option value="">Select account</option>
                          {accounts.data?.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
                        </select>
                        {accounts.error!=null && <ErrorPanel error={accounts.error} onRetry={accounts.refetch}/>}
                      </div>}
                      <button
                        type="button"
                        className="btn sm"
                        disabled={!a.enabled || !canRun || runningId !== null || isRunning || isEventDriven || (recovery && !accountId)}
                        title={isEventDriven ? `Event-driven. Runs automatically on: ${a.subscribesTo.join(", ")}` : undefined}
                        onClick={() => onRun(a.id)}
                      >
                        {!a.enabled ? "Paused" : isEventDriven ? "Event-driven" : isRunning ? "Running…" : "Run now"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      </>}
      {section === "runs" && <>
      {runs.loading && <Loading label="Loading runs…" />}
      {runs.data && runs.data.items.length === 0 && <Empty label="No agent runs yet." />}
      {runs.data && runs.data.items.length > 0 && (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Status</th>
                <th>Trigger</th>
                <th className="num">Started</th>
                <th className="num">Duration</th>
                <th>Summary</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {runs.data.items.slice(0, 20).map((r) => (
                <RunRow
                  key={r.id}
                  run={r}
                  expanded={expandedRun === r.id}
                  onToggle={() => setExpandedRun(expandedRun === r.id ? null : r.id)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      </>}
    </div>
  );
}

function RunRow({
  run,
  expanded,
  onToggle,
}: {
  run: AgentRun;
  expanded: boolean;
  onToggle: () => void;
}) {
  const summary = getRunSummary(run);
  const truncated = summary.length > 200 ? summary.slice(0, 200) + "…" : summary;
  return (
    <>
      <tr>
        <td className="num">{run.agentId}</td>
        <td><StatusChip value={run.status} /></td>
        <td className="muted">{run.trigger}</td>
        <td className="num">{relativeTime(run.startedAt)}</td>
        <td className="num">{formatDuration(run.durationMs)}</td>
        <td style={{ maxWidth: 360 }}>
          {summary ? (
            <span className="ai-text">{expanded ? summary : truncated}</span>
          ) : (
            <span className="faint">—</span>
          )}
          {run.error && <InlineAgentError error={run.error} />}
        </td>
        <td>
          {summary.length > 200 ? (
            <button type="button" className="btn sm" onClick={onToggle} aria-expanded={expanded}>
              {expanded ? "Collapse" : "Expand"}
            </button>
          ) : null}
        </td>
      </tr>
    </>
  );
}
