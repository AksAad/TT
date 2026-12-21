# Calendar and recovery workflow

**Objective** Managers need confirmed recovery meetings tied to outreach.

**Requirements and journey** Discover calendars, retrieve events, check availability, suggest slots by time zone, confirm, approve, invite, reschedule or cancel, brief, remind and create follow-up tasks.

**Architecture, data and APIs** Extend schedule routes, freebusy, createCalendarEvent, scheduled_calls and timeline with provider event IDs, participant consent, jobs and workflow correlation.

**Security and permissions** Require policy at write, recheck conflicts, scope tokens to actor and account.

**Acceptance and tests** Test DST, conflicting slots, confirmation after outreach, duplicate callbacks, denied approvals, cancellation, timeline and post-meeting tasks with adapter.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.
