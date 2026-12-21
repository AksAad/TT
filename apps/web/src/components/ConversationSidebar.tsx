/**
 * ConversationSidebar — Verakion's left-rail thread history.
 *
 * Lists the user's recent chat threads from GET /api/v1/verakion/threads,
 * lets them switch between them, start a new conversation, and archive old
 * ones. The sidebar lives next to the chat panel on desktop and collapses
 * into a slide-in drawer below 720px.
 *
 * Design choices:
 *   - The "+ New conversation" affordance is a primary button at the top so
 *     it's always reachable, regardless of how long the thread list grows.
 *   - Thread items render their title (truncated) on top, an optional
 *     one-line summary, and a relative timestamp. Selected state uses an
 *     accent left border + soft background; hover uses just the soft bg so
 *     hover is not confused with selection.
 *   - Archive is a small × that only appears on hover and asks for confirm.
 *
 * The sidebar does not own the current-thread state — VerakionPage does —
 * so it stays a pure controlled component.
 */
import { useEffect, useState } from "react";
import { verakionApi, type ChatThread } from "../api/verakion";
import { relativeTime } from "../lib/format";
import { Loading } from "./States";

export interface ConversationSidebarProps {
  /** Current selected thread id (null = unsaved/new). */
  currentThreadId: string | null;
  /** Called when the user picks a thread. */
  onSelectThread: (id: string) => void;
  /** Called when the user hits "New conversation". */
  onNewConversation: () => void;
  /**
   * Bumped whenever the chat panel finished a turn so the sidebar can
   * refetch and pick up newly-created threads / updated timestamps.
   */
  refreshKey?: number;
  /** Drawer-mode controls — used by the mobile presentation. */
  isMobile?: boolean;
  open?: boolean;
  onClose?: () => void;
  /**
   * Desktop collapse controls. When `collapsed` is true the sidebar paints a
   * thin icon-rail (+ new, show-history). `onToggleCollapsed` flips it.
   */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

/**
 * Convert an ISO timestamp into a compact "Yesterday" / "Mon" / "Jun 12"
 * label suitable for a sidebar list. Falls through to `relativeTime` for
 * very recent activity ("2h ago" etc.).
 */
function compactTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const now = new Date();
  const ms = now.getTime() - d.getTime();
  const minutes = ms / (1000 * 60);
  if (minutes < 60 * 24) return relativeTime(iso, now);
  // Same calendar day-of-year? Already handled above.
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);
  if (d >= startOfYesterday && d < startOfToday) return "Yesterday";
  // Otherwise "Mon Jun 12"-style short label.
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function PlusIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function ChevronIcon({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {direction === "left" ? (
        <polyline points="15 18 9 12 15 6" />
      ) : (
        <polyline points="9 18 15 12 9 6" />
      )}
    </svg>
  );
}

function HistoryIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 3v5h5" />
      <path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" />
      <path d="M12 7v5l4 2" />
    </svg>
  );
}

