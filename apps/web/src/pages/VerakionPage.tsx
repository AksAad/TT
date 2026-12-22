import { Goals } from "../components/Goals";
import { request } from "../api/client";
import { formatDuration } from "../lib/format";
import { useQuery } from "../hooks/useQuery";
import { ErrorPanel } from "../components/ErrorPanel";
import { useVoice } from "../lib/voice";
import { Operations } from "../components/Operations";
/**
 * Verakion — chat-first Customer Success orchestrator.
 *
 * Layout choices:
 *  - Two-column on desktop: collapsible conversation history sidebar | chat.
 *  - On mobile (<= 720px), the sidebar collapses to a slide-in drawer toggled
 *    by a hamburger button in the Verakion header.
 *  - Chat: readable column (~720px) centred, side gutters generous.
 *  - Assistant turns lead with a prominent live ExecutionPipeline (stepper)
 *    plus an expandable ExecutionLog (detailed tool/agent trace). Past messages
 *    expose their recorded trace via the same ExecutionLog (lazy fetch).
 *  - Execution result cards render inline whenever the backend emits an
 *    `execution_result` SSE event; outreach drafts get an inline preview.
 *  - After each completed turn, contextual SuggestedActions chips appear.
 *  - Tabs: Chat (default) / Activity / Approvals / Tools.
 *  - Auto-scroll respects user intent: only sticks to bottom if already there.
 *  - Keyboard: Enter to send, Shift+Enter for newline, Cmd/Ctrl+K to focus,
 *    Esc to abort, Cmd/Ctrl+Shift+O to toggle the conversation sidebar.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import {
  verakionApi,
  openVerakionStream,
  type AgentPlan,
  type ChatMessage,
  type LandingSnapshot,
  type StreamEvent,
} from "../api/verakion";
import { VerakisMark } from "../components/VerakisMark";
import { formatCurrency } from "../lib/format";
import { Empty, Loading } from "../components/States";
import { Markdown } from "../components/Markdown";
import { RejectDialog } from "../components/RejectDialog";
import { ConversationSidebar } from "../components/ConversationSidebar";
import { ExecutionResultCard } from "../components/ExecutionResultCard";
import { ExecutionPipeline } from "../components/ExecutionPipeline";
import { ExecutionLog } from "../components/ExecutionLog";
import { ActivityFeed } from "../components/ActivityFeed";
import { SuggestedActions, type TurnContext } from "../components/SuggestedActions";
import {
  buildSteps,
  entryFromStreamEvent,
  prettyAgent,
  type PipelineEntry,
} from "../lib/verakionPipeline";

type Tab = "goals" | "tasks" | "workflows" | "memory" | "chat" | "activity" | "approvals" | "tools";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "chat", label: "Chat" },
  { id: "tasks", label: "Tasks" },
  { id: "goals", label: "Goals" },
  { id: "workflows", label: "Workflows" },
  { id: "memory", label: "Memory" },
  { id: "activity", label: "Activity" },
  { id: "approvals", label: "Approvals" },
  { id: "tools", label: "Tools" },
];

/** localStorage key for the persisted collapsed state of the conversation sidebar. */
const CONV_SIDEBAR_KEY = "verakis.verakion.convSidebarCollapsed";

function readConvSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(CONV_SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
}

interface InlineExecution {
  id: string;
  toolName: string;
  result: Record<string, unknown>;
  links: Record<string, string>;
}

/**
 * Token-level content streamed by a subagent, keyed by subagent name. We keep
 * this separate from the orchestrator's `streamingText` so subagent partials
 * don't get mixed into the final synthesis bubble.
 */
type SubagentContentMap = Record<string, string>;

