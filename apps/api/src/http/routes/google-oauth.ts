/**
 * Google OAuth web flow + account-status routes (EP2/EP3 enabler).
 * /start  → returns the authorization URL the SPA opens
 * /callback → exchanges code for tokens, stores them, redirects to web app
 * /status → tells the SPA whether the current user is connected
 * /disconnect → revokes the stored token set
 *
 * Logging contract (Audit-First, CLAUDE.md):
 *   Every OAuth lifecycle step emits a structured log line under
 *   `req.log.child({ component: "google_oauth", oauthCorrelationId })` with
 *   one of these events:
 *     - oauth.start.issued
 *     - oauth.callback.received
 *     - oauth.callback.state_invalid
 *     - oauth.callback.token_exchange_ok
 *     - oauth.callback.token_exchange_failed
 *     - oauth.callback.persist_ok
 *     - oauth.callback.persist_failed
 *     - oauth.status.read
 *     - oauth.disconnect.deleted
 *   This is what the original bug report was missing — every silent failure
 *   in this flow now leaves a breadcrumb.
 */
import type { FastifyInstance, FastifyBaseLogger } from "fastify";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import jwt from "jsonwebtoken";
import { Errors } from "@verakis/core";
import type { Container } from "../../container";
import { mailScope,calendarScope } from "../../integrations/communication-google";
import { registerGoogleClient } from "../../services/google-config";
import { buildAuthUrl, exchangeCodeForTokens, googleRequest } from "../../integrations/google";

interface OauthStatePayload {
  version: number;
  clientId: string;
  sub: string;
  nonce: string;
  r: string;
  /** Correlation id surfaced in every log line for this OAuth attempt. */
  cid: string;
}

