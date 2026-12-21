import { GoogleAccountService } from "../services/google-account";
/**
 * Unit tests for the Google integration adapter.
 *
 * These are *not* HTTP route tests (those live in
 * apps/api/src/http/routes/google-oauth.test.ts) — instead they pin down the
 * shape of every outbound HTTPS call so a regression in the auth URL, Gmail
 * draft envelope, or Calendar Meet attachment is caught at build time.
 *
 * Global `fetch` is stubbed per test; assertions inspect both the response
 * shape and the request URL/headers/body we send to Google.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAuthUrl,
  createCalendarEvent,
  createGmailDraft,
  exchangeCodeForTokens,
  getBusyIntervals,
  refreshAccessToken,
  REQUIRED_SCOPES,
} from "./google";

const cfg = {
  clientId: "test-client-id.apps.googleusercontent.com",
  clientSecret: "test-secret",
  redirectUri: "http://localhost:4000/api/v1/integrations/google/callback",
};

interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

function installFetchMock(responder: (call: FetchCall) => Partial<Response> & { jsonBody?: unknown }): FetchCall[] {
  const calls: FetchCall[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
    const call: FetchCall = { url, init };
    calls.push(call);
    const r = responder(call);
    const status = r.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => r.jsonBody,
      text: async () => JSON.stringify(r.jsonBody),
    } as Response;
  });
  vi.stubGlobal("fetch", mock as unknown as typeof fetch);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// buildAuthUrl
// ---------------------------------------------------------------------------

describe("buildAuthUrl", () => {
  it("includes prompt=consent + access_type=offline so Google returns a refresh token", () => {
    const url = new URL(buildAuthUrl(cfg, "state-xyz"));
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("state-xyz");
    expect(url.searchParams.get("client_id")).toBe(cfg.clientId);
    expect(url.searchParams.get("redirect_uri")).toBe(cfg.redirectUri);
  });

  it("requests every scope the integration depends on, and no more", () => {
    const url = new URL(buildAuthUrl(cfg, "s"));
    const requested = (url.searchParams.get("scope") ?? "").split(/\s+/).filter(Boolean);
    // Required scopes per spec: openid email profile gmail.compose calendar.events calendar.freebusy
    for (const s of REQUIRED_SCOPES) {
      expect(requested).toContain(s);
    }
    expect(requested).toContain("https://www.googleapis.com/auth/gmail.compose");
    expect(requested).toContain("https://www.googleapis.com/auth/calendar.events");
    expect(requested).toContain("https://www.googleapis.com/auth/calendar.freebusy");
    // Least privilege: we must NOT silently widen to calendar.readonly / gmail.send.
    expect(requested).not.toContain("https://www.googleapis.com/auth/calendar.readonly");
    expect(requested).not.toContain("https://www.googleapis.com/auth/gmail.send");
    expect(requested).not.toContain("https://www.googleapis.com/auth/gmail.modify");
  });
});

// ---------------------------------------------------------------------------
// exchangeCodeForTokens
// ---------------------------------------------------------------------------

describe("exchangeCodeForTokens", () => {
  it("maps the Google token response into our domain shape", async () => {
    installFetchMock(() => ({
      status: 200,
      jsonBody: {
        access_token: "ya29.a0AfH",
        refresh_token: "1//0gabcREFRESH",
        scope: "openid email https://www.googleapis.com/auth/gmail.compose",
        token_type: "Bearer",
        expires_in: 3600,
        // id_token payload — base64url("{\"email\":\"akshat.s@sageit.in\"}")
        id_token: "header." + Buffer.from(JSON.stringify({ email: "akshat.s@sageit.in" })).toString("base64url") + ".sig",
      },
    }));
    const t = await exchangeCodeForTokens(cfg, "auth-code");
    expect(t.accessToken).toBe("ya29.a0AfH");
    expect(t.refreshToken).toBe("1//0gabcREFRESH");
    expect(t.scope).toContain("gmail.compose");
    expect(t.tokenType).toBe("Bearer");
    expect(t.email).toBe("akshat.s@sageit.in");
    // expiresAt is now + (expires_in - 30s), so it must be ~59 minutes ahead.
    const deltaSec = (t.expiresAt.getTime() - Date.now()) / 1000;
    expect(deltaSec).toBeGreaterThan(3500);
    expect(deltaSec).toBeLessThanOrEqual(3600);
  });

  it("posts grant_type=authorization_code with the redirect URI Google saw", async () => {
    const calls = installFetchMock(() => ({
      status: 200,
      jsonBody: {
        access_token: "at",
        refresh_token: "rt",
        scope: "openid",
        token_type: "Bearer",
        expires_in: 3600,
      },
    }));
    await exchangeCodeForTokens(cfg, "code-abc");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    const body = calls[0].init?.body as URLSearchParams | string;
    const params = new URLSearchParams(body.toString());
    expect(params.get("grant_type")).toBe("authorization_code");
    expect(params.get("code")).toBe("code-abc");
    expect(params.get("redirect_uri")).toBe(cfg.redirectUri);
    expect(params.get("client_id")).toBe(cfg.clientId);
    expect(params.get("client_secret")).toBe(cfg.clientSecret);
  });

  it("throws a recovery-friendly error when refresh_token is missing", async () => {
    // Google omits refresh_token if the user already granted consent and we
    // forgot prompt=consent. We MUST refuse to persist a half-broken token
    // record — surface it so the user re-consents.
    installFetchMock(() => ({
      status: 200,
      jsonBody: {
        access_token: "at",
        scope: "openid",
        token_type: "Bearer",
        expires_in: 3600,
      },
    }));
    await expect(exchangeCodeForTokens(cfg, "code")).rejects.toThrow(/refresh token/i);
  });

  it("propagates HTTP failures verbatim so callers can audit them", async () => {
    installFetchMock(() => ({
      status: 400,
      jsonBody: { error: "invalid_grant", error_description: "Bad Request" },
    }));
    await expect(exchangeCodeForTokens(cfg, "code")).rejects.toThrow(/400/);
  });
});

// ---------------------------------------------------------------------------
// refreshAccessToken
// ---------------------------------------------------------------------------

describe("refreshAccessToken", () => {
  it("returns the new access token and expiry", async () => {
    installFetchMock(() => ({
      status: 200,
      jsonBody: {
        access_token: "ya29.NEW",
        scope: "openid",
        token_type: "Bearer",
        expires_in: 3599,
      },
    }));
    const r = await refreshAccessToken(cfg, "rt-old");
    expect(r.accessToken).toBe("ya29.NEW");
    expect(r.expiresAt.getTime()).toBeGreaterThan(Date.now() + 3000_000);
    expect(r.tokenType).toBe("Bearer");
  });

  it("sends grant_type=refresh_token with the stored refresh token", async () => {
    const calls = installFetchMock(() => ({
      status: 200,
      jsonBody: { access_token: "a", scope: "s", token_type: "Bearer", expires_in: 60 },
    }));
    await refreshAccessToken(cfg, "rt-secret");
    const body = new URLSearchParams((calls[0].init?.body as string).toString());
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("rt-secret");
    expect(body.get("client_id")).toBe(cfg.clientId);
  });

  it("throws on non-2xx (e.g. revoked token)", async () => {
    installFetchMock(() => ({ status: 400, jsonBody: { error: "invalid_grant" } }));
    await expect(refreshAccessToken(cfg, "rt")).rejects.toThrow(/400/);
  });
});

// ---------------------------------------------------------------------------
// createGmailDraft — verify signature appended + base64url encoding
// ---------------------------------------------------------------------------

describe("createGmailDraft", () => {
  it("appends the AI signature, base64url-encodes the RFC822 message, returns a deep link", async () => {
    const calls = installFetchMock(() => ({
      status: 200,
      jsonBody: { id: "draft-123", message: { id: "msg-456" } },
    }));
    const draft = await createGmailDraft(
      "access-token",
      "akshat.s@sageit.in",
      "customer@acme.test",
      "Quick sync this week?",
      "Hi team — wanted to check in on adoption.",
      "this is an ai generated email by SageIT",
    );
    expect(draft.draftId).toBe("draft-123");
    expect(draft.messageId).toBe("msg-456");
    expect(draft.openUrl).toBe("https://mail.google.com/mail/u/0/#drafts?compose=msg-456");

    expect(calls[0].url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/drafts");
    const headers = (calls[0].init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-token");
    const body = JSON.parse(calls[0].init?.body as string) as { message: { raw: string } };
    const decoded = Buffer.from(body.message.raw, "base64url").toString("utf8");
    expect(decoded).toContain("From: akshat.s@sageit.in");
    expect(decoded).toContain("To: customer@acme.test");
    expect(decoded).toContain("Subject: Quick sync this week?");
    expect(decoded).toContain("Hi team — wanted to check in on adoption.");
    expect(decoded).toContain("this is an ai generated email by SageIT");
    // Signature is separated by the standard --- delimiter so Gmail can render
    // it inline and the user can strip it on send if policy requires.
    expect(decoded).toContain("\n\n---\n");
  });

  it("throws when Gmail returns non-2xx (auth revoked, quota, etc.)", async () => {
    installFetchMock(() => ({ status: 401, jsonBody: { error: { message: "Invalid Credentials" } } }));
    await expect(
      createGmailDraft("at", "from@x", "to@x", "s", "b", "sig"),
    ).rejects.toThrow(/401/);
  });
});

// ---------------------------------------------------------------------------
// createCalendarEvent — Meet attached + sendUpdates=all
// ---------------------------------------------------------------------------

describe("createCalendarEvent", () => {
  it("sets conferenceDataVersion=1 and sendUpdates=all, requests a Meet link", async () => {
    const calls = installFetchMock(() => ({
      status: 200,
      jsonBody: {
        id: "evt-1",
        htmlLink: "https://calendar.google.com/event?eid=evt-1",
        hangoutLink: "https://meet.google.com/abc-defg-hij",
        start: { dateTime: "2026-06-20T10:00:00Z" },
        end: { dateTime: "2026-06-20T10:30:00Z" },
      },
    }));
    const r = await createCalendarEvent("at", {
      summary: "CSM Sync — ACME",
      description: "Risk review",
      startTime: "2026-06-20T10:00:00Z",
      endTime: "2026-06-20T10:30:00Z",
      attendees: ["customer@acme.test", "csm@sageit.in"],
    });
    expect(r.eventId).toBe("evt-1");
    expect(r.htmlLink).toBe("https://calendar.google.com/event?eid=evt-1");
    expect(r.meetLink).toBe("https://meet.google.com/abc-defg-hij");

    const url = new URL(calls[0].url);
    expect(url.pathname).toBe("/calendar/v3/calendars/primary/events");
    expect(url.searchParams.get("conferenceDataVersion")).toBe("1");
    expect(url.searchParams.get("sendUpdates")).toBe("all");
    const body = JSON.parse(calls[0].init?.body as string);
    expect(body.attendees).toEqual([{ email: "customer@acme.test" }, { email: "csm@sageit.in" }]);
    expect(body.conferenceData.createRequest.conferenceSolutionKey.type).toBe("hangoutsMeet");
    expect(typeof body.conferenceData.createRequest.requestId).toBe("string");
  });

  it("falls back to entryPoints.video when hangoutLink is absent on the response", async () => {
    installFetchMock(() => ({
      status: 200,
      jsonBody: {
        id: "evt-2",
        htmlLink: "https://calendar.google.com/event?eid=evt-2",
        conferenceData: {
          entryPoints: [
            { entryPointType: "phone", uri: "tel:+1" },
            { entryPointType: "video", uri: "https://meet.google.com/xyz" },
          ],
        },
        start: { dateTime: "2026-06-20T10:00:00Z" },
        end: { dateTime: "2026-06-20T10:30:00Z" },
      },
    }));
    const r = await createCalendarEvent("at", {
      summary: "s", description: "d",
      startTime: "2026-06-20T10:00:00Z", endTime: "2026-06-20T10:30:00Z",
      attendees: [],
    });
    expect(r.meetLink).toBe("https://meet.google.com/xyz");
  });

  it("omits conferenceData when caller explicitly opts out", async () => {
    const calls = installFetchMock(() => ({
      status: 200,
      jsonBody: {
        id: "evt-3",
        htmlLink: "https://x", start: { dateTime: "2026-06-20T10:00:00Z" },
        end: { dateTime: "2026-06-20T10:30:00Z" },
      },
    }));
    await createCalendarEvent("at", {
      summary: "s", description: "d",
      startTime: "2026-06-20T10:00:00Z", endTime: "2026-06-20T10:30:00Z",
      attendees: [], conferenceRequest: false,
    });
    const body = JSON.parse(calls[0].init?.body as string);
    expect(body.conferenceData).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// getBusyIntervals
// ---------------------------------------------------------------------------

describe("getBusyIntervals", () => {
  it("returns the busy array from the primary calendar response", async () => {
    const calls = installFetchMock(() => ({
      status: 200,
      jsonBody: {
        calendars: {
          primary: {
            busy: [
              { start: "2026-06-20T09:00:00Z", end: "2026-06-20T09:30:00Z" },
              { start: "2026-06-20T11:00:00Z", end: "2026-06-20T12:00:00Z" },
            ],
          },
        },
      },
    }));
    const busy = await getBusyIntervals("at", "2026-06-20T08:00:00Z", "2026-06-20T18:00:00Z");
    expect(busy).toHaveLength(2);
    expect(busy[0]).toEqual({ start: "2026-06-20T09:00:00Z", end: "2026-06-20T09:30:00Z" });
    expect(calls[0].url).toBe("https://www.googleapis.com/calendar/v3/freeBusy");
    const body = JSON.parse(calls[0].init?.body as string);
    expect(body.items).toEqual([{ id: "primary" }]);
    expect(body.timeMin).toBe("2026-06-20T08:00:00Z");
    expect(body.timeMax).toBe("2026-06-20T18:00:00Z");
  });

  it("returns [] when Google reports no busy intervals", async () => {
    installFetchMock(() => ({
      status: 200,
      jsonBody: { calendars: { primary: { busy: [] } } },
    }));
    const busy = await getBusyIntervals("at", "a", "b");
    expect(busy).toEqual([]);
  });

  it("throws on non-2xx so the schedule route can warn the user", async () => {
    installFetchMock(() => ({ status: 403, jsonBody: { error: "Forbidden" } }));
    await expect(getBusyIntervals("at", "a", "b")).rejects.toThrow(/403/);
  });
});


describe("demo connector failure recovery",()=>{
  it("rejects malformed OAuth, missing calendar access and invalid busy ranges",async()=>{
    const replies=[{}, {calendars:{primary:{busy:[]}}}, {calendars:{primary:{busy:[{start:"x",end:"y"}]}}}];
    installFetchMock(()=>({jsonBody:replies.shift()}));
    await expect(refreshAccessToken(cfg,"mock")).rejects.toThrow(/Invalid/);
    await expect(getBusyIntervals("mock","a","b",["guest@example.test"])).rejects.toThrow(/permissions/);
    await expect(getBusyIntervals("mock","a","b")).rejects.toThrow(/verified/);
  });
  it("keeps attendee conflicts, reads once more on a short rate limit and never retries writes",async()=>{
    let count=0;
    const conflict={start:"2027-03-15T09:00:00Z",end:"2027-03-15T09:30:00Z"};
    const calls=installFetchMock(()=>++count===2 ? {jsonBody:{calendars:{
      primary:{busy:[]},"guest@example.test":{busy:[conflict]}}}} : {status:429});
    expect(await getBusyIntervals("mock","a","b",["guest@example.test"])).toEqual([conflict]);
    await expect(createGmailDraft("at","a@demo.test","b@demo.test","recap","hello","signature")).rejects.toThrow(/429/);
    expect(calls).toHaveLength(3);
  });
  it("rejects header injection and incomplete draft responses",async()=>{
    const calls=installFetchMock(()=>({jsonBody:{}}));
    await expect(createGmailDraft("at","a@demo.test","b@demo.test","hello\r\nCc: c@demo.test","hi","s")).rejects.toThrow(/recipient/);
    expect(calls).toHaveLength(0);
    await expect(createGmailDraft("at","a@demo.test","b@demo.test","hello","hi","s")).rejects.toThrow(/Invalid Gmail/);
  });
  it("surfaces a timeout without replaying a calendar write",async()=>{
    const mock=vi.fn(async(_url,options)=>{
      expect(options.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException("Deadline exceeded","TimeoutError");
    });
    vi.stubGlobal("fetch",mock);
    await expect(createCalendarEvent("at",{summary:"s",description:"d",attendees:[],startTime:"a",endTime:"b"})).rejects.toThrow(/Deadline/);
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("coalesces expired-token refresh and observes disconnect and reconnect",async()=>{
    let connected=true;
    let current={expiresAt:new Date(0),accessToken:"expired",refreshToken:"rt",scope:"openid"};
    const calls=installFetchMock(()=>({jsonBody:{access_token:"fresh",expires_in:3600,token_type:"Bearer",scope:"openid"}}));
    const svc=new GoogleAccountService(cfg,{
      get:async()=>connected?current:null,
      updateAccess:async(_:string,accessToken:string,expiresAt:Date)=>{current={...current,accessToken,expiresAt};},
    } as never);
    expect(await Promise.all([svc.getAccessToken("u"),svc.getAccessToken("u")])).toEqual(["fresh","fresh"]);
    expect(calls).toHaveLength(1);
    connected=false;
    expect((await svc.status("u")).connected).toBe(false);
    await expect(svc.getAccessToken("u")).rejects.toThrow(/not connected/);
    connected=true;
    expect(await svc.getAccessToken("u")).toBe("fresh");
  });
});
