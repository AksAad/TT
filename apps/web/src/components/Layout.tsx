import { SelectionAssistant } from "./SelectionAssistant";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { usePreferences } from "../auth/PreferencesContext";
import { VerakisMark } from "./VerakisMark";

type IconKey = "chart" | "segments" | "list" | "agents" | "plug" | "scroll" | "gear" | "reports" | "spark";

interface NavItem {
  to: string;
  label: string;
  short: string;
  icon: IconKey;
  end?: boolean;
}

// Inbox intentionally removed — its workflow lives inside Verakion.
const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Verakion", short: "VK", icon: "spark", end: true },
  { to: "/dashboard", label: "Dashboard", short: "DB", icon: "chart" },
  { to: "/accounts", label: "Accounts", short: "AC", icon: "list" },
  { to: "/segments", label: "Segments", short: "SG", icon: "segments" },
  { to: "/agents", label: "Agents", short: "AG", icon: "agents" },
  { to: "/reports", label: "Reports", short: "RP", icon: "reports" },
  { to: "/integrations", label: "Integrations", short: "IN", icon: "plug" },
  { to: "/audit", label: "Audit", short: "AU", icon: "scroll" },
  { to: "/settings", label: "Settings", short: "ST", icon: "gear" },
];

function NavIcon({ name }: { name: IconKey }) {
  const common = { width: 17, height: 17, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, "aria-hidden": true, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (name) {
    case "segments":
      return <svg {...common}><circle cx="9" cy="12" r="7" /><circle cx="15" cy="12" r="7" /></svg>;
    case "chart":
      return (<svg {...common}><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>);
    case "list":
      return (<svg {...common}><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></svg>);
    case "reports":
      return (<svg {...common}><path d="M4 4h12l4 4v12H4z" /><path d="M16 4v4h4" /><path d="M8 12h8M8 16h6" /></svg>);
    case "agents":
      return (<svg {...common}><rect x="4" y="7" width="16" height="12" rx="2" /><path d="M9 7V4M15 7V4M9 13h.01M15 13h.01" /></svg>);
    case "plug":
      return (<svg {...common}><path d="M9 7V3M15 7V3M6 11h12v2a6 6 0 0 1-12 0z" /><path d="M12 19v3" /></svg>);
    case "scroll":
      return (<svg {...common}><path d="M6 4h11a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6" /><path d="M9 9h7M9 13h7M9 17h4" /></svg>);
    case "gear":
      return (<svg {...common}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>);
    case "spark":
      return (<svg {...common}><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z" /></svg>);
  }
}

function useClock(): string {
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { sidebarCollapsed, setSidebarCollapsed } = usePreferences();
  const clock = useClock();
  const { pathname } = useLocation();


  // Ctrl/Cmd+\ toggles the sidebar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "\\") {
        e.preventDefault();
        setSidebarCollapsed(!sidebarCollapsed);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarCollapsed, setSidebarCollapsed]);

  return (
    <div className={`app-shell${pathname === "/dashboard" ? "" : " neutral"}${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
      <aside className="sidebar material-nav">
        <div className="brand">
          {!sidebarCollapsed && <VerakisMark />}
          {!sidebarCollapsed && <span>Verakis</span>}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar (Ctrl+\\)" : "Collapse sidebar (Ctrl+\\)"}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <line x1="9" y1="4" x2="9" y2="20" />
            </svg>
          </button>
        </div>
        <nav className="nav" aria-label="Primary">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              aria-label={item.label}
              title={item.label}
            >
              <span className="nav-icon" aria-hidden="true"><NavIcon name={item.icon} /></span>
              <span className="nav-label">{item.label}</span>
              <span className="nav-short" aria-hidden="true">{item.short}</span>
            </NavLink>
          ))}
        </nav>

      </aside>
      <header className="topbar">
        <div className="topbar-left">

          <span className="topbar-brand">Customer Success</span>
        </div>
        <div className="topbar-right">
          <span className="topbar-clock num" aria-label="Local time">{clock}</span>

          <span className="topbar-user">{user?.name ?? user?.email ?? ""}</span>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              logout();
              navigate("/login");
            }}
          >
            Log out
          </button>
        </div>
      </header>
      <main key={pathname} className="main" id="workspace">
        <Outlet />
      </main>
      <SelectionAssistant key={'selection'+pathname} />
    </div>
  );
}
