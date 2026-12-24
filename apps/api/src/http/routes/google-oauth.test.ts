/**
 * Integration tests for /api/v1/integrations/google/callback.
 *
 * These tests exist because the bug report described a flow where OAuth
 * "completes successfully" but the user is never marked connected. The
 * original implementation hid every failure behind a redirect with no
 * server-side log and a query string the SPA ignored. These tests pin down
 * the failure modes so they can't regress silently.
 *
 * We do NOT spin up the full container — only the route under test, with
 * minimal stubs for the dependencies it touches.
 */
import Fastify, { type FastifyInstance } from "fastify";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerGoogleOAuthRoutes } from "./google-oauth";

const SECRET = "test-jwt-secret-that-is-clearly-long-enough";
const REDIRECT = "http://localhost:4000/api/v1/integrations/google/callback";
const WEB = "http://web.test";

interface UpsertCall {
  userId: string;
  refreshToken: string;
  email: string | null;
}

function makeFixture(opts: { userExists?: boolean; upsertThrows?: boolean } = {}) {
  const upserts: UpsertCall[] = [];
  const auditRecords: Array<Record<string, unknown>> = [];
  const c = {
    workspaceId:"workspace-a",
    config: {
      JWT_SECRET: SECRET,
      GOOGLE_CLIENT_ID: "cid",
      GOOGLE_CLIENT_SECRET: "csecret",
      GOOGLE_REDIRECT_URI: REDIRECT,
      WEB_BASE_URL: WEB,
    },
    google: {
      available: () => true,
      status: vi.fn(async (id: string) => ({
        connected: upserts.some((u) => u.userId === id),
        email: upserts.find((u) => u.userId === id)?.email ?? null,
        scopes: [],
        expiresAt: null,
      })),
    },
    repos: {
      users: {
        get: vi.fn(async (id: string) =>
          (opts.userExists ?? true) ? { id, email: "u@test", name: "U", role: "admin",enabled:true,sessionVersion:1 } : null,
        ),
      },
      googleTokens: {
        upsert: vi.fn(async (userId: string, t: { refreshToken: string; email: string | null }) => {
          if (opts.upsertThrows) throw new Error("simulated db failure");
          upserts.push({ userId, refreshToken: t.refreshToken, email: t.email });
        }),
        delete: vi.fn(async () => {}),
      },
    },
    audit: {
      record: vi.fn(async (entry: Record<string, unknown>) => {
        auditRecords.push(entry);
      }),
    },
  };
  return { c, upserts, auditRecords };
}

function signState(payload: { sub: string; r?: string; cid?: string }): string {
  return jwt.sign(
    { sub: payload.sub, nonce: "n", r: payload.r ?? "/settings", cid: payload.cid ?? "test-cid",version:1,clientId:"cid" },
    SECRET,
    { expiresIn: "10m", issuer:"verakis-google", audience:"workspace-a" },
  );
}

async function makeApp(c: ReturnType<typeof makeFixture>["c"]): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  // Cast: route only uses the small subset we stubbed.
  registerGoogleOAuthRoutes(app, c as unknown as Parameters<typeof registerGoogleOAuthRoutes>[1]);
  await app.ready();
  return app;
}

function mockFetch(response: Partial<Response> & { jsonBody?: unknown; status?: number }): void {
  const status = response.status ?? 200;
  const ok = status >= 200 && status < 300;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok,
      status,
      json: async () => response.jsonBody,
      text: async () => JSON.stringify(response.jsonBody),
    })) as unknown as typeof fetch,
  );
}