export function ConversationSidebar(props: ConversationSidebarProps) {
  const {
    currentThreadId,
    onSelectThread,
    onNewConversation,
    refreshKey = 0,
    isMobile,
    open,
    onClose,
    collapsed = false,
    onToggleCollapsed,
  } = props;
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<ChatThread[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);

  const load = async () => {
    try {
      setError(null);
      const r = await verakionApi.threads();
      // Keep only non-archived threads in the sidebar, sorted by updatedAt desc.
      const items = r.items
        .filter((t) => !t.archived)
        .slice()
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      setThreads(items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load conversations");
      setThreads([]);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const onArchive = async (id: string) => {
    if (!window.confirm("Archive this conversation? It will leave your recent conversations.")) {
      return;
    }
    setArchivingId(id);
    try {
      await verakionApi.archiveThread(id);
      // If we archived the active thread, drop selection back to "new".
      if (id === currentThreadId) onNewConversation();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Archive failed");
    } finally {
      setArchivingId(null);
    }
  };

  const filtered = threads?.filter(t =>
    [t.title, t.summary].join(" ").toLowerCase().includes(query.trim().toLowerCase())
  ) ?? [];

  const content = (
    <>
      <div className="conversation-sidebar-head">
        <button
          type="button"
          className="conversation-sidebar-new"
          onClick={() => {
            onNewConversation();
            if (isMobile && onClose) onClose();
          }}
        >
          <PlusIcon />
          <span>New conversation</span>
        </button>
        {!isMobile && onToggleCollapsed && (
          <button
            type="button"
            className="icon-btn conversation-sidebar-collapse"
            aria-label="Collapse conversation history (Ctrl+Shift+O)"
            title="Collapse history (Ctrl+Shift+O)"
            onClick={onToggleCollapsed}
          >
            <ChevronIcon direction="left" />
          </button>
        )}
        {isMobile && onClose && (
          <button
            type="button"
            className="icon-btn conversation-sidebar-close"
            aria-label="Close conversation drawer"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        )}
      </div>

      <input type="search" className="input history-search" aria-label="Search recent conversations"
        placeholder="Search conversations" value={query} onChange={e => setQuery(e.target.value)} />
      <div className="conversation-sidebar-section-label">Recent</div>
      {threads?.length && !filtered.length ? <p className="muted">No matching conversations.</p> : null}

      <nav className="conversation-sidebar-list" aria-label="Recent conversations">
        {threads === null && <Loading label="Loading conversations" />}
        {threads !== null && threads.length === 0 && (
          <div className="conversation-sidebar-empty">
            <p>No conversations yet.</p>
            <p className="faint">Start one with the button above.</p>
          </div>
        )}
        {threads !== null &&
          filtered.map((t) => {
            const selected = t.id === currentThreadId;
            return (
              <div
                key={t.id}
                className={`conversation-item${selected ? " is-selected" : ""}`}
                role="button"
                tabIndex={0}
                aria-current={selected ? "true" : undefined}
                onClick={() => {
                  onSelectThread(t.id);
                  if (isMobile && onClose) onClose();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectThread(t.id);
                  }
                }}
              >
                <div className="conversation-item-main">
                  <div className="conversation-item-title">{t.title || "Untitled conversation"}</div>
                  {t.summary && (
                    <div className="conversation-item-summary">{t.summary}</div>
                  )}
                  <div className="conversation-item-meta">{compactTime(t.updatedAt)}</div>
                </div>
                <button
                  type="button"
                  className="conversation-item-archive"
                  aria-label={`Archive conversation: ${t.title}`}
                  disabled={archivingId === t.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    void onArchive(t.id);
                  }}
                >
                  <CloseIcon />
                </button>
              </div>
            );
          })}
        {error && (
          <div className="conversation-sidebar-error" role="alert">
            {error}
          </div>
        )}
      </nav>
    </>
  );

  if (isMobile) {
    return (
      <>
        <div
          className={`conversation-drawer-scrim${open ? " is-open" : ""}`}
          onClick={onClose}
          aria-hidden="true"
        />
        <aside
          className={`conversation-sidebar conversation-sidebar-drawer${open ? " is-open" : ""}`}
          aria-label="Conversation history"
          aria-hidden={!open}
        >
          {content}
        </aside>
      </>
    );
  }

  // Desktop collapsed rail: a thin column with "+ new" and a "show history"
  // affordance. The width animation lives on the wrapping column in
  // VerakionPage; this just paints the rail contents.
  if (!isMobile && collapsed) {
    return (
      <aside
        className="conversation-sidebar conversation-sidebar-rail"
        aria-label="Conversation history (collapsed)"
      >
        <button
          type="button"
          className="icon-btn conversation-rail-btn"
          aria-label="New conversation"
          title="New conversation"
          onClick={onNewConversation}
        >
          <PlusIcon />
        </button>
        {onToggleCollapsed && (
          <button
            type="button"
            className="icon-btn conversation-rail-btn"
            aria-label="Show conversation history (Ctrl+Shift+O)"
            title="Show history (Ctrl+Shift+O)"
            onClick={onToggleCollapsed}
          >
            <HistoryIcon />
          </button>
        )}
      </aside>
    );
  }

  return (
    <aside className="conversation-sidebar material-float" aria-label="Conversation history">
      {content}
    </aside>
  );
}
