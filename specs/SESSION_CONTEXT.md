# Session record requirements

**Objective and journey** A maintainer resumes a round without relying on a stale handover. Read the root session context, product sheet and deferred ledger before changing code.

**Requirements and architecture** Update all three at each meaningful checkpoint. Record date, phase, inspected and changed files, reuse, decisions, tested behavior, known bugs, remaining scope, exact next step, commands, URL and running state. Store versioned Markdown in Git. No application API or database changes.

**Security** Never record credentials, tokens, customer communications or private logs. Separate isolated fixtures from live verification.

**Acceptance and tests** Follow the resume commands on a clean environment, reconcile feature statuses against evidence and verify the pushed revision. **Status** IMPLEMENTED for discovery. **Verification** Root documents created with explicit baseline failures and dependencies.