export function registerGoogleOAuthRoutes(app: FastifyInstance, c: Container): void {
  registerGoogleClient(app,c);
  app.get("/api/v1/auth/google/status", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const summary = await c.google.status(req.user.id);
    req.log.info(
      { component: "google_oauth", event: "oauth.status.read", userId: req.user.id, connected: summary.connected },
      "google oauth status",
    );
    return summary;
  });

  app.post("/api/v1/auth/google/start", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    if (!c.google.available()) {
      throw Errors.validation("Google integration is not configured", {
        recovery: "Ask an administrator to configure Google in Settings under Connections.",
      });
    }
    const body = z.object({ returnTo: z.string().regex(/^\/(?![\/\\])[a-zA-Z0-9_\/-]*$/).default("/"), communication:z.boolean().default(false) }).parse(req.body ?? {});
    const cid = randomBytes(8).toString("hex");
    // Signed state token: identifies the user + carries the SPA return path.
    // Short-lived so a stale OAuth tab can't grant tokens to the wrong user.
    const member = await c.repos.users.get(req.user.id);
    if (!member?.enabled) throw Errors.unauthorized();
    const state = jwt.sign(
      { sub: req.user.id, nonce: cryptoNonce(), r: body.returnTo, cid, version: member.sessionVersion,
        clientId:c.config.GOOGLE_CLIENT_ID } satisfies OauthStatePayload,
      c.config.JWT_SECRET,
      { expiresIn: "10m", issuer:"verakis-google", audience:c.workspaceId },
    );
    req.log.info(
      {
        component: "google_oauth",
        event: "oauth.start.issued",
        oauthCorrelationId: cid,
        userId: req.user.id,
        returnTo: body.returnTo,
        redirectUri: c.config.GOOGLE_REDIRECT_URI,
      },
      "google oauth start",
    );
    const url = new URL(buildAuthUrl(
        {
          clientId: c.config.GOOGLE_CLIENT_ID,
          clientSecret: c.config.GOOGLE_CLIENT_SECRET,
          redirectUri: c.config.GOOGLE_REDIRECT_URI,
        },
        state,
      ));
    if(body.communication) url.searchParams.set("scope",[url.searchParams.get("scope"),mailScope,calendarScope].join(" "));
    return {url:url.href};
  });

  // OAuth callback. NOTE: this is called by Google's redirect, so the user is
  // not authenticated via Authorization header. We rely on the signed `state`
  // token to identify the user.
  app.get("/api/v1/integrations/google/callback", async (req, reply) => {
    const finish = (path:string,ok=false) => {
      reply.header("Cache-Control","no-store").header("Referrer-Policy","no-referrer");
      if (c.config.WEB_BASE_URL !== "verakis://workspace") return reply.redirect(c.config.WEB_BASE_URL+path);
      return reply.type("text/plain; charset=utf-8").send(ok
        ? "Google connected. Close this tab and return to Verakis."
        : "Google connection failed. Close this tab and retry in Verakis under Settings and Connections.");
    };
    const q = z.object({ code: z.string().optional(), state: z.string(), error: z.string().optional() }).parse(req.query);
    if (q.error) {
      req.log.warn(
        { component: "google_oauth", event: "oauth.callback.received", outcome: "google_denied", googleError: q.error },
        "google oauth callback denied by user",
      );
      finish("/settings?google_error=access_denied");
      return;
    }
    if (!q.code) throw Errors.validation("Missing authorization code.");
    let payload: OauthStatePayload;
    try {
      payload = jwt.verify(q.state, c.config.JWT_SECRET, {
        algorithms:["HS256"], issuer:"verakis-google", audience:c.workspaceId,
      }) as OauthStatePayload;
      if (!payload.sub || !payload.nonce || !/^\/(?![\/\\])[a-zA-Z0-9_\/-]*$/.test(payload.r) ||
          payload.clientId !== c.config.GOOGLE_CLIENT_ID) throw Error("Invalid OAuth state.");
    } catch (err) {
      req.log.warn(
        { component: "google_oauth", event: "oauth.callback.state_invalid", err: (err as Error).message },
        "google oauth state failed verification",
      );
      finish("/settings?google_error=invalid_state");
      return;
    }
    const cid = payload.cid ?? "no-cid";
    const log: FastifyBaseLogger = req.log.child({
      component: "google_oauth",
      oauthCorrelationId: cid,
      userId: payload.sub,
    });
    log.info({ event: "oauth.callback.received" }, "google oauth callback received");

    let tokens: Awaited<ReturnType<typeof exchangeCodeForTokens>>;
    try {
      tokens = await exchangeCodeForTokens(
        {
          clientId: c.config.GOOGLE_CLIENT_ID,
          clientSecret: c.config.GOOGLE_CLIENT_SECRET,
          redirectUri: c.config.GOOGLE_REDIRECT_URI,
        },
        q.code,
      );
      log.info(
        {
          event: "oauth.callback.token_exchange_ok",
          scope: tokens.scope,
          hasEmail: tokens.email !== null,
          hasRefreshToken: Boolean(tokens.refreshToken),
        },
        "google token exchange ok",
      );
    } catch (err) {
      const message = "Google token exchange failed";
      log.error({ event: "oauth.callback.token_exchange_failed", err: message }, "google token exchange failed");
      await recordFailure(c, payload.sub, "token_exchange_failed", message);
      finish("/settings?google_error=token_exchange_failed");
      return;
    }

    // Defensive: token-state user must still exist. If `users.id` was dropped
    // between /start and /callback, the FK constraint on google_tokens would
    // surface as an opaque DB error. Detect it explicitly with a clear message.
    const user = await c.repos.users.get(payload.sub).catch(() => null);
    if (!user?.enabled || user.sessionVersion !== payload.version || c.config.GOOGLE_CLIENT_ID !== payload.clientId) {
      log.error({ event: "oauth.callback.persist_failed", reason: "user_not_found" }, "callback user no longer exists");
      await recordFailure(c, payload.sub, "user_not_found", "Verakis user record missing");
      finish("/settings?google_error=user_not_found");
      return;
    }

    try {
      await c.repos.googleTokens.upsert(payload.sub, tokens);
      log.info({ event: "oauth.callback.persist_ok", email: tokens.email }, "google token persisted");
    } catch (err) {
      const message = "Could not persist Google tokens";
      log.error({ event: "oauth.callback.persist_failed", err: message }, "google token persist failed");
      await recordFailure(c, payload.sub, "persist_failed", message);
      finish("/settings?google_error=persist_failed");
      return;
    }

    await c.audit.record({
      actorType: "user",
      actorId: payload.sub,
      action: "google.connected",
      trigger: "oauth_callback",
      accountId: null,
      inputs: { scope: tokens.scope, correlationId: cid },
      outputs: { email: tokens.email },
      approvalDecision: "not_required",
      outcome: "success",
    });

    finish(payload.r + "?google=connected",true);
  });

  app.post("/api/v1/auth/google/disconnect", async (req) => {
    if (!req.user) throw Errors.unauthorized();
    const token=await c.google.getStoredToken(req.user.id);
    await c.repos.googleTokens.delete(req.user.id);
    await c.pool.query(`UPDATE communication_jobs j SET status='canceled',reason='Google disconnected',updated_at=now()
      FROM communication_threads t WHERE t.id=j.thread_id AND t.user_id=$1 AND j.status='pending'`,[req.user.id]);
    const revoked=token ? await googleRequest("https://oauth2.googleapis.com/revoke",{
      method:"POST",body:new URLSearchParams({token:token.refreshToken || token.accessToken})
    }).then(result=>result.ok,()=>false) : null;
    req.log.info(
      { component: "google_oauth", event: "oauth.disconnect.deleted", userId: req.user.id },
      "google oauth disconnected",
    );
    await c.audit.record({
      actorType: "user",
      actorId: req.user.id,
      action: "google.disconnected",
      trigger: "manual",
      accountId: null,
      inputs: {},
      outputs: {revoked},
      approvalDecision: "not_required",
      outcome: "success",
    });
    return { connected: false, revoked };
  });
}

async function recordFailure(
  c: Container,
  userId: string,
  reason: string,
  details: string,
): Promise<void> {
  try {
    await c.audit.record({
      actorType: "user",
      actorId: userId,
      action: "google.connect.failed",
      trigger: "oauth_callback",
      accountId: null,
      inputs: { reason },
      outputs: { details },
      approvalDecision: "not_required",
      outcome: "failure",
    });
  } catch {
    // Audit write must never mask the original error. Failures here are
    // already logged via req.log.error in the caller.
  }
}

function cryptoNonce(): string {
  return randomBytes(16).toString("hex");
}
