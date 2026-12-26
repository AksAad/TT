import { Membership } from "../components/Membership";
import { DeviceSettings } from "../components/DesktopManagement";
import { HealthWeightsSettings } from "../components/Intelligence";
import { Link, useSearchParams } from "react-router-dom";
import "./settings.css";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, api, request } from "../api/client";
import type { ChurnDefinition } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ErrorPanel } from "../components/ErrorPanel";
import { Empty, Loading } from "../components/States";
import { useMutation, useQuery } from "../hooks/useQuery";
import { formatDateTime } from "../lib/format";

export function SettingsPage() {
  const [params,setParams]=useSearchParams();
  const admin=useAuth().user?.role==="admin";
  const sections=[["organization","Organization"],["health","Health weights"],["risk","Risk & churn"],["connections","Connections"],
    ...(window.desktopWorkspace?[["device","Desktop"]]:[])]
    .filter(([key])=>admin || key!=="health");
  const section=params.has("google")||params.has("google_error")?"connections":
    sections.find(([id])=>id===params.get("section"))?.[0] ?? "organization";
  const { data, loading, error, refetch } = useQuery(() => api.getSettings(), []);
  const [outreachThreshold, setOutreachThreshold] = useState("");
  const [criticalThreshold, setCriticalThreshold] = useState("");
  const [saved, setSaved] = useState(false);
  const save = useMutation((patch: { outreachRiskThreshold: number; criticalRiskThreshold: number }) =>
    api.updateSettings(patch),
  );

  useEffect(() => {
    if (data) {
      setOutreachThreshold(String(data.outreachRiskThreshold));
      setCriticalThreshold(String(data.criticalRiskThreshold));
    }
  }, [data]);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    const result = await save.run({
      outreachRiskThreshold: Number(outreachThreshold),
      criticalRiskThreshold: Number(criticalThreshold),
    });
    if (result) {
      setSaved(true);
      refetch();
    }
  }

  return (
    <div className="settings-page">
      <h1 className="page-title">Settings</h1>
      <p className="page-sub">Manage workspace access, scoring rules and connected services.</p>
      <nav className="settings-nav" aria-label="Settings sections">
        {sections.map(([id,name])=><button key={id} type="button" aria-pressed={section===id}
          onClick={()=>setParams({section:id})}>{name}</button>)}
      </nav>
      {section==="organization" && <Membership/>}
      {section==="device" && <DeviceSettings admin={admin}/>}
      {section==="health" && <HealthWeightsSettings/>}

      {error != null && (
        <div className="error-panel">
          <p className="error-title">We couldn’t load your workspace settings.</p>
          <p className="error-recovery">
            This is usually because the API is unreachable or your session has expired.
            Try the steps below in order:
          </p>
          <ol style={{ margin: "0 0 10px 18px", color: "var(--text-dim)", fontSize: 13 }}>
            <li>Click <em>Retry</em> below.</li>
            <li>{window.desktopWorkspace?.workspaceId?"Check your organization network or VPN.":"Close and reopen Verakis to restart local services."}</li>
            <li>If both fail, sign out and back in to refresh your token.</li>
          </ol>
          <button type="button" className="btn sm" onClick={refetch}>Retry</button>
        </div>
      )}
      {loading && <Loading label="Loading settings…" />}

      {section==="connections" && <>
        {admin && <GoogleClientSettings/>}
        <GoogleConnectPanel />
      </>}

      {data && (
        <>
          {section==="risk" && <div className="panel">
            <h2 className="section-label">Risk Thresholds</h2>
            <p className="muted">Set the minimum risk scores for outreach and critical follow-up. Scores range from 0 to 100.</p>
            {!admin && <p>Only administrators can change these thresholds.</p>}
            {save.error != null && <ErrorPanel error={save.error} />}
            <form onSubmit={onSave} onChange={()=>setSaved(false)}>
              <fieldset disabled={!admin || save.pending}>
              <div className="form-row" style={{ maxWidth: 420 }}>
                <div className="field">
                  <label htmlFor="set-outreach">Outreach risk threshold</label>
                  <input
                    id="set-outreach"
                    className="input"
                    type="number"
                    min={0}
                    max={100}
                    required
                    value={outreachThreshold}
                    onChange={(e) => setOutreachThreshold(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="set-critical">Critical risk threshold</label>
                  <input
                    id="set-critical"
                    className="input"
                    type="number"
                    min={Number(outreachThreshold)}
                    max={100}
                    required
                    value={criticalThreshold}
                    onChange={(e) => setCriticalThreshold(e.target.value)}
                  />
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {admin && <button type="submit" className="btn" disabled={save.pending}>
                  {save.pending ? "Saving…" : "Save thresholds"}
                </button>}
                {saved && <span style={{ color: "var(--risk-green)", fontSize: 12 }}>Saved.</span>}
              </div>
              </fieldset>
            </form>
          </div>}

          {section==="connections" && <div className="panel">
            <h2 className="section-label">AI Provider</h2>
            <p className="num" style={{ margin: 0 }}>{data.aiProvider}</p>
            <p className="faint" style={{ fontSize: 11, margin: "4px 0 0" }}>
              Configured at deployment. AI outputs are assistive and always reviewable.
            </p>
            <div className="op-row"><Link to="/integrations">Manage integrations</Link><Link to="/?view=tools">Inspect MCP tools</Link></div>
          </div>}

          {section==="risk" && <ChurnDefinitionsPanel />}
        </>
      )}
    </div>
  );
}

function ChurnDefinitionsPanel() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data, loading, error, refetch } = useQuery(() => api.getChurnDefinitions(), []);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const remove = useMutation((id: string) => api.deleteChurnDefinition(id));
  const activate = useMutation((id: string) => api.activateChurnDefinition(id));

  const allowedRules = data?.allowedRules ?? [];

  return (
    <div className="panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h2 className="section-label" style={{ margin: 0 }}>Churn Definitions</h2>
        {!isAdmin && <span className="faint" style={{ fontSize: 11 }}>Admin only</span>}
      </div>
      {error != null && <ErrorPanel error={error} onRetry={refetch} />}
      {remove.error != null && <ErrorPanel error={remove.error} />}
      {activate.error != null && <ErrorPanel error={activate.error} />}
      {loading && <Loading label="Loading definitions…" />}
      {data && data.items.length === 0 && !creating && <Empty label="No churn definitions configured." />}
      {data && data.items.length > 0 && (
        <div className="table-wrap" style={{ border: "none" }}>
          <table className="data">
            <thead>
              <tr>
                <th>Name</th>
                <th>Description</th>
                <th>Rule</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((d) =>
                editingId === d.id ? (
                  <tr key={d.id}>
                    <td colSpan={5}>
                      <ChurnDefinitionForm
                        initial={d}
                        allowedRules={allowedRules}
                        isAdmin={isAdmin}
                        onCancel={() => setEditingId(null)}
                        onSaved={() => {
                          setEditingId(null);
                          refetch();
                        }}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={d.id}>
                    <td style={{ fontWeight: 600 }}>{d.name}</td>
                    <td className="muted">{d.description}</td>
                    <td className="num" style={{ fontSize: 11 }}>{d.rule}</td>
                    <td>{d.active ? <span className="chip ok">ACTIVE</span> : <span className="chip">INACTIVE</span>}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={!isAdmin}
                          title={isAdmin ? "Edit" : "Admin only"}
                          onClick={() => setEditingId(d.id)}
                        >
                          Edit
                        </button>
                        {!d.active && (
                          <button
                            type="button"
                            className="btn sm"
                            disabled={!isAdmin || activate.pending}
                            onClick={async () => {
                              const r = await activate.run(d.id);
                              if (r) refetch();
                            }}
                          >
                            Activate
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn sm danger"
                          disabled={!isAdmin || d.active || remove.pending}
                          title={d.active ? "Active definitions cannot be deleted" : isAdmin ? "Delete" : "Admin only"}
                          onClick={async () => {
                            if (!window.confirm(`Delete "${d.name}"?`)) return;
                            await remove.run(d.id);
                            refetch();
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <div style={{ marginTop: 12 }}>
          <ChurnDefinitionForm
            allowedRules={allowedRules}
            isAdmin={isAdmin}
            onCancel={() => setCreating(false)}
            onSaved={() => {
              setCreating(false);
              refetch();
            }}
          />
        </div>
      )}

      {!creating && (
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn" disabled={!isAdmin} onClick={() => setCreating(true)}>
            Create new
          </button>
        </div>
      )}
    </div>
  );
}

function ChurnDefinitionForm({
  initial,
  allowedRules,
  isAdmin,
  onCancel,
  onSaved,
}: {
  initial?: ChurnDefinition;
  allowedRules: string[];
  isAdmin: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [rule, setRule] = useState(initial?.rule ?? allowedRules[0] ?? "");
  const [active, setActive] = useState(initial?.active ?? false);
  const save = useMutation(() => {
    if (initial) {
      return api.updateChurnDefinition(initial.id, { name, description, rule, active });
    }
    return api.createChurnDefinition({ name, description, rule, active });
  });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const r = await save.run();
    if (r) onSaved();
  }

  return (
    <form onSubmit={onSubmit} style={{ background: "var(--bg-inset)", padding: 10, border: "1px solid var(--border)" }}>
      {save.error != null && <ErrorPanel error={save.error} />}
      <div className="form-row">
        <div className="field">
          <label>Name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required disabled={!isAdmin} />
        </div>
        <div className="field">
          <label>Rule</label>
          <select className="select" value={rule} onChange={(e) => setRule(e.target.value)} disabled={!isAdmin}>
            {allowedRules.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label>Description</label>
        <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} disabled={!isAdmin} />
      </div>
      <div className="field">
        <label>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} disabled={!isAdmin} /> Active
        </label>
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" className="btn sm" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn primary" disabled={!isAdmin || save.pending}>
          {save.pending ? "Saving…" : initial ? "Save changes" : "Create"}
        </button>
      </div>
    </form>
  );
}

// Map opaque error codes returned from the OAuth callback URL into actionable
// messages the user can act on. Keep this list aligned with the `google_error`
// strings emitted by apps/api/src/http/routes/google-oauth.ts.
function describeGoogleError(code: string): { message: string; recovery: string } {
  switch (code) {
    case "invalid_state":
      return {
        message: "The Google sign-in link expired or was reused.",
        recovery: "Click Connect Google again to start a fresh authorisation.",
      };
    case "access_denied":
      return {
        message: "Google sign-in was cancelled.",
        recovery: "Click Connect Google and approve the requested scopes.",
      };
    case "user_not_found":
      return {
        message: "Your Verakis user record was not found when the callback returned.",
        recovery: "Sign out and sign back in, then retry Connect Google.",
      };
    case "token_exchange_failed":
      return {
        message: "Google rejected the authorization code exchange.",
        recovery: "Verify the OAuth client id/secret and the registered redirect URI in Google Cloud Console.",
      };
    case "persist_failed":
      return {
        message: "Tokens were received from Google but could not be stored.",
        recovery: "Check the API logs for a database error and retry.",
      };
    default:
      return {
        message: `Google sign-in failed: ${code}`,
        recovery: "Click Connect Google to retry. If the problem persists, check the API logs.",
      };
  }
}

function GoogleClientSettings() {
  const path="/api/v1/workspace/google";
  type Status = {configured:boolean; secure:boolean; managed:boolean; redirectUri:string};
  const {data,error,refetch}=useQuery(()=>request<Status>(path));
  const save=useMutation((body:{clientId:string;clientSecret:string})=>request<Status>(path,{method:"PUT",body}));
  const [saved,setSaved]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const form=event.currentTarget;
    const fields=new FormData(form);
    const result=await save.run({clientId:String(fields.get("clientId")),clientSecret:String(fields.get("clientSecret"))});
    if (result) {form.reset();setSaved(true);refetch();}
  }
  if (error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if (!data) return <Loading label="Checking OAuth settings…"/>;
  return <section className="panel">
    <h2 className="section-label">Google OAuth client · {data.configured?"Configured":"Not configured"}</h2>
    <p>Enable Gmail and Calendar in Google Cloud and register this redirect URI for the organization’s OAuth web client.</p>
    <code style={{overflowWrap:"anywhere",userSelect:"all"}}>{data.redirectUri}</code>
    {data.managed ? <p>Managed by the deployment administrator.</p> :
      !data.secure ? <p>This deployment needs a private encryption key before saving credentials.</p> :
      <form className="op-editor" onSubmit={submit}>
        <label>Client ID<input name="clientId" required maxLength={255} autoComplete="off"/></label>
        <label>Client secret<input name="clientSecret" type="password" required minLength={8} maxLength={512} autoComplete="off"/></label>
        <button type="submit" className="btn primary" disabled={save.pending}>{save.pending?"Saving…":"Save OAuth client"}</button>
      </form>}
    {save.error != null && <ErrorPanel error={save.error}/>}
    {saved && <p role="status">Client saved. Connect your Google account below to verify access.</p>}
  </section>;
}

function GoogleConnectPanel() {
  const status = useQuery(() => api.getGoogleStatus(), []);
  useEffect(()=>{
    window.addEventListener("focus",status.refetch);
    return ()=>window.removeEventListener("focus",status.refetch);
  },[status.refetch]);
  const start = useMutation(() => api.startGoogleConnect(window.location.pathname));
  const disconnect = useMutation(() => api.disconnectGoogle());
  // Reflect ?google=connected / ?google_error=… from the OAuth callback redirect.
  // Without this, the previous Settings page silently ignored every failure.
  const [callbackError, setCallbackError] = useState<ApiError | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ok = params.get("google");
    const err = params.get("google_error");
    if (!ok && !err) return;
    if (err) {
      const { message, recovery } = describeGoogleError(err);
      setCallbackError(
        new ApiError(0, {
          code: "GOOGLE_CONNECT_FAILED",
          message,
          recovery,
          retryable: false,
        }),
      );
    }
    if (ok === "connected") status.refetch();
    params.delete("google");
    params.delete("google_error");
    params.set("section","connections");
    const next = params.toString();
    const url = window.location.pathname + (next ? `?${next}` : "") + window.location.hash;
    window.history.replaceState(null, "", url);
    // status is a stable ref-bag from useQuery; refetch is a stable callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onConnect() {
    setCallbackError(null);
    const result = await start.run();
    if (result?.url) {
      if (location.protocol === "verakis:") window.open(result.url,"_blank","noopener,noreferrer");
      else window.location.assign(result.url);
    }
  }

  async function onDisconnect() {
    const result = await disconnect.run();
    if (result) status.refetch();
  }

  return (
    <div className="panel">
      <h2 className="section-label">Google Workspace</h2>
      {callbackError && <ErrorPanel error={callbackError} />}
      {status.error != null && <ErrorPanel error={status.error} onRetry={status.refetch} />}
      {start.error != null && <ErrorPanel error={start.error} />}
      {disconnect.error != null && <ErrorPanel error={disconnect.error} />}
      {status.loading && <Loading label="Checking Google connection…" />}
      {status.data && (
        <>
          {status.data.connected ? (
            <div>
              <p style={{ margin: 0 }}>
                Connected as <strong>{status.data.email ?? "unknown"}</strong>
              </p>
              <p className="faint" style={{ fontSize: 11, margin: "2px 0 8px" }}>
                Scopes: {status.data.scopes.join(", ") || "—"}
                {status.data.expiresAt ? ` · expires ${formatDateTime(status.data.expiresAt)}` : ""}
              </p>
              <button type="button" className="btn sm danger" disabled={disconnect.pending} onClick={onDisconnect}>
                {disconnect.pending ? "Disconnecting…" : "Disconnect Google"}
              </button>
            </div>
          ) : (
            <div>
              <p style={{ margin: 0 }}>Connect Google Workspace to send Gmail outreach and create Calendar events with Meet links.</p>
              <p className="disclaimer">Read/send scoped to your own account. Nothing is sent without explicit per-message approval.</p>
              <button type="button" className="btn primary" disabled={start.pending} onClick={onConnect}>
                {start.pending ? "Redirecting…" : "Connect Google"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
