# Verakion workspace

**Objective** A manager needs evidence before choosing an action.

**Requirements and journey** Start a thread, ask about exposure, inspect tool output, revisit history and search, archive, open briefing, inspect activity, approvals, tasks, workflows and memory. Dictate, edit and send with explicit permission.

**Architecture, data and APIs** Reuse chat_threads, chat_messages, execution_trace_steps, agent_plans, tasks and agent_memory. Authenticated POST stream, structured events, deterministic read-only development adapter and configurable live provider. Abstract speech input.

**Security and permissions** No JWT or prompt in URLs. Require thread ownership, policy gates and editable transcripts. Never claim delivery on tool failure.

**Acceptance and tests** Compare exposure with SQL, reopen thread after restart, test cancellation, provider error, empty data, foreign thread, microphone denial and unsupported speech.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.

PARTIAL. Verified bearer POST, local rules using real tools, new thread, saved messages and reopened execution log. Local command example is “Schedule a call with [account] at [ISO timestamp with seconds and zone]”. A connected Google account books within policy. A disconnected account only prepares a link. Live inference and voice outstanding.

**Desktop checkpoint** Verified local rule label, briefing, input visible at 960 x 640, risk lookup, persisted execution trace and recent-thread search. Design and screenshots reviewed using synthetic database records. No microphone control appears until a supported permission and transcription path exists.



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
