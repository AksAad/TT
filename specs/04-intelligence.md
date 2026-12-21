# Account intelligence and segments

**Objective** Managers need attributable risks and accurate exposure.

**Requirements and journey** Search, sort and filter accounts, save dynamic segments, drill into account timeline and contacts, inspect drivers, confidence and renewal, choose intervention. Cover every field and detail in the product register.

**Architecture, data and APIs** Extend accounts, signals, risk_scores, churn definitions, segments and /accounts APIs. Aggregate MRR and ARR from scoped stored data. Configure health factors with versioned weights.

**Security and permissions** Limit access to scoped roles. Managers edit follow-ups, admins configure scoring.

**Acceptance and tests** Test boundaries 39/40 and 70/71, missing signals, changed weights, saved filters, date zones and more than 200 accounts.

**Status** PARTIAL at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.

PARTIAL. Cross-checked gross exposed MRR with SQL. Replaced repeated trend points with historical scores at current prices. Tested an isolated 201-account fixture with boundary scores 39, 40 and 71 across three UTC dates. The chart waits for two measured days.
