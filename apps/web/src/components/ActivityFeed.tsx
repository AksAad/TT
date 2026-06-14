/**
 * ActivityFeed — reverse-chronological feed of recent autonomous + assisted
 * actions across every account (GET /api/v1/verakion/activity).
 *
 * Each entry: a kind glyph, a title, the account it touched, a relative
 * timestamp, an optional "Autonomous" badge (when the action ran without a
 * human in the loop), and a direct link button to the underlying artefact.
 *
 * The backend adds this endpoint this cycle. If it 404s or errors we render a
 * calm empty/diagnostic state rather than crashing the tab.
 */
import { useNavigate } from "react-router-dom";
import { verakionApi, type ActivityEntry } from "../api/verakion";
import { relativeTime } from "../lib/format";
import { Empty, Loading } from "./States";
import { useEffect, useState } from "react";

function KindGlyph({ kind }: { kind: string }) {
  const k = kind.toLowerCase();
  const common = {
    width: 15,
    height: 15,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (/outreach|email|mail|draft/.test(k)) {
    return (
      <svg {...common}>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 7l9 6 9-6" />
      </svg>
    );
  }
  if (/call|meet|schedul|calendar/.test(k)) {
    return (
      <svg {...common}>
        <rect x="3" y="4" width="18" height="17" rx="2" />
        <path d="M3 9h18M8 2v4M16 2v4" />
      </svg>
    );
  }
  if (/task|todo|follow/.test(k)) {
    return (
      <svg {...common}>
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    );
  }
  if (/risk|score|escalat|anomaly|alert/.test(k)) {
    return (
      <svg {...common}>
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
    );
  }
  if (/approv|review|decision/.test(k)) {
    return (
      <svg {...common}>
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
        <polyline points="22 4 12 14.01 9 11.01" />
      </svg>
    );
  }
  if (/agent|run|orchestrat/.test(k)) {
    return (
      <svg {...common}>
        <path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z" />
      </svg>
    );
  }
  // Generic dot.
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8" />
    </svg>
  );
}

function prettyKind(kind: string): string {
  return kind
    .replace(/[._]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function ActivityFeed() {
  const navigate = useNavigate();
  const [items, setItems] = useState<ActivityEntry[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await verakionApi.activity();
        if (cancelled) return;
        setItems(r.items ?? []);
      } catch {
        if (cancelled) return;
        // Endpoint absent / 404 / error — degrade gracefully.
        setUnavailable(true);
        setItems([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (items === null) return <Loading label="Loading activity" />;
  if (unavailable) {
    return (
      <Empty
        label="Activity feed unavailable"
        hint="The activity stream could not be loaded right now. It will appear here once actions are recorded."
      />
    );
  }
  if (items.length === 0) {
    return (
      <Empty
        label="No activity yet"
        hint="Outreach drafts, scheduled calls, tasks and agent runs will appear here as they happen."
      />
    );
  }

  return (
    <div className="activity-feed">
      {items.map((a) => {
        const link = a.link ?? a.href ?? null;
        const isInternal = link != null && link.startsWith("/");
        return (
          <div key={a.id} className="activity-feed-item">
            <span className="activity-feed-icon" aria-hidden="true">
              <KindGlyph kind={a.kind} />
            </span>
            <div className="activity-feed-main">
              <div className="activity-feed-title-row">
                <span className="activity-feed-title">{a.title || prettyKind(a.kind)}</span>
                {a.autonomous && (
                  <span className="activity-feed-badge" title="Ran autonomously under an approved policy">
                    Autonomous
                  </span>
                )}
              </div>
              {a.description && <div className="activity-feed-desc">{a.description}</div>}
              <div className="activity-feed-meta">
                {a.accountName && (
                  <span className="activity-feed-account">{a.accountName}</span>
                )}
                {a.accountName && <span className="activity-feed-sep">·</span>}
                <span className="activity-feed-time">{relativeTime(a.createdAt)}</span>
              </div>
            </div>
            {link && (
              <div className="activity-feed-action">
                {isInternal ? (
                  <button
                    type="button"
                    className="btn sm ghost"
                    onClick={() => navigate(link)}
                  >
                    Open
                  </button>
                ) : (
                  <a className="btn sm ghost" href={link} target="_blank" rel="noopener noreferrer">
                    Open
                  </a>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
