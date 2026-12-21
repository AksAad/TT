# Calendar and recovery workflow

**Objective** Managers need confirmed recovery meetings tied to outreach.

**Requirements and journey** Discover calendars, retrieve events, check availability, suggest slots by time zone, confirm, approve, invite, reschedule or cancel, brief, remind and create follow-up tasks.

**Architecture, data and APIs** Extend schedule routes, freebusy, createCalendarEvent, scheduled_calls and timeline with provider event IDs, participant consent, jobs and workflow correlation.

**Security and permissions** Require policy at write, recheck conflicts, scope tokens to actor and account.

**Acceptance and tests** Test DST, conflicting slots, confirmation after outreach, duplicate callbacks, denied approvals, cancellation, timeline and post-meeting tasks with adapter.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.

**Current user direction** Minimize human review. A direct schedule_call instruction from an authorized operator books automatically. No extra approval step by default. Honor explicit per-account and per-user policy blocks, review rules and budgets. Verify availability before writing. A disconnected Teams fallback produces a link only. Background automation still needs its own authorization. Google event insertion sends updates to supplied attendees.

**Verification** Mock Google via the real agent loop. One booking with autonomous status and audit, no writes on conflict, denied roles or block. Explicit review policy produces a pending plan. Live Google and durable deduplication outstanding.



Verified Google free/busy, attendee conflicts, policy restrictions, automatic booking, duplicate event handling and post-meeting tasks with in-process doubles. Calendar permissions are required for every specified calendar. A failed lookup no longer counts as a free slot. External cancellation and rescheduling remain separate integration work.
