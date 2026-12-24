/**
 * Integrations page — split into two tabs to remove the CSV-Connector / CSV-Upload
 * redundancy noted in the UX audit:
 *
 *   • Connectors  — external, syncing data sources (Salesforce, HubSpot, …)
 *   • Imports     — manual file-based imports (CSV)
 *
 * The synthetic "csv" connector card is filtered out of Available Connectors so
 * users see exactly one path for each capability.
 */
import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { CustomerImport } from "./CustomerImport";
import { request, api } from "../api/client";
import type { ConnectorInfo, SyncResult } from "../api/types";
import { ErrorPanel } from "../components/ErrorPanel";
import { StatusChip } from "../components/StatusChip";
import { Empty, Loading } from "../components/States";
import { useMutation, useQuery } from "../hooks/useQuery";
import { formatDateTime, relativeTime } from "../lib/format";



function connectionPill(enabled: boolean, lastSyncStatus: string) {
  if (!enabled) return <span className="health-pill" style={{ color: "var(--text-dim)", borderColor: "var(--border-strong)" }}>Disconnected</span>;
  if (lastSyncStatus === "failed") return <span className="health-pill bad">Sync failed</span>;
  if (lastSyncStatus !== "success") return <span className="health-pill">Not tested</span>;
  return <span className="health-pill ok">Connected</span>;
}

function healthIndicator(lastSyncStatus: string, lastSyncAt: string | null) {
  if (lastSyncStatus === "failed") return <span className="health-pill bad">Failed</span>;
  if (lastSyncStatus !== "success" || !lastSyncAt) return <span className="health-pill warn">Stale</span>;
  const ageMs = Date.now() - new Date(lastSyncAt).getTime();
  if (ageMs > 24 * 60 * 60 * 1000) return <span className="health-pill warn">Stale</span>;
  return <span className="health-pill ok">Healthy</span>;
}

interface FieldDef {
  key: string;
  label: string;
  secret: boolean;
  placeholder?: string;
}

const CONNECTOR_FIELDS: Record<string, FieldDef[]> = {
  salesforce: [
    { key: "instanceUrl", label: "Instance URL", secret: false, placeholder: "https://yourco.my.salesforce.com" },
    { key: "accessToken", label: "Access token", secret: true },
  ],
  hubspot: [{ key: "accessToken", label: "Access Token", secret: true }],
  mixpanel: [
    { key: "projectId", label: "Project ID", secret: false },
    { key: "bookmarkId", label: "Saved Insights report ID", secret: false },
    { key: "serviceAccount", label: "Service account (username:secret)", secret: true },
  ],
  zendesk: [
    { key: "subdomain", label: "Subdomain", secret: false, placeholder: "yourco" },
    { key: "email", label: "Admin email", secret: false },
    { key: "apiToken", label: "API Token", secret: true },
  ],
};

