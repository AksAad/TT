# Calendar and customer recovery

Apply migration `019_call_details.sql` before deploying. New scheduled calls retain the meeting subject and calendar event link. Earlier records display an agenda line or provider meeting label when a title is missing. A prepared Teams link does not confirm a booking. Automatic scheduling policy is unchanged.

## Operator journey

Complete the Google setup in [Gmail conversations and follow-up](06-mail.md). Open **Communication and meetings** in the account. **Find calendars** lists up to 50 accessible calendars. Choose one to see its next 20 events. Discovery is for viewing. Bookings use the actor's primary calendar.

Select an eligible stakeholder and choose a local start. **Find shared availability** checks the primary calendar and selected attendee over eight hours. It offers up to three free 30-minute slots. The browser converts local inputs to absolute timestamps and shows slots in local time. Check the displayed offset when crossing daylight-saving changes. A missing calendar or denied free/busy lookup prevents confirmation.

Choosing **Book** uses `POST /api/v1/accounts/:id/schedule-call` and checks availability again. Direct `schedule_call` instructions book automatically by default. Explicit policy blocks remain effective. The agent honors configured review policies and budgets. Calendar invitations notify attendees. A Teams deep link represents an intent only. Confirmed Google bookings create next-day follow-up tasks. In **Meetings**, choose a new local start to move a future booking to a 30-minute slot or cancel it. Changes notify attendees. Only upcoming Google calls booked by the signed-in user in this account are editable.

## Integration notes

- Migration 013 extends `scheduled_calls` with `canceled_at`. Migration 014 supplies the stakeholder directory. Apply both before enabling the routes.
- `apps/api/src/http/routes/communication.ts` mounts under `/api/v1/accounts/:accountId/communication`. `GET /calendars` lists calendars and `GET /calendars?id=...` returns upcoming events. `POST /slots` accepts `{from,email}`. The optional email must be eligible for the account.
- `POST /calls/:id` accepts `{action:"move",startTime,endTime}` or `{action:"cancel"}`. Write operations authenticate the actor, check policy and lock the local record. A move verifies participant availability, updates Google, then updates the local times and task due date. A cancellation removes the Google event, marks the local call canceled, closes pending follow-up tasks and removes it from future booking lists. Repeating cancellation cannot resend the delete after local commit.
- `apps/api/src/integrations/communication-google.ts` uses the existing Google access-token and request adapters. A conflict with the original slot also blocks overlapping moves. After an ambiguous network or database failure, inspect the provider event before another attempt. Changes made directly in Calendar are visible via event discovery and are not pushed into the local call ledger.

## Verification

Migration 016 links an optional meeting offer to an outgoing reply. A validated confirmation queues one booking goal keyed by the delivery job UUID. The calendar agent checks the sender, account contact, time and current policy, including after a hold. It checks shared availability again before inviting. The brief stays private in Goals.

Use the API and web test commands in [the mail specification](06-mail.md). Simulated Google requests cover daylight-saving boundaries, attendee conflicts, rescheduling and cancellation. Live event creation and invitation delivery require authorized credentials and remain unverified. Provider reference for [patching events](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch) and [free/busy](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query).
