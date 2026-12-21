# Desktop and foundation

**Objective** A manager needs a reliable, readable daily workspace.

**Requirements and journey** Open Verakion after authentication, collapse navigation, resize, visit all nine destinations, close and relaunch. Preserve local preferences. Light materials only.

**Architecture, data and APIs** Electron loads built Vite assets through a restricted app protocol with BrowserRouter. Independent local Fastify and PostgreSQL. Keep /auth/login and /auth/me. Reuse glass materials per apps/web/DESIGN.md.

**Security and permissions** Sandbox and isolate renderer, deny untrusted navigation, permissions and new windows. Follow [Electron guidance](https://www.electronjs.org/docs/latest/tutorial/security). Book authorized calls automatically and enforce any explicit restrictions.

**Acceptance and tests** Build, launch, log in, inspect small and large screenshots, verify DB health, unauthorized response, deep link reload and close. Regression test revenue-first brief and automatic dispatch.

**Status** NOT IMPLEMENTED at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.

Phase 1 safety increment PARTIAL. Verified calendar registration and gated dispatch tests, scheduler opt-out and revenue-first briefing. 218 tests passed. Desktop work follows.

**Desktop verification** PARTIAL. Electron 45.8.2 opens the built application with sandbox and context isolation. Desktop smoke passed at minimum and larger window sizes including sign-in, chat, all navigation destinations, reload and logout. A dedicated API is still required. Distribution packaging, native OAuth and microphone permission flow remain open.
