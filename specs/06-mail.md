# Gmail conversations and follow-up

## Setup

Apply migrations 013 and 014 together using `pnpm migrate`. Configure the API's `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` and `WEB_BASE_URL`. Enable Gmail and Calendar in the Google project. Register the API callback (default `http://localhost:4000/api/v1/integrations/google/callback`). Use the installation's stable token encryption key. Set `SCHEDULER_ENABLED=true` for future sends and reply monitoring. This switch also starts the other workspace schedules.

From an account, add an eligible stakeholder and open **Communication and meetings**. Choose **Connect Google** and refresh after granting access. The account flow adds Gmail read and calendar list access to the normal Google scopes. Existing compose access supports replies. Select a contact and **Sync Gmail**. A manager may search imported conversations, prepare a local draft, edit text, send or schedule once, cancel pending work and inspect delivery history. The API appends the configured email signature at dispatch. The older Gmail drafts flow remains available.

## Implementation contract

- `GET /api/v1/accounts/:accountId/communication` returns contact choices, linked threads, calls, latest analysis, policy and job history. Routes require at least cs_manager and use the authenticated actor.
- `POST /sync` under this path accepts `{recipient}`. It checks the latest 15 matching Gmail threads, skips multi-party or invalid conversations and stores metadata, subject and a limited snippet. A mailbox thread can link to only one account per user. A second sync reconciles changes. The panel displays up to 50 threads and 20 jobs.
- `POST /draft` accepts `{threadId}`. `POST /jobs/:id` accepts `{action:"cancel"}` or `{action:"schedule",source,recipient,body,dueAt,approved}`. The source is the current RFC Message-ID. An immediate send uses the current time. One job is allowed per source message. Repeated attempts never create another delivery.
- `apps/api/src/services/communication.ts` exports `analyzeThread` and `coordinateFollowUp` for the goal engine. They use stored data only. The analyst identifies who last replied. The coordinator creates one task per outbound message due three days later, cancels obsolete work and never sends. A delivery always requires a separately authorized mail job.
- Explicit `outreach.send_email` blocks win. A direct approval can authorize a single draft. Automatic policies require no additional review. One-use budgets are consumed atomically at dispatch. A changed policy may return work to draft. Dispatch rechecks the user, mailbox, current provider message, contact and policy.
- The worker wakes each minute, claims up to 20 due jobs and checks up to 10 active conversations unchanged for five minutes. Incoming replies or suppression stop linked work. Without the worker, sync manually and send immediately. Pre-send verification errors with a worker retry at five-minute intervals for up to three attempts. Ambiguous writes and interrupted claims older than 15 minutes become uncertain. Verify these in Gmail before taking action. Google disconnect removes local tokens, cancels pending sends and attempts provider revocation. Check the disconnect response's `revoked` field and remove access in Google if it is false. Imported history remains in the workspace.

## Verification and boundaries

Select **Draft with meeting options** to include up to three free 30-minute windows. The server fixes the offer text and recipient. The contact must reply directly with exactly one offered CONFIRM line in plain text, without a signature or quoted history. Automatic responses, additional recipients, expired options and unrelated replies cannot trigger booking. Full message content is read only to verify a matching direct reply and is not stored. Use Sync Gmail or enable SCHEDULER_ENABLED for polling.

Run `pnpm --filter @verakis/api exec vitest run src/services/communication.test.ts src/integrations/google.test.ts src/http/routes/google-oauth.test.ts` and `pnpm --filter @verakis/web exec vitest run src/components/Communication.test.tsx`. The SQL test uses session-only shadow tables on the migrated loopback fixture at port 54936 when `VERAKIS_COMM_TEST=1` and `DATABASE_URL` points there. All Google calls in tests are simulated.

This is conditional follow-up per conversation, with polling and no push webhook. Thread analysis is deterministic and uses metadata. Group conversations, bulk campaigns and live provider acceptance are outside this verification. See [Google's thread requirements](https://developers.google.com/workspace/gmail/api/guides/threads) and [message delivery API](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send).