export function IntegrationsPage() {
  const [params,setParams] = useSearchParams();
  const tab = params.get("section")==="imports" ? "imports" : "connectors";
  const role=useAuth().user?.role;
  const admin=role==="admin";
  const canSync=!!role && role!=="readonly";
  const [editing,edit] = useState<string | null>(null);
  const { data, loading, error, refetch } = useQuery(() => api.getIntegrations(), []);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<{ name: string; result: SyncResult } | null>(null);
  const [configureConnector, setConfigureConnector] = useState<ConnectorInfo | null>(null);
  const sync = useMutation((id: string) => api.syncIntegration(id));
  const toggle = useMutation((id: string, enabled: boolean) => api.updateIntegration(id, { enabled }));

  async function onSync(id: string, name: string) {
    setSyncingId(id);
    setSyncResult(null);
    const result = await sync.run(id);
    setSyncingId(null);
    if (result) setSyncResult({ name, result });
    refetch();
  }

  const externalConfigured = data?.items.filter((i) => i.connectorId !== "csv") ?? [];
  const availableConnectors = data?.available.filter((c) => c.id !== "csv") ?? [];

  return (
    <div>
      <div className="page-header-row">
        <div>
          <h1 className="page-title">Integrations</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            Connect external systems to feed the signal pipeline, or import data manually. <Link to="/settings?section=connections">Gmail and Calendar setup</Link>
          </p>
        </div>
        <div className="tabs" role="tablist" aria-label="Integration sources">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "connectors"}
            className={tab === "connectors" ? "active" : ""}
            onClick={() => setParams({})}
          >
            Connectors
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "imports"}
            className={tab === "imports" ? "active" : ""}
            onClick={() => setParams({section:"imports"})}
          >
            Imports
          </button>
        </div>
      </div>

      {error != null && <ErrorPanel error={error} onRetry={refetch} />}
      {sync.error != null && <ErrorPanel error={sync.error} />}
      {toggle.error != null && <ErrorPanel error={toggle.error} />}
      {loading && <Loading label="Loading integrations…" />}

      {syncResult && (
        <div className={syncResult.result.warnings.length ? "banner warn" : "banner ok"}>
          <div>
            <strong>{syncResult.name}</strong> {syncResult.result.warnings.length ? "needs attention" : "synced successfully"}
            <span className="faint" style={{ marginLeft: 8 }}>
              {syncResult.result.accounts} accounts · {syncResult.result.signals} signals
            </span>
          </div>
          <button type="button" className="btn sm ghost" onClick={() => setSyncResult(null)}>Dismiss</button>
        </div>
      )}
      {syncResult?.result.warnings.length ? (
        <div className="banner warn">
          <div>
            <strong>Sync warnings</strong>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {syncResult.result.warnings.map((w, i) => (<li key={i}>{w}</li>))}
            </ul>
          </div>
        </div>
      ) : null}

      {data && tab === "connectors" && (
        <>
          <h2 className="subsection-label">Configured connectors</h2>
          {!admin && <p className="muted">Only administrators can configure connectors.</p>}
          {externalConfigured.length === 0 && (
            <Empty
              label="No external connectors configured yet."
              hint="Salesforce, HubSpot, Mixpanel, and Zendesk are available below. Read-only credentials are recommended."
            />
          )}
          {externalConfigured.length > 0 && (
            <div className="table-wrap" style={{ marginBottom: 18 }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Connector</th>
                    <th>Status</th>
                    <th>Enabled</th>
                    <th>Access</th>
                    <th>Last sync</th>
                    <th>Health</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {externalConfigured.map((i) => (
                    <tr key={i.id}>
                      <td style={{ fontWeight: 600 }}>{i.name}</td>
                      <td className="muted">{i.connectorId}</td>
                      <td>{connectionPill(i.enabled, i.lastSyncStatus)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={!admin || toggle.pending || syncingId===i.id}
                          onClick={async () => {
                            const result = await toggle.run(i.id, !i.enabled);
                            if (result) refetch();
                          }}
                        >
                          {i.enabled ? "Disable" : "Enable"}
                        </button>
                        {admin && <button type="button" className="btn sm ghost" disabled={syncingId===i.id}
                          onClick={()=>{
                            const info=data?.available.find(x=>x.id===i.connectorId);
                            if(info){edit(i.id);setConfigureConnector({...info,name:i.name});}
                          }}>Replace credentials</button>}
                      </td>
                      <td>{i.readOnly ? <span className="chip ok">Read-only</span> : <span className="chip warn">Read-write</span>}</td>
                      <td title={i.lastSyncAt ? formatDateTime(i.lastSyncAt) : undefined}>
                        {i.lastSyncAt ? relativeTime(i.lastSyncAt) : "Never"}
                        {i.lastSyncStatus === "failed" && (
                          <div style={{ marginTop: 4 }}><StatusChip value={i.lastSyncStatus} /></div>
                        )}
                        {i.lastSyncError && (
                          <div style={{ color: "var(--risk-red)", fontSize: 11, marginTop: 4 }}>{i.lastSyncError}</div>
                        )}
                      </td>
                      <td>{healthIndicator(i.lastSyncStatus, i.lastSyncAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={!canSync || !!syncingId || !i.enabled}
                          onClick={() => onSync(i.id, i.name)}
                        >
                          {syncingId === i.id ? "Syncing…" : i.lastSyncStatus === "failed" ? "Retry sync" : "Sync now"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h2 className="subsection-label">Available connectors</h2>
          {availableConnectors.length === 0 && <Empty label="No connectors available." />}
          {availableConnectors.length > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
              {availableConnectors.map((c) => (
                <div key={c.id} className="connector-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{c.name}</div>
                      <div className="faint" style={{ fontSize: 11, marginTop: 2 }}>v{c.version} · {c.id}</div>
                    </div>
                    <button type="button" className="btn sm primary" disabled={!admin} onClick={() => {edit(null);setConfigureConnector(c);}}>
                      Connect
                    </button>
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                    {c.capabilities.join(" · ")}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "imports" && (
        canSync ? <CustomerImport/> : <p>Ask a customer success manager to import customer data.</p>
      )}

      {configureConnector && (
        <ConfigureConnectorModal
          connector={configureConnector}
          editing={editing}
          onClose={() => setConfigureConnector(null)}
          onCreated={() => {
            setConfigureConnector(null);
            refetch();
          }}
        />
      )}
    </div>
  );
}

function ConfigureConnectorModal({
  connector,
  editing,
  onClose,
  onCreated,
}: {
  connector: ConnectorInfo;
  editing: string | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const fields = CONNECTOR_FIELDS[connector.id] ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [name, setName] = useState(connector.name);
  const create = useMutation(() => {
    const secrets = values;
    if (editing) return request("/api/v1/integrations/"+encodeURIComponent(editing),{
      method:"PATCH",body:{settings:{secrets}}
    });
    return api.createIntegration({
      connectorId: connector.id,
      name,
      settings: { secrets },
    });
  });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const result = await create.run();
    if (result) onCreated();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{editing ? "Replace credentials for" : "Connect"} {connector.name}</h3>
        {connector.id==="mixpanel" && <p className="muted">Use a US Insights report grouped by account ID. Name the series dau_wau_ratio, sessions_30d, feature_adoption_pct and days_since_last_login. Import matching mixpanel_id values first.</p>}
        {connector.id==="zendesk" && <p className="muted">Map organization IDs to zendesk_id in Imports before the first sync.</p>}
        {create.error != null && <ErrorPanel error={create.error} />}
        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="cc-name">Integration name</label>
            <input id="cc-name" disabled={!!editing} className="input" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          {fields.map((f) => (
            <div className="field" key={f.key}>
              <label htmlFor={`cc-${f.key}`}>
                {f.label} {f.secret && <span className="faint">· stored encrypted</span>}
              </label>
              <input
                id={`cc-${f.key}`}
                className="input"
                type={f.secret ? "password" : "text"}
                placeholder={f.placeholder}
                value={values[f.key] ?? ""}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                required
              />
            </div>
          ))}
          <p className="disclaimer">Use read-only credentials. Saving encrypts your settings. Run Sync to test access. Replace expired tokens here.</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="btn sm ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={create.pending}>
              {create.pending ? "Saving…" : "Save integration"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
