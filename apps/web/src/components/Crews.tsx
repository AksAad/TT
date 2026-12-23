import { useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import type { AgentInfo, AgentRun } from "../api/types";
import { useQuery } from "../hooks/useQuery";
import { relativeTime, formatDateTime, humanizeCron } from "../lib/format";
import { ErrorPanel } from "./ErrorPanel";
import { Empty, Loading } from "./States";
import { StatusChip } from "./StatusChip";

type Directory = {
  crews: [string, string, string[]][];
  active: { id: string; name: string; status: string; kind: string; agent: string; tool: string; sender: string | null }[];
};
type Trace = { run: string; subagent: string | null; kind: string; tool: string | null; time: string; summary: string | null };
type Delegations = { specialists: { name: string; description: string; toolNames: string[] }[]; traces: Trace[] };
type Props = { view: "crews" | "delegations"; agents: AgentInfo[]; runs: AgentRun[]; refresh: () => void };

function TraceList({ traces }: { traces: Trace[] }) {
  if (!traces.length) return <Empty label="No matching steps in the last 150 traces." />;
  return <ol className="agent-history">
    {traces.map((t, i) => <li key={i}>
      <strong>{(t.subagent || "Verakion").replace(/_/g, " ")}</strong> · {t.kind} {t.tool}
      <small>{formatDateTime(t.time)} · Run {t.run.slice(0, 8)}</small>
      {t.summary && <p>{t.summary}</p>}
    </li>)}
  </ol>;
}

function SetupLink({ crew }: { crew: string }) {
  if (["Communication", "Scheduling", "Connectivity", "Outreach"].includes(crew)) {
    return <Link to="/settings?section=connections">Connection settings</Link>;
  }
  if (crew === "Recovery") return <Link to="/settings?section=risk">Risk settings</Link>;
  return <Link to="/settings?section=health">Health settings</Link>;
}

export function Crews({ agents, runs, refresh, view }: Props) {
  const [crew, pick] = useState("");
  const [status, filter] = useState("");
  const [query, search] = useState("");
  const [step, setStep] = useState("");
  const [id, select] = useState("");
  const activity = useQuery(() => request<Delegations>("/api/v1/verakion/delegations"));
  const roster = useQuery(() => request<Directory>("/api/v1/verakion/crews"));
  if (activity.error) return <ErrorPanel error={activity.error} onRetry={activity.refetch} />;
  if (!activity.data) return <Loading label="Reading execution history…" />;
  const { specialists, traces } = activity.data;

  if (view === "delegations") {
    const matching = traces.filter(t => [t.subagent || "Verakion", t.kind, t.tool, t.run, t.summary]
      .join(" ").toLowerCase().includes(step.toLowerCase().trim()));
    return <section className="agent-surface">
      <div className="agent-filters">
        <input className="input" type="search" placeholder="Search agent, tool or run" aria-label="Search delegations"
          value={step} onChange={e => setStep(e.target.value)} />
        <span className="muted">{matching.length} of {traces.length} steps</span>
        <button className="btn sm" disabled={activity.loading} onClick={activity.refetch}>Refresh traces</button>
      </div>
      <TraceList traces={matching} />
    </section>;
  }
  if (roster.error) return <ErrorPanel error={roster.error} onRetry={roster.refetch} />;
  if (!roster.data) return <Loading label="Loading crews…" />;
  const { crews, active } = roster.data;
  const people = crews.flatMap(([name, purpose, ids]) => ids.map(key => {
    const a = agents.find(x => x.id === key);
    const specialist = specialists.find(s => s.name === key);
    const steps = traces.filter(t => t.subagent === key);
    const jobs = active.filter(job => job.agent === key);
    const time = a?.lastRun?.startedAt ?? steps[0]?.time;
    const state = jobs[0]?.status ?? (a ? a.lastRun?.status ?? "No runs" : !specialist ? "Unavailable"
      : !time ? "No traces" : steps[0].kind === "error" ? "failed" : "Recorded");
    const label = a?.name ?? key.replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
    return { id: key, name, purpose, label, state, a, specialist, steps, time, jobs };
  }));
  const filtered = people.filter(p => (!crew || p.name === crew) && (!status || status === p.state)
    && [p.label, p.id, p.name, p.purpose, p.specialist?.toolNames.join(" ")].join(" ")
      .toLowerCase().includes(query.toLowerCase().trim()));
  const person = filtered.find(p => p.id === id) ?? filtered[0];
  const history = runs.filter(r => r.agentId === person?.id);
  const { a, specialist } = person ?? {};
  return <section className="agent-surface">
    <div className="agent-heading">
      <strong>{crews.length} crews · {people.filter(p => p.a || p.specialist).length} agents</strong>
      <span className="muted">{agents.length} background agents · {specialists.length} specialists</span>
    </div>
    <div className="agent-filters">
      <input className="input" type="search" placeholder="Agent or tool" aria-label="Search agents" value={query} onChange={e => search(e.target.value)} />
      <select className="select" aria-label="Crew" value={crew} onChange={e => pick(e.target.value)}>
        <option value="">All crews</option>
        {crews.map(([name]) => <option key={name}>{name}</option>)}
      </select>
      <select className="select" aria-label="Execution status" value={status} onChange={e => filter(e.target.value)}>
        <option value="">All statuses</option>
        {Array.from(new Set(people.map(p => p.state))).map(s => <option key={s}>{s}</option>)}
      </select>
      <button className="btn sm" disabled={activity.loading || roster.loading}
        onClick={() => { activity.refetch(); roster.refetch(); refresh(); }}>Refresh traces</button>
    </div>
    {!person ? <div className="agent-heading">
      <span>No roles match these filters.</span>
      <button className="btn sm" onClick={() => { search(""); pick(""); filter(""); }}>Clear filters</button>
    </div> : <div className="crews">
      <div className="agent-choices" role="group" aria-label="Agent directory">
        {crews.map(([name]) => {
          const members = filtered.filter(p => p.name === name);
          return members.length > 0 && <section key={name}>
            <h3>{name}</h3>
            {members.map(p => <button key={p.id} className="agent-choice" aria-pressed={person.id === p.id}
              onClick={() => select(p.id)}>{p.label}<small>{p.state}</small></button>)}
          </section>;
        })}
      </div>
      <section className="agent-info" aria-label="Selected agent" key={person.id}>
        <small>{person.name} · {a ? "Background agent" : specialist ? "Specialist" : "Unregistered"}</small>
        <div className="agent-heading"><h3>{person.label}</h3><StatusChip value={person.state} /></div>
        <p>{person.purpose}</p>
        {specialist && <>
          <p>{specialist.description}</p>
          <h4>Tools</h4>
          <p>{specialist.toolNames.join(", ")}</p>
          <p className="muted">Account changes require manager access and follow your action policy.</p>
          {person.jobs.map(job => <p key={job.id}>
            <Link to="/?view=goals">{job.name} · {job.kind}</Link> · {job.status}<br />
            {job.sender?.replace(/_/g, " ") ?? "Verakion"} delegated {job.tool}
          </p>)}
        </>}
        {a && <>
          <h4>Schedule</h4>
          <p>{humanizeCron(a.schedule)} · {a.subscribesTo.join(", ") || "Manual run available"}</p>
          <p className="muted">Uses portfolio data and built-in services. Manual runs require manager access.</p>
          {a.lastRun?.status === "running" && <strong>{history[0]?.progressState || "Running"}</strong>}
          {a.lastRun?.error && <p role="alert">{a.lastRun.error}</p>}
        </>}
        {person.state === "Unavailable" && <p>Agent unavailable on this server.</p>}
        <nav aria-label="Agent setup">
          <SetupLink crew={person.name} />
          {a && <Link to="/agents?section=background">Background controls</Link>}
          {specialist && <Link to="/?view=tools">Tool directory</Link>}
        </nav>
        <h4>Recent activity {person.time && <span className="muted">· {relativeTime(person.time)}</span>}</h4>
        {specialist && <TraceList traces={person.steps} />}
        {a && (!history.length ? <p className="muted">No recent runs for this agent.</p> :
          <ol className="agent-history">{history.map(r => <li key={r.id}>
            <small>{formatDateTime(r.startedAt)} · {r.status}</small>{r.error || r.summary || r.trigger}
          </li>)}</ol>)}
      </section>
    </div>}
  </section>;
}
