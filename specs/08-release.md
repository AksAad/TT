# Packaging and release

**Objective** Teams need a reproducible desktop installation.

**Requirements and journey** Install, sign in, investigate a risk, approve eligible work, inspect trace and restart without losing state.

**Architecture, data and APIs** Bundle renderer and Electron only. Document API origin, database migrations, health, asset versions, update and rollback.

**Security and permissions** Signed distribution, HTTPS for remote deployments, no keys or test credentials in distributables.

**Acceptance and tests** Clean machine install, offline errors, restart, accessibility, large portfolio, end-to-end workflows, production smoke test and status audit.

**Status** NOT IMPLEMENTED at recovery. **Verification** See RECOVERY.md for component evidence. End-to-end acceptance outstanding.
