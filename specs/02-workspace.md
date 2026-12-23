# Verakion workspace

## Local memory and goals

Use “Show my memory about renewal” for scoped recall or “What do you remember?” for all active notes returned by the repository. Vectorization runs locally per query using TF-IDF and cosine similarity. Expired and deleted notes are excluded at read time. The model can see matching notes and preferences, never approval records. Goals accepts review, recovery and booking. Chat also accepts “Start review for Acme Robotics” and “Start recovery for Acme Robotics” with exact account names.

**Objective** A manager needs evidence before choosing an action.

**Requirements and journey** Start a thread, ask about exposure, inspect tool output, revisit history and search, archive, open briefing, inspect activity, approvals, tasks, workflows and memory. Dictate, edit and send with explicit permission.

**Architecture, data and APIs** Reuse chat_threads, chat_messages, execution_trace_steps, agent_plans, tasks and agent_memory. Authenticated POST stream, structured events, deterministic development adapter with explicit commands and configurable live provider. Abstract speech input.

**Security and permissions** No JWT or prompt in URLs. Require thread ownership, policy gates and editable transcripts. Never claim delivery on tool failure.

**Acceptance and tests** Compare exposure with SQL, reopen thread after restart, test cancellation, provider error, empty data, foreign thread, microphone denial and unsupported speech.

**Current status** Functional on the isolated Windows desktop with local command handling, history, traces, seven views and voice controls. Physical microphone pickup and live model behavior have not been verified. See QA_REPORT.md for exact checks. The application uses a local microphone permission dialog. Speech never sends the message automatically.

**Development commands** “Create task for Acme Robotics: Review usage due 2027-05-16”, “Draft outreach for Acme Robotics”, “Schedule a call with Acme Robotics at 2027-05-16T10:00:00Z”, “What do you remember?”. Unambiguous account matching and policy checks precede writes. Without Google the scheduling result is a link only.

### Account navigation and desktop identity

Account history preserves search, risk, page, order and vertical position. Direct visits return to Accounts. Shared motion respects reduced motion. Browser and desktop icons use the existing folded V.

### Verakion operations

Tasks support search, filters, edits, dates, priority and status. Recovery and renewal create two internal follow-ups in one audited transaction. Progress uses task states. Cancellation preserves completed tasks. No external calls. Memory is scoped by login, excludes approvals, supports explicit local recall and adds recent context to configured orchestration. No live inference test.

### Voice input and playback

Dictate up to one minute, stop, edit, then send. Start Listen on any saved assistant reply. Stop or switch replies to interrupt. Windows Speech runs locally. Web uses available browser speech services which can process audio remotely.

### Portfolio and agent operations

Segments computes membership at request time, using 100 minus risk for health, $10k for high MRR, a 90-day renewal horizon and <30 sessions for low engagement. Reports compare observed scores without inferring causation. Crews show registered agents and user-owned traces. Four proposed roles remain inactive.

### Contextual help and visual consistency

Selection explanations reuse the configured Verakion model without tools, or show local rules and saved account data. General pages use neutral glass with semantic risk indicators.

### Demo connectors and automatic scheduling

Authorized schedule_call stays automatic. Google checks primary and supplied calendars before booking. Failures stop the write. A confirmed Google meeting also creates an internal follow-up due the next UTC day. A Teams deep link alone does not create a meeting or follow-up.

### Phase 2 acceptance

Local chat handles task creation and draft preparation without a second click. Unclear account matches cause no write. The Tools view shows the action policy. A confirmed Google booking generates a task, while offline scheduling prepares a link. Memory recall is scoped to the user. Review eligibility for task and calendar actions comes from explicit account policies.