/** Strip any `token=` value from an error string. Prevents accidental JWT leakage. */
function scrubToken(message: string): string {
  return message.replace(/([?&])token=[^&\s"']+/gi, "$1token=[redacted]");
}

function PlanCard({
  plan,
  onApprove,
  onReject,
  busy,
}: {
  plan: AgentPlan;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  busy?: boolean;
}) {
  return (
    <div className="plan-card">
      <div className="plan-card-head">
        <div className="plan-card-title">{plan.toolName.replace(/_/g, " ")}</div>
        <div className="plan-card-meta">
          <span className={`plan-status plan-status-${plan.status}`}>{plan.status.replace(/_/g, " ")}</span>
        </div>
      </div>
      <div className="plan-preview"><Markdown text={plan.preview} /></div>
      {plan.rationale && (
        <p className="muted" style={{ margin: "0 0 8px", fontSize: 12 }}>{plan.rationale}</p>
      )}
      {plan.supporting.length > 0 && (
        <p className="faint" style={{ margin: 0, fontSize: 11 }}>
          Supporting: {plan.supporting.join(" · ")}
        </p>
      )}
      {plan.status === "proposed" && (
        <div className="plan-actions">
          <button className="btn approve sm" disabled={busy} onClick={() => onApprove(plan.id)}>
            {busy ? "Approving…" : "Approve"}
          </button>
          <button className="btn ghost sm" disabled={busy} onClick={() => onReject(plan.id)}>
            Reject
          </button>
        </div>
      )}
      {plan.status !== "proposed" && plan.decisionReason && (
        <p className="muted" style={{ margin: "8px 0 0", fontSize: 12 }}>
          {plan.status === "rejected" ? "Rejected" : "Resolved"} — {plan.decisionReason}
        </p>
      )}
      {plan.status === "executed" && !plan.decisionReason && (
        <p className="muted" style={{ margin: "8px 0 0", fontSize: 12 }}>
          Approved and executed.
        </p>
      )}
    </div>
  );
}

interface ChatPanelProps {
  active:boolean;
  landing: LandingSnapshot | null;
  firstName?: string;
  onPlanChange: () => void;
  prefilledInput?: string;
  currentThreadId: string | null;
  /** Bumped by the parent when the user clicks "New conversation". */
  newConversationKey: number;
  /** Notifies parent when a fresh thread id arrives from the SSE stream. */
  onThreadCreated: (id: string) => void;
}

function ChatPanel({
  active,
  landing,
  firstName,
  onPlanChange,
  prefilledInput,
  currentThreadId,
  newConversationKey,
  onThreadCreated,
}: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState(prefilledInput ?? "");
  const voice = useVoice(input,setInput,active,currentThreadId,newConversationKey);
  const [busy, setBusy] = useState(false);
  const [planBusy, setPlanBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Live, normalised pipeline entries for the in-flight turn. */
  const [pipelineEntries, setPipelineEntries] = useState<PipelineEntry[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [subagentContent, setSubagentContent] = useState<SubagentContentMap>({});
  const [hasPlanInFlight, setHasPlanInFlight] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<{ planId: string; label?: string } | null>(null);
  /** Inline execution_result cards keyed off of which message they belong to. */
  const [inlineExecutions, setInlineExecutions] = useState<InlineExecution[]>([]);
  /** Run duration (ms) from the `done` event, for the pipeline chip. */
  const [runDurationMs, setRunDurationMs] = useState<number | null>(null);
  /**
   * Context for the SuggestedActions chips after the last completed turn.
   * Cleared when a new turn starts or the thread changes.
   */
  const [lastTurn, setLastTurn] = useState<TurnContext | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const streamRef = useRef<{ close: () => void } | null>(null);
  const stickToBottomRef = useRef(true);
  const activeStreamThread = useRef<string | null>(null);
  const eventSeqRef = useRef(0);

  // Pre-fill input from "Run Verakion on this account" links etc.
  useEffect(() => {
    if (prefilledInput) {
      setInput(prefilledInput);
      textareaRef.current?.focus();
    }
  }, [prefilledInput]);

  // Auto-grow textarea up to 5 lines.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = 22 * 5; // ~ 5 lines at 22px line height
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
  }, [input]);

  // Auto-scroll: only if the user is already pinned to the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, pipelineEntries, streamingText, subagentContent, inlineExecutions, lastTurn]);

  // Track whether the user is at the bottom (with a small fudge factor).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      stickToBottomRef.current = dist < 60;
    };
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  /**
   * Cancel any in-flight stream and clear all transient state. Called when
   * the user switches threads or starts a new conversation — we never want
   * a previous thread's tokens to bleed into another thread's UI.
   */
  const resetTransientState = useCallback(() => {
    activeStreamThread.current = null;
    streamRef.current?.close();
    streamRef.current = null;
    setBusy(false);
    setPipelineEntries([]);
    setStreamingText("");
    setSubagentContent({});
    setHasPlanInFlight(false);
    setInlineExecutions([]);
    setRunDurationMs(null);
    setLastTurn(null);
    setError(null);
  }, []);

  // Load messages for the currently selected thread (or clear for a new one).
  useEffect(() => {
    // Adopting the id of a newly opened stream must not cancel that stream.
    if (currentThreadId && currentThreadId === activeStreamThread.current) return;
    let cancelled = false;
    resetTransientState();
    if (!currentThreadId) {
      setMessages([]);
      return () => {
        cancelled = true;
      };
    }
    (async () => {
      try {
        const r = await verakionApi.threadMessages(currentThreadId);
        if (cancelled) return;
        setMessages(r.items);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Failed to load conversation");
      }
    })();
    return () => {
      cancelled = true;
    };
    // resetTransientState is stable via useCallback above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentThreadId]);

  // Parent asked for a brand-new conversation.
  useEffect(() => {
    if (newConversationKey === 0) return;
    resetTransientState();
    setMessages([]);
    setInput("");
    textareaRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newConversationKey]);

  // Keyboard shortcuts: Cmd/Ctrl+K focus, Esc abort.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        textareaRef.current?.focus();
      } else if (e.key === "Escape" && voice.playing) {
        voice.stop();
      } else if (e.key === "Escape" && busy && streamRef.current) {
        streamRef.current.close();
        streamRef.current = null;
        setBusy(false);
        setPipelineEntries([]);
        setStreamingText("");
        setSubagentContent({});
        setHasPlanInFlight(false);
        setError("Stream cancelled.");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy,voice.playing,voice.stop]);

  useEffect(() => () => streamRef.current?.close(), []);

  const send = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? input).trim();
      if (!text || busy || voice.playing==='mic') return;
      voice.stop();
      stickToBottomRef.current = true;
      setBusy(true);
      setError(null);
      setPipelineEntries([]);
      setStreamingText("");
      setSubagentContent({});
      setHasPlanInFlight(false);
      setInlineExecutions([]);
      setRunDurationMs(null);
      setLastTurn(null);
      setInput("");
      eventSeqRef.current = 0;

      // Optimistic user message.
      const optimistic: ChatMessage = {
        id: `tmp-${Date.now()}`,
        threadId: currentThreadId ?? "tmp",
        role: "user",
        content: text,
        toolCalls: [],
        planId: null,
        createdAt: new Date().toISOString(),
      };
      setMessages((m) => [...m, optimistic]);

      let liveThreadId = currentThreadId;
      let accText = "";
      const executedTools: string[] = [];

      const pushEntry = (e: StreamEvent) => {
        const entry = entryFromStreamEvent(e, eventSeqRef.current++);
        if (entry) setPipelineEntries((prev) => [...prev, entry]);
      };

      const onEvent = async (e: StreamEvent) => {
        switch (e.type) {
          case "thread":
            activeStreamThread.current = e.id;
            liveThreadId = e.id;
            if (!currentThreadId) {
              onThreadCreated(e.id);
            }
            break;
          case "thinking":
          case "delegating":
          case "subagent_start":
          case "subagent_thinking":
          case "subagent_done":
          case "tool_invoke":
            pushEntry(e);
            break;
          case "subagent_content":
            // Append to the subagent's running buffer. We deliberately do NOT
            // touch `streamingText` — that bubble is reserved for the
            // orchestrator's final synthesis, not subagent intermediate output.
            setSubagentContent((prev) => ({
              ...prev,
              [e.subagent]: (prev[e.subagent] ?? "") + e.text,
            }));
            break;
          case "tool_result":
            if (e.planId) setHasPlanInFlight(true);
            pushEntry(e);
            break;
          case "execution_result":
            executedTools.push(e.toolName);
            setInlineExecutions((prev) => [
              ...prev,
              {
                id: `${Date.now()}-${prev.length}`,
                toolName: e.toolName,
                result: e.result,
                links: e.links,
              },
            ]);
            pushEntry(e);
            break;
          case "content":
            accText += e.text;
            setStreamingText(accText);
            break;
          case "done": {
            const duration = typeof e.durationMs === "number" ? e.durationMs : null;
            if (liveThreadId) {
              const fresh = await verakionApi.threadMessages(liveThreadId);
              if (streamRef.current !== stream) return;
              setMessages(fresh.items);
            }
            setStreamingText("");
            setPipelineEntries([]);
            setSubagentContent({});
            setHasPlanInFlight(false);
            setRunDurationMs(duration);
            setBusy(false);
            // Surface contextual follow-up chips for the completed turn.
            setLastTurn({
              assistantText: accText,
              executedTools: [...executedTools],
              hadPlan: hasPlanInFlight,
            });
            onPlanChange();
            textareaRef.current?.focus();
            break;
          }
          case "error":
            setError(scrubToken(e.message));
            setInput(text);
            setMessages(items => items.filter(m => m.id !== optimistic.id));
            setBusy(false);
            break;
        }
      };

      streamRef.current?.close();
      const stream = openVerakionStream(currentThreadId, text, (ev) => {
        if (streamRef.current !== stream) return;
        void onEvent(ev).catch(() => {
          if (streamRef.current !== stream) return;
          setBusy(false);
          setError("Could not refresh this thread. Reopen it to check the saved result.");
        });
      });
      streamRef.current = stream;
    },
    [voice.playing, voice.stop, busy, currentThreadId, hasPlanInFlight, input, onPlanChange, onThreadCreated],
  );

  const onApprove = async (id: string) => {
    setPlanBusy(id);
    try {
      await verakionApi.approvePlan(id);
      if (currentThreadId) {
        const fresh = await verakionApi.threadMessages(currentThreadId);
        setMessages(fresh.items);
      }
      onPlanChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPlanBusy(null);
    }
  };

  const onReject = (id: string) => {
    // Look up a human-readable label from the messages list (the plan card on
    // the assistant message carries the toolName).
    const target = messages.find((m) => m.plan?.id === id);
    setRejectTarget({ planId: id, label: target?.plan?.toolName });
  };

  const submitReject = async (reason: string) => {
    if (!rejectTarget) return;
    const { planId } = rejectTarget;
    setPlanBusy(planId);
    try {
      await verakionApi.rejectPlan(planId, reason);
      if (currentThreadId) {
        const fresh = await verakionApi.threadMessages(currentThreadId);
        setMessages(fresh.items);
      }
      onPlanChange();
      setRejectTarget(null);
    } catch (e) {
      setError(scrubToken((e as Error).message));
    } finally {
      setPlanBusy(null);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  /** Send a suggested-action chip (or empty-state suggestion) as the next message. */
  const sendSuggestion = (text: string) => {
    setLastTurn(null);
    void send(text);
  };

  const brief = landing?.suggestions.find(s => s.label.startsWith("Brief me on "));
  const suggestions = [
    "Which accounts are at risk?",
    ...(brief ? [brief.label] : []),
    "How much revenue is exposed?",
  ];

  // Derive the live pipeline steps from the running buffer.
  const liveSteps = useMemo(
    () => buildSteps(pipelineEntries, false),
    [pipelineEntries],
  );

  // Subagents that streamed content — surfaced as collapsed disclosures.
  const subagentsWithContent = Object.entries(subagentContent).filter(
    ([, text]) => text.trim().length > 0,
  );

  const showLiveBlock =
    busy || pipelineEntries.length > 0 || streamingText.length > 0 || inlineExecutions.length > 0;

  return (
    <div className="verakion-chat">
      <div className="verakion-chat-history" aria-live="polite" ref={scrollRef}>
        <div className="verakion-chat-inner">
          {messages.length === 0 && !busy && (
            <div className="verakion-empty">
              <VerakisMark />
              <h2>Good {landing?.timeOfDay ?? "day"}{firstName ? `, ${firstName}` : ""}.</h2>
              {landing && (
                <p className="portfolio-line">
                  <strong>{formatCurrency(landing.counts.mrrAtRisk)}</strong> in monthly revenue at risk across{" "}
                  <strong>{landing.counts.atRiskAccounts} {landing.counts.atRiskAccounts === 1 ? "account" : "accounts"}</strong>
                </p>
              )}
              <div className="verakion-suggestions">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    className="suggestion material-card"
                    type="button"
                    onClick={() => {
                      setInput(s);
                      textareaRef.current?.focus();
                    }}
                  >
                    {s}
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                      <path d="M6 18 18 6M6 6h12v12" />
                    </svg>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, idx) => {
            const isLastAssistant =
              m.role === "assistant" && idx === messages.length - 1;
            const isPersisted = !m.id.startsWith("tmp-");
            return (
              <div key={m.id} className={`chat-msg chat-msg-${m.role}`}>
                <span
                  className={`chat-msg-avatar${m.role === "user" ? " user" : ""}`}
                  aria-hidden="true"
                >
                  {m.role === "user" ? "U" : "V"}
                </span>
                <div className="chat-msg-content">
                  {m.role === "assistant" ? (
                    <Markdown text={m.content} />
                  ) : (
                    m.content.split("\n").map((line, i) => (
                      <div key={i}>{line || " "}</div>
                    ))
                  )}
                  {m.plan && (
                    <PlanCard
                      plan={m.plan}
                      onApprove={onApprove}
                      onReject={onReject}
                      busy={planBusy === m.plan.id}
                    />
                  )}
                  {m.role === "assistant" && m.content && <button type="button" className="btn ghost sm" aria-pressed={voice.playing===m.id} onClick={()=>voice.toggle(m.id,m.content)}>
                    {voice.playing===m.id ? "Stop playback" : "Listen"}
                  </button>}
                  {/* Re-openable execution trace for past assistant messages. */}
                  {m.role === "assistant" && isPersisted && <ExecutionLog messageId={m.id} />}
                  {isLastAssistant && !busy && runDurationMs !== null && (
                    <span className="turn-duration">Completed in {formatDuration(runDurationMs)}</span>
                  )}
                  {/* Contextual follow-up chips below the latest assistant turn. */}
                  {isLastAssistant && landing && !landing.localMode && !busy && lastTurn && (
                    <SuggestedActions ctx={lastTurn} onPick={sendSuggestion} />
                  )}
                </div>
              </div>
            );
          })}

          {showLiveBlock && (
            <div className="chat-msg chat-msg-assistant">
              <span className="chat-msg-avatar" aria-hidden="true">V</span>
              <div className="chat-msg-content">
                {/* Prominent live stepper. */}
                {liveSteps.length > 0 && (
                  <ExecutionPipeline steps={liveSteps} finished={false} />
                )}
                {/* Detailed live log under the stepper. */}
                {pipelineEntries.length > 0 && <ExecutionLog entries={pipelineEntries} />}

                {subagentsWithContent.length > 0 && (
                  <div className="subagent-content-stack">
                    {subagentsWithContent.map(([subagent, text]) => (
                      <details key={subagent} className="subagent-content">
                        <summary>
                          {prettyAgent(subagent)} output ({text.length} chars)
                        </summary>
                        <div className="subagent-content-body">
                          <Markdown text={text} />
                        </div>
                      </details>
                    ))}
                  </div>
                )}

                {streamingText && (
                  <>
                    <Markdown text={streamingText} />
                    <span className="cursor" />
                  </>
                )}
                {busy && !streamingText && liveSteps.length === 0 && (
                  <div className="muted">
                    <span className="activity-dot" /> Connecting…
                  </div>
                )}
                {busy && streamingText && !hasPlanInFlight && (
                  <div className="writing-hint muted">Verakion is writing…</div>
                )}

                {inlineExecutions.length > 0 && (
                  <div className="execution-card-stack">
                    {inlineExecutions.map((ex) => (
                      <ExecutionResultCard
                        key={ex.id}
                        toolName={ex.toolName}
                        result={ex.result}
                        links={ex.links}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="chat-msg chat-msg-assistant">
              <span className="chat-msg-avatar" aria-hidden="true">V</span>
              <div className="chat-msg-content" style={{ color: "var(--risk-red)" }}>
                {error}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="verakion-input-wrap">
        <div className="verakion-input-inner">
          <form
            className="verakion-input material-input"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={textareaRef}
              placeholder="Ask Verakion about your accounts…"
              maxLength={8000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={busy}
              readOnly={voice.playing==="mic"}
              rows={1}
              autoFocus
              aria-label="Message Verakion"
            />
            <button type="button" className="icon-btn mic" disabled={busy} aria-pressed={voice.playing==="mic"}
              aria-label={voice.playing==="mic" ? "Stop dictation" : "Start dictation"}
              title={voice.playing==="mic" ? "Stop dictation" : window.desktopVoice ? "Dictate locally" : "Dictate using browser speech services"}
              onClick={()=>{voice.toggle("mic");textareaRef.current?.focus();}}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                {voice.playing==="mic" ? <rect x="5" y="5" width="14" height="14" fill="currentColor" rx="2"/> :
                  <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></>}
              </svg>
            </button>
            <button
              className="verakion-input-send"
              type="submit"
              disabled={busy || voice.playing==="mic" || !input.trim()}
              aria-label="Send"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" />
              </svg>
            </button>
          </form>
          {voice.status && <div className="op-row" role="status"><small>{voice.status}</small>
            <button type="button" className="btn ghost sm" onClick={voice.stop}>{voice.playing ? "Stop" : "Dismiss"}</button></div>}
          <div className="verakion-input-hint">
            <span>
              <kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> for new line
            </span>
            <span>{busy ? <span><kbd>Esc</kbd> to stop</span> : <span><kbd>Ctrl</kbd>+<kbd>K</kbd> to focus</span>}</span>
          </div>
        </div>
      </div>

      <RejectDialog
        open={rejectTarget !== null}
        planLabel={rejectTarget?.label}
        busy={planBusy === rejectTarget?.planId}
        onCancel={() => setRejectTarget(null)}
        onSubmit={(reason) => void submitReject(reason)}
      />
    </div>
  );
}

function ApprovalsPanel({ refreshKey }: { refreshKey: number }) {
  const [items, setItems] = useState<AgentPlan[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<{ planId: string; label?: string } | null>(null);
  const refresh = async () => setItems((await verakionApi.plans("proposed")).items);
  useEffect(() => {
    setItems(null);
    void refresh();
  }, [refreshKey]);
  const onApprove = async (id: string) => {
    setBusy(id);
    try {
      await verakionApi.approvePlan(id);
      await refresh();
    } finally {
      setBusy(null);
    }
  };
  const onReject = (id: string) => {
    const target = items?.find((p) => p.id === id);
    setRejectTarget({ planId: id, label: target?.toolName });
  };
  const submitReject = async (reason: string) => {
    if (!rejectTarget) return;
    const { planId } = rejectTarget;
    setBusy(planId);
    try {
      await verakionApi.rejectPlan(planId, reason);
      await refresh();
      setRejectTarget(null);
    } finally {
      setBusy(null);
    }
  };
  if (items === null) return <Loading label="Loading approvals" />;
  if (items.length === 0) return <Empty label="No pending approvals" hint="When Verakion proposes an action you can approve, it lands here." />;
  return (
    <div className="stack">
      {items.map((p) => (
        <PlanCard key={p.id} plan={p} onApprove={onApprove} onReject={onReject} busy={busy === p.id} />
      ))}
      <RejectDialog
        open={rejectTarget !== null}
        planLabel={rejectTarget?.label}
        busy={busy === rejectTarget?.planId}
        onCancel={() => setRejectTarget(null)}
        onSubmit={(reason) => void submitReject(reason)}
      />
    </div>
  );
}

function ToolsPanel() {
  const {data,error,refetch}=useQuery(()=>request<{tools:{name:string;description:string;source:string;annotations:{readOnlyHint:boolean}}[];external:string}>("/api/v1/mcp/tools"));
  if(error) return <ErrorPanel error={error} onRetry={refetch}/>;
  const items=data?.tools;
  if (!items) return <Loading label="Loading tools" />;
  if (items.length === 0) {
    return <Empty label="No tools registered" hint="Tool registry will populate once the orchestrator emits its capability manifest." />;
  }
  return (
    <div className="stack">
      <div className="op-row"><strong>{items.length} MCP tools</strong><small>External connection · {data?.external}</small><button className="btn sm" onClick={refetch}>Refresh tools</button></div>
      {items.map((t) => (
        <div key={t.name} className="panel" style={{ margin: 0 }}>
          <code>{t.name}</code>
          <small> · {t.source} · {!t.annotations.readOnlyHint && t.name!=="generate_outreach" ? "Automatic within policy" :
            t.name==="generate_outreach" ? "Automatic draft only" : "Read only"}</small>
          <p className="muted" style={{ margin: "6px 0 0 0", fontSize: 12 }}>{t.description}</p>
        </div>
      ))}
    </div>
  );
}

function MenuIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

/**
 * Lightweight matchMedia hook: reports whether `(max-width: 720px)` matches.
 * Used so the conversation sidebar can swap between docked and drawer modes.
 */
function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(max-width: 720px)").matches;
  });
  useEffect(() => {
    if (typeof window === "undefined") return;
    const m = window.matchMedia("(max-width: 720px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    m.addEventListener("change", onChange);
    return () => m.removeEventListener("change", onChange);
  }, []);
  return isMobile;
}

export default function VerakionPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [landingError, setLandingError] = useState(false);
  const [landing, setLanding] = useState<LandingSnapshot | null>(null);
  const [tab, setTab] = useState<Tab>("chat");
  const [refreshKey, setRefreshKey] = useState(0);
  const [prefilledInput, setPrefilledInput] = useState<string | undefined>(undefined);
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(null);
  const [newConversationKey, setNewConversationKey] = useState(0);
  const isMobile = useIsMobile();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Persisted collapse state for the desktop conversation sidebar. localStorage
  // is the source of truth so the first paint matches the user's last choice.
  const [convCollapsed, setConvCollapsed] = useState<boolean>(() => readConvSidebarCollapsed());

  const setConvCollapsedPersisted = useCallback((next: boolean) => {
    setConvCollapsed(next);
    try {
      window.localStorage.setItem(CONV_SIDEBAR_KEY, next ? "1" : "0");
    } catch {
      // localStorage unavailable (private mode) — keep in-memory state only.
    }
  }, []);

  // Cmd/Ctrl+Shift+O toggles the conversation sidebar (distinct from the app
  // sidebar's Cmd+\).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        if (isMobile) {
          setDrawerOpen((o) => !o);
        } else {
          setConvCollapsedPersisted(!convCollapsed);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [convCollapsed, isMobile, setConvCollapsedPersisted]);

  // Pick up ?prefill=... query param from "Run Verakion on this account" links.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get("view");
    if (TABS.some(t=>t.id===view)) setTab(view as Tab);
    const pre = params.get("prefill");
    if (pre) {
      setPrefilledInput(pre);
      params.delete("prefill");
      const next = params.toString();
      const url = window.location.pathname + (next ? `?${next}` : "") + window.location.hash;
      window.history.replaceState(null, "", url);
    }
    // navigate is a stable function; we only want this on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  const refreshLanding = useMemo(
    () => async () => {
      try {
        const l = await verakionApi.landing();
        setLandingError(false);
        setLanding(l);
      } catch {
        setLandingError(true);
      }
    },
    [],
  );
  useEffect(() => {
    void refreshLanding();
  }, [refreshLanding]);

  const bump = () => {
    setRefreshKey((k) => k + 1);
    void refreshLanding();
  };

  const onSelectThread = (id: string) => {
    setCurrentThreadId(id);
    setTab("chat");
  };

  const onNewConversation = () => {
    setCurrentThreadId(null);
    setNewConversationKey((k) => k + 1);
    setTab("chat");
  };

  const onThreadCreated = (id: string) => {
    setCurrentThreadId(id);
    setRefreshKey((k) => k + 1);
  };


  // Sidebar is shared between desktop (docked / rail) and mobile (drawer).
  const sidebar: ReactNode = (
    <ConversationSidebar
      currentThreadId={currentThreadId}
      onSelectThread={onSelectThread}
      onNewConversation={onNewConversation}
      refreshKey={refreshKey}
      isMobile={isMobile}
      open={isMobile ? drawerOpen : true}
      onClose={() => setDrawerOpen(false)}
      collapsed={!isMobile && convCollapsed}
      onToggleCollapsed={() => setConvCollapsedPersisted(!convCollapsed)}
    />
  );

  return (
    <section
      className={`verakion-page verakion-page-with-sidebar${
        !isMobile && convCollapsed ? " conv-collapsed" : ""
      }`}
    >
      {isMobile && sidebar}
      {!isMobile && <div className="verakion-sidebar-col">{sidebar}</div>}

      <div className="verakion-main-col">
        <header className="verakion-header">
          <div className="verakion-header-row">
            {isMobile && (
              <button
                type="button"
                className="icon-btn verakion-drawer-toggle"
                aria-label="Open conversation history"
                onClick={() => setDrawerOpen(true)}
              >
                <MenuIcon />
              </button>
            )}
            <h1 className="verakion-h1">Verakion</h1>
            {landing?.localMode && <span className="local-mode">Local rules</span>}
          </div>
          {landing && (
            <details className="brief-disclosure">
              <summary>Daily briefing</summary>
              <section className="material-dialog brief-content" aria-label="Daily briefing">
                <Markdown text={landing.greeting} />
                <p>Pending outreach {landing.counts.pendingOutreach} · Calls {landing.counts.pendingCalls} · Escalations {landing.counts.pendingEscalations}</p>
              </section>
            </details>
          )}
          {landingError && <button className="btn sm" onClick={() => void refreshLanding()}>Retry briefing</button>}
        </header>

        <div className="tabs" role="group" aria-label="Verakion views">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              className={tab === t.id ? "active" : ""}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="verakion-body">
          <div style={{display: tab === "chat" ? "contents" : "none"}}>
            <ChatPanel
              active={tab==='chat'}
              landing={landing}
              firstName={user?.name.split(" ")[0]}
              onPlanChange={bump}
              prefilledInput={prefilledInput}
              currentThreadId={currentThreadId}
              newConversationKey={newConversationKey}
              onThreadCreated={onThreadCreated}
            />
          </div>
          {(tab === "tasks" || tab === "workflows" || tab === "memory") && <Operations key={tab} view={tab} />}
          {tab === "activity" && (
            <div className="verakion-tab-scroll">
              <ActivityFeed />
            </div>
          )}
          {tab === "approvals" && (
            <div className="verakion-tab-scroll">
              <ApprovalsPanel refreshKey={refreshKey} />
            </div>
          )}
          {tab === "goals" && <Goals approvals={()=>setTab("approvals")}/>}
          {tab === "tools" && (
            <div className="verakion-tab-scroll">
              <ToolsPanel />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
