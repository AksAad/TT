import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { request } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ErrorPanel } from "../components/ErrorPanel";
import { VerakisMark } from "../components/VerakisMark";
import { useQuery } from "../hooks/useQuery";
import "./setup.css";
import { WorkspaceOptions } from "../components/DesktopManagement";

declare global {
  interface Window { readonly verakisSetupToken?: string }
}

export function DesktopSetup({token, children}:{token:string; children:JSX.Element}) {
  const check = useQuery(() => request<{required:boolean}>("/desktop/setup", { method:"POST",auth:false,body:{token} }), [token]);
  const { login } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [created, setCreated] = useState(false);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const read = (name:string) => String(form.get(name) ?? "");
    const email = read("email").trim().toLowerCase();
    const password = read("password");
    if (password !== read("confirm")) return setError("Passwords must match.");
    if (password.trim().length < 14 || new TextEncoder().encode(password).length > 72) {
      return setError("Use 14 or more characters, up to 72 UTF-8 bytes.");
    }
    setBusy(true);
    setError(null);
    try {
      await request("/desktop/setup", {method:"POST",auth:false,body:{token,
        create:{organization:read("organization"),name:read("name"),email,password}}});
      setCreated(true);
      await login(email,password);
      navigate("/setup",{replace:true});
    } catch (e) {
      setError(e);
    } finally {setBusy(false);}
  }
  if (check.data && !check.data.required) return children;
  return <div className="login-wrap setup-wrap">
    <main className="login-card material-dialog setup-card">
      <div className="brand"><VerakisMark/> Verakis</div>
      {check.loading ? <p role="status">Checking workspace…</p> :
        check.error ? <ErrorPanel error={check.error} onRetry={check.refetch}/> : <>
          <h1 className="page-title">Create your workspace</h1>
          <p className="muted">Set up one organization on this computer. You’ll be its first administrator.</p>
          {typeof error === "string" ? <p role="alert">{error}</p> : error != null && <ErrorPanel error={error}/>}
          {created ? <p role="status">Workspace created. {error != null ? <button className="btn" onClick={check.refetch}>Sign in</button> : "Signing in…"}</p>
            : <form onSubmit={create}>
              <label className="setup-wide">Organization name
                <input id="setup-organization" name="organization" autoComplete="organization" className="input" required maxLength={90}/>
              </label>
              <label>Administrator name
                <input id="setup-name" name="name" autoComplete="name" className="input" required maxLength={90}/>
              </label>
              <label>Work email
                <input id="setup-email" name="email" type="email" autoComplete="username" className="input" required maxLength={254}/>
              </label>
              {["password","confirm"].map(field => <label key={field}>{field === "confirm" ? "Confirm password" : "Password"}
                <input id={"setup-"+field} name={field} type="password" required autoComplete="new-password" className="input"
                  aria-describedby="password-hint" minLength={14} maxLength={72}/>
              </label>)}
              <small className="setup-wide muted" id="password-hint">Use 14 or more characters, up to 72 UTF-8 bytes. Save the password in your password manager.</small>
              <div className="setup-wide setup-footer">
                {error != null && <button type="button" className="btn" onClick={check.refetch}>Check workspace</button>}
                <button className="btn primary" type="submit" disabled={busy}>{busy ? "Creating…" : "Create workspace"}</button>
              </div>
            </form>}
          {!created && <WorkspaceOptions fresh/>}
        </>}
    </main>
  </div>;
}

type State = {name:string;members:number;accounts:number;synced:number;model:number;google:boolean};
export function WorkspaceSetup() {
  return useAuth().user?.role === "admin" ? <Checklist/> : <Navigate replace to="/"/>;
}

function Checklist() {
  const {data,error,refetch}=useQuery(()=>request<State>("/api/v1/workspace/setup"));
  if (error) return <ErrorPanel error={error} onRetry={refetch}/>;
  if (!data) return <p role="status">Loading workspace…</p>;
  const steps = [
    ["Organization and access", "/settings?section=organization","Add people and assign roles with the access they need.",data.members+" active "+(data.members===1?"member":"members")],
    ["Customer data", "/integrations?section=imports","Map your fields, validate a sample and import accounts.",data.accounts+" accounts"],
    ["Data sources", "/integrations","Connect a source and check synchronization results.",data.synced+" synced"],
    ["Google Workspace", "/settings?section=connections","Set up the OAuth client. Each user connects their own mailbox and calendar.",data.google ? "Client configured" : "Optional"],
    ["Account health", "/settings?section=health","Review signal weights and coverage for your customer base.",data.model ? "Model "+data.model : "Default model"],
    ["Risk and churn", "/settings?section=risk","Define churn and set outreach and critical risk thresholds.","Review"],
    ["Agent permissions", "/agents?section=permissions","Review permitted actions before enabling automation.","Review"]
  ];
  return <section className="setup-guide">
    <h1 className="page-title">Workspace setup</h1>
    <p className="page-sub">{data.name} · Return here from Settings whenever you need to continue.</p>
    <ol className="panel">{steps.map(([title, url, description, status]) =>
      <li key={title}><Link to={url}><span><strong>{title}</strong><span className="muted">{description}</span></span><span>{status}</span></Link></li>
    )}</ol>
    <div className="setup-footer"><Link to="/dashboard" className="btn primary">Open dashboard</Link></div>
  </section>;
}
