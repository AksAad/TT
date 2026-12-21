# Future updates

Current requirements remain in COMPLETE_PRODUCT_SHEET.md. This log records dependencies, risks and optional improvements.

|Priority|Item and reason for deferral|Dependency and proposed approach|
|---|---|---|
|P0|Tenant boundaries missing. Blocks shared deployment.|Phase 7 or before any shared environment. Add membership, scoped keys and access tests across jobs, API and connectors.|
|P0|Two approval systems can diverge. Prevent unauthorized automatic execution.|Phase 3 policy work. Recheck role, account, approved payload and policy at execution. Add replay tests.|
|P1|Some portfolio reads cap accounts and make per-account queries. Large datasets could mislead.|Phase 4. Compare SQL aggregates to paginated fixtures and index latest signals.|
|P1|Provider token rotation, revocation and mailbox scopes need live test accounts.|Phase 6. Use labeled local adapters, then limited consent and expiry tests.|
|P1|Missing outcome feedback and durable retries.|Phase 3 and 6 workflow IDs. Store attempts, measured outcomes, deduplication keys and compensation events.|
|P2|Large initial web bundle and dense legacy tables.|After workspace changes. Split routes, profile rendering and check keyboard access with 100k accounts.|
|P2|Connector monitoring and trace export lack operational evidence.|After scheduler verification. Add bounded probes and redacted metrics.|
|P3|Expansion signals, Slack, Stripe and warehouse adapters are historical opportunities.|After core retention workflow. Define least-privilege manifests and evaluate demand.|

Phase 1 checkpoint. Direct chat bookings run automatically where policy permits. The landing and risk tool limits are removed. Profile all-account reads and migrate to scoped SQL aggregates. The P0 policy item remains open for alternate execution paths, concurrency and other tools.

Stream checkpoint. Local provider supports a limited command set. Expand deterministic intents and contextual references under phase 3. Persisted trace display and disconnected booking labels corrected. Review legacy API clients for the POST transport change.

P1 revenue history. The risk trend uses current MRR because no contract-value history exists. Add effective-dated billing records after provider ingestion and compare historical and current valuation. Benchmark the day-by-account query before enterprise rollout.
