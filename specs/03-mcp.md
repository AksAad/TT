# Verakis MCP

## Start here

The Fastify entry point calls `registerMcpRoutes(app,c)` from `apps/api/src/http/routes/mcp.ts`. Build the API, run migrations including `018_mcp_requests.sql` and sign in as described in [desktop setup](../apps/desktop/README.md). No separate process is required for the built-in tools. For local development set `API_HOST=127.0.0.1`. Keep production endpoints behind TLS.

Connect clients to `http://127.0.0.1:4000/api/v1/mcp` with Verakis bearer authorization or a provisioned `x-api-key`. Never put credentials in URLs. Authentication comes from the existing API pre-handler. The endpoint re-fetches the user role on each request and validates browser origins. A separate OAuth discovery service is outside the scope of this endpoint.

The stateless server supports JSON replies to POST, GET 405, ping, notifications, tools/list and tools/call. See the MCP specifications for [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports), [initialization](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle) and [tool messages](https://modelcontextprotocol.io/specification/2025-06-18/server/tools). Negotiate 2025-06-18 or 2025-03-26. Send one message per POST with Content-Type application/json, Accept application/json and text/event-stream, and the negotiated MCP-Protocol-Version header on subsequent requests.

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"verakis-check","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_at_risk_accounts","arguments":{}}}
```

## Registry and access

- GET `/api/v1/mcp/tools` is a convenient authenticated workspace catalogue. It returns tools with source and current external status. A valid JSON-RPC notification never runs a tool.
- Eligible reads include account summaries, portfolio risk and registered account analyses. Managers and higher roles may inspect audit or connector health and run eligible writes. Discovery and execution both apply the current role and an explicit allowlist. Update the contracts, schema and role rules alongside any new registry entry.
- Use a valid accountId and a fresh UUID in arguments.requestId for each distinct write. Persist the UUID across transport retries. The same actor and identical arguments replay the saved response. Reusing the UUID for changed input fails. The JSON-RPC id only correlates protocol messages.
- Scheduling requires a future ISO timestamp with a zone. Existing policy restrictions remain effective. Authorized calls, internal tasks, drafts and eligible follow-up steps run automatically. An explicit review policy creates one proposal in Verakion Approvals. A disconnected calendar can produce a Teams link with status link_prepared. No invitation is implied.
- A claimed request with no response may have reached a provider. Reconcile audit history, tasks, drafts or calendar state before starting another operation. The database ledger prevents blind replays across restarts. It contains user-specific results and needs the same access and retention controls as conversation data. Audit metadata excludes raw arguments and response content.

## Optional external tools

Set these server environment variables before API startup. Leave the endpoint unset for local tools only.

| Variable | Meaning |
|---|---|
| VERAKIS_MCP_ENDPOINT | Exact trusted HTTPS server endpoint. Numeric HTTP loopback is available for local tests. No userinfo, fragments, query credentials or redirects. |
| VERAKIS_MCP_READ_TOOLS | Comma-separated operator-reviewed read tool identifiers. Wildcards are rejected. |
| VERAKIS_MCP_TOKEN | Optional server-only access token specific to the external service. |

External reads are admin-only and named `remote_<tool>`. The client rechecks discovery for each call, carries a negotiated session ID if supplied and accepts JSON and SSE text responses. Only configured names with read-only annotations qualify. Operators must verify actual remote behavior and provision read-only credentials. Never treat annotations or remote output as authorization. External requests transmit only explicitly supplied tool arguments. The client limits time to ten seconds, eight discovery pages and 512 KiB per response. It does not automatically retry remote operations or expose upstream errors to users. Unavailable upstreams leave local discovery operational.

## Checks

Run `pnpm.cmd --filter @verakis/api exec vitest run src/http/routes/mcp.test.ts` and `pnpm.cmd --filter @verakis/api exec tsc -p tsconfig.json --noEmit`. Route tests use Fastify injection, stub identities, a simulated replay ledger and an isolated fake transport. They never contact an operator-configured service. A deployment smoke test should also compare read-only and manager discovery, verify an audited portfolio read, and repeat a synthetic task with the same request UUID against an isolated migrated PostgreSQL database. Do not test scheduling with real customer addresses.
