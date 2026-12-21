# Google and automated outreach

**Objective** Managers need safe follow-up after engagement declines.

**Requirements and journey** Connect Google, associate threads, search, summarize, validate recipients, draft, review, send under policy, record status and schedule conditional follow-ups. Cancel on replies or suppression.

**Architecture, data and APIs** Reuse google.ts, google-account, google_tokens, outreach_drafts and OAuth routes. Add mailbox, sequences, jobs, reminders, delivery and callback records. Labeled test adapters until authorized.

**Security and permissions** Least scopes, encrypted refresh, signed state, disconnect/revoke. Draft-only, approval and authorized automatic policies. Revalidate at send.

**Acceptance and tests** Test refresh, invalid state, suppression, recipient edits, duplicate delivery, revocation, replies, capped retry and history without live sends.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.



The demo journey validates an in-memory thread, policy and draft, receives a simulated reply and cancels the linked test task. The live adapter only creates drafts. Live mailbox read, send, suppression and durable reply handling remain outside this demo.
