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
import { useRef, useState, type FormEvent } from "react";
import { api } from "../api/client";
import type { ConnectorInfo, CsvUploadResult, SyncResult } from "../api/types";
import { ErrorPanel } from "../components/ErrorPanel";
import { StatusChip } from "../components/StatusChip";
import { Empty, Loading } from "../components/States";
import { useMutation, useQuery } from "../hooks/useQuery";
import { formatDateTime, relativeTime } from "../lib/format";

type Tab = "connectors" | "imports";

function connectionPill(enabled: boolean, lastSyncStatus: string) {
  if (!enabled) return <span className="health-pill" style={{ color: "var(--text-dim)", borderColor: "var(--border-strong)" }}>Disconnected</span>;
  if (lastSyncStatus === "failed") return <span className="health-pill bad">Sync failed</span>;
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
    { key: "instance_url", label: "Instance URL", secret: false, placeholder: "https://yourco.my.salesforce.com" },
    { key: "client_id", label: "Client ID", secret: true },
    { key: "client_secret", label: "Client Secret", secret: true },
    { key: "refresh_token", label: "Refresh Token", secret: true },
  ],
  hubspot: [{ key: "access_token", label: "Access Token", secret: true }],
  mixpanel: [
    { key: "project_id", label: "Project ID", secret: false },
    { key: "service_account_secret", label: "Service Account Secret", secret: true },
  ],
  zendesk: [
    { key: "subdomain", label: "Subdomain", secret: false, placeholder: "yourco" },
    { key: "email", label: "Admin email", secret: false },
    { key: "api_token", label: "API Token", secret: true },
  ],
};

export function IntegrationsPage() {
  const [tab, setTab] = useState<Tab>("connectors");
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
    if (result) {
      setSyncResult({ name, result });
      refetch();
    }
  }

  const externalConfigured = data?.items.filter((i) => i.connectorId !== "csv") ?? [];
  const availableConnectors = data?.available.filter((c) => c.id !== "csv") ?? [];

  return (
    <div>
      <div className="page-header-row">
        <div>
          <h1 className="page-title">Integrations</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            Connect external systems to feed the signal pipeline, or import data manually.
          </p>
        </div>
        <div className="tabs" role="tablist" aria-label="Integration sources">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "connectors"}
            className={tab === "connectors" ? "active" : ""}
            onClick={() => setTab("connectors")}
          >
            Connectors
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "imports"}
            className={tab === "imports" ? "active" : ""}
            onClick={() => setTab("imports")}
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
        <div className="banner ok">
          <div>
            <strong>{syncResult.name}</strong> synced successfully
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
                          disabled={toggle.pending}
                          onClick={async () => {
                            const result = await toggle.run(i.id, !i.enabled);
                            if (result) refetch();
                          }}
                        >
                          {i.enabled ? "Disable" : "Enable"}
                        </button>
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
                          disabled={syncingId === i.id || !i.enabled}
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
                    <button type="button" className="btn sm primary" onClick={() => setConfigureConnector(c)}>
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
        <ImportsTab onUploaded={refetch} />
      )}

      {configureConnector && (
        <ConfigureConnectorModal
          connector={configureConnector}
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
  onClose,
  onCreated,
}: {
  connector: ConnectorInfo;
  onClose: () => void;
  onCreated: () => void;
}) {
  const fields = CONNECTOR_FIELDS[connector.id] ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [name, setName] = useState(connector.name);
  const create = useMutation(() => {
    const secrets: Record<string, string> = {};
    const settings: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.key] ?? "";
      if (f.secret) secrets[f.key] = v;
      else settings[f.key] = v;
    }
    return api.createIntegration({
      connectorId: connector.id,
      name,
      settings: { secrets, ...settings },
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
        <h3>Connect {connector.name}</h3>
        {create.error != null && <ErrorPanel error={create.error} />}
        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="cc-name">Integration name</label>
            <input id="cc-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required />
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
          <p className="disclaimer">Secrets are stored encrypted at rest and never logged. Read-only credentials are strongly recommended.</p>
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

function ImportsTab({ onUploaded }: { onUploaded: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [result, setResult] = useState<CsvUploadResult | null>(null);
  const upload = useMutation((content: string) => api.uploadCsv(content));

  async function onFileChange() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setResult(null);
    const content = await file.text();
    const res = await upload.run(content);
    if (res) {
      setResult(res);
      onUploaded();
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <div className="panel">
      <h2 className="section-label">CSV import</h2>
      <p className="muted" style={{ marginTop: 0, marginBottom: 14 }}>
        Upload account and signal data as a single CSV. The file is read in your browser and
        validated row-by-row on the server. No connector is created; this is a one-shot import
        for evaluation, testing, or bulk backfill.
      </p>
      <div className="field">
        <label htmlFor="csv-file">CSV file</label>
        <input
          id="csv-file"
          ref={fileRef}
          className="input"
          type="file"
          accept=".csv,text/csv"
          onChange={onFileChange}
          disabled={upload.pending}
        />
      </div>
      {upload.pending && <Loading label={`Uploading ${fileName ?? "file"}…`} />}
      {upload.error != null && <ErrorPanel error={upload.error} />}
      {result && (
        <div style={{ marginTop: 14 }}>
          <p style={{ margin: 0 }}>
            <strong>{result.rows}</strong> rows processed · <strong>{result.accounts}</strong> accounts · <strong>{result.signals}</strong> signals
          </p>
          {result.errors.length > 0 ? (
            <>
              <h3 className="subsection-label" style={{ marginTop: 12, color: "var(--risk-red)" }}>
                Row errors ({result.errors.length})
              </h3>
              <pre className="json">{result.errors.join("\n")}</pre>
            </>
          ) : (
            <p style={{ color: "var(--risk-green)", margin: "8px 0 0" }}>All rows imported without errors.</p>
          )}
        </div>
      )}
    </div>
  );
}