describe("GET /api/v1/integrations/google/callback", () => {
  let app: FastifyInstance;

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (app) await app.close();
  });

  it("rejects a different workspace's signed state before exchange", async () => {
    const fx=makeFixture();
    fx.c.workspaceId="workspace-b";
    fx.c.config.WEB_BASE_URL="verakis://workspace";
    app=await makeApp(fx.c);
    const fetchSpy=vi.fn();
    vi.stubGlobal("fetch",fetchSpy);
    const state=signState({sub:"user-1"});
    const res=await app.inject({method:"GET",url:`/api/v1/integrations/google/callback?code=abc&state=${state}`});
    expect(res.body).toContain("connection failed");
    expect(res.headers.location).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns a static desktop confirmation after connecting", async () => {
    const fx=makeFixture();
    fx.c.config.WEB_BASE_URL="verakis://workspace";
    app=await makeApp(fx.c);
    mockFetch({jsonBody:{access_token:"at",refresh_token:"rt",scope:"openid",token_type:"Bearer",expires_in:3600}});
    const state=signState({sub:"user-1"});
    const res=await app.inject({method:"GET",url:`/api/v1/integrations/google/callback?code=abc&state=${state}`});
    expect(res.body).toContain("Google connected");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(fx.upserts).toHaveLength(1);
  });

  it("happy path: exchanges code, upserts tokens, audits success, redirects with google=connected", async () => {
    const fx = makeFixture();
    app = await makeApp(fx.c);
    mockFetch({
      jsonBody: {
        access_token: "at",
        refresh_token: "rt",
        scope: "openid email",
        token_type: "Bearer",
        expires_in: 3600,
        id_token: null,
      },
    });
    const state = signState({ sub: "user-1" });

    const res = await app.inject({ method: "GET", url: `/api/v1/integrations/google/callback?code=abc&state=${state}` });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`${WEB}/settings?google=connected`);
    expect(fx.upserts).toHaveLength(1);
    expect(fx.upserts[0]).toMatchObject({ userId: "user-1", refreshToken: "rt" });
    expect(fx.auditRecords).toHaveLength(1);
    expect(fx.auditRecords[0]).toMatchObject({ action: "google.connected", outcome: "success" });
  });

  it("invalid state: does not call Google, redirects with google_error=invalid_state", async () => {
    const fx = makeFixture();
    app = await makeApp(fx.c);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/integrations/google/callback?code=abc&state=not-a-valid-jwt`,
    });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`${WEB}/settings?google_error=invalid_state`);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fx.upserts).toHaveLength(0);
  });

  it("token exchange failure: records google.connect.failed audit + redirects with error", async () => {
    const fx = makeFixture();
    app = await makeApp(fx.c);
    mockFetch({ status: 400, jsonBody: { error: "invalid_grant" } });
    const state = signState({ sub: "user-1" });

    const res = await app.inject({ method: "GET", url: `/api/v1/integrations/google/callback?code=abc&state=${state}` });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/google_error=/);
    expect(fx.upserts).toHaveLength(0);
    expect(fx.auditRecords).toHaveLength(1);
    expect(fx.auditRecords[0]).toMatchObject({ action: "google.connect.failed", outcome: "failure" });
    expect(fx.auditRecords[0].inputs).toMatchObject({ reason: "token_exchange_failed" });
  });

  it("missing refresh token: audited as failure, NOT marked connected", async () => {
    const fx = makeFixture();
    app = await makeApp(fx.c);
    mockFetch({
      jsonBody: {
        access_token: "at",
        // refresh_token deliberately absent — Google omits it on re-consent
        // for an already-authorised user. The integration MUST surface this
        // rather than silently writing a tokens row without a refresh token.
        scope: "openid email",
        token_type: "Bearer",
        expires_in: 3600,
      },
    });
    const state = signState({ sub: "user-1" });

    const res = await app.inject({ method: "GET", url: `/api/v1/integrations/google/callback?code=abc&state=${state}` });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/google_error=/);
    expect(fx.upserts).toHaveLength(0);
    expect(fx.auditRecords[0]).toMatchObject({
      action: "google.connect.failed",
      inputs: { reason: "token_exchange_failed" },
    });
  });

  it("user no longer exists: aborts before persist, redirects with user_not_found", async () => {
    const fx = makeFixture({ userExists: false });
    app = await makeApp(fx.c);
    mockFetch({
      jsonBody: {
        access_token: "at",
        refresh_token: "rt",
        scope: "openid",
        token_type: "Bearer",
        expires_in: 3600,
      },
    });
    const state = signState({ sub: "ghost-user" });

    const res = await app.inject({ method: "GET", url: `/api/v1/integrations/google/callback?code=abc&state=${state}` });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`${WEB}/settings?google_error=user_not_found`);
    expect(fx.upserts).toHaveLength(0);
    expect(fx.auditRecords[0]).toMatchObject({
      action: "google.connect.failed",
      inputs: { reason: "user_not_found" },
    });
  });

  it("db persist failure: surfaces persist_failed, audits, does not mark connected", async () => {
    const fx = makeFixture({ upsertThrows: true });
    app = await makeApp(fx.c);
    mockFetch({
      jsonBody: {
        access_token: "at",
        refresh_token: "rt",
        scope: "openid",
        token_type: "Bearer",
        expires_in: 3600,
      },
    });
    const state = signState({ sub: "user-1" });

    const res = await app.inject({ method: "GET", url: `/api/v1/integrations/google/callback?code=abc&state=${state}` });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`${WEB}/settings?google_error=persist_failed`);
    expect(fx.auditRecords[0]).toMatchObject({
      action: "google.connect.failed",
      inputs: { reason: "persist_failed" },
    });
  });

  it("google denial (?error=access_denied): no token call, redirects with the raw error", async () => {
    const fx = makeFixture();
    app = await makeApp(fx.c);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const state = signState({ sub: "user-1" });

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/integrations/google/callback?code=&state=${state}&error=access_denied`,
    });

    // zod requires `code` to be a string — empty string still parses.
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`${WEB}/settings?google_error=access_denied`);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
