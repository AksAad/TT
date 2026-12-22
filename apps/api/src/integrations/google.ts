/**
 * Google OAuth + Calendar + Gmail integration (EP2/EP3).
 * Uses the OAuth 2.0 web flow with a refresh token so the user authorizes once.
 * All HTTP calls go through global fetch — no SDK dependency.
 *
 * Falls back gracefully when GOOGLE_CLIENT_ID is empty: the routes that need
 * Google simply return 503 with a recovery hint pointing to /auth/google/start.
 */

import { createHash } from "node:crypto";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";

/**
 * Least-privilege scope set. Verakis must be able to:
 *   - identify the signed-in user                 → openid email profile
 *   - create Gmail DRAFTS (never send)            → gmail.compose
 *   - create Calendar events                      → calendar.events
 *   - read busy intervals only (no event content) → calendar.freebusy
 *
 * Intentionally NOT requested: calendar.readonly / gmail.send / gmail.modify.
 * Verakis must never auto-send mail — that decision stays with the human in
 * Gmail's compose UI per CLAUDE.md "Human In The Loop".
 */
const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.freebusy",
];

export const REQUIRED_SCOPES: readonly string[] = SCOPES;

export interface GoogleTokenSet {
  accessToken: string;
  refreshToken: string;
  scope: string;
  tokenType: string;
  expiresAt: Date;
  email: string | null;
}

export interface GoogleClientConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function googleEnabled(c: GoogleClientConfig): boolean {
  return c.clientId.length > 0 && c.clientSecret.length > 0;
}

export function buildAuthUrl(c: GoogleClientConfig, state: string): string {
  const u = new URL(AUTH_URL);
  u.searchParams.set("client_id", c.clientId);
  u.searchParams.set("redirect_uri", c.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", SCOPES.join(" "));
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", state);
  return u.toString();
}

// Only reads and availability lookups are replayable. Never blindly retry a write after a timeout.
export async function googleRequest(url: string | URL, init: RequestInit, read=false): Promise<Response> {
  for (let attempt=0; ; attempt++) {
    const result = await fetch(url,{...init,signal:AbortSignal.timeout(12000)});
    if (!read || attempt || ![429,502,503,504].includes(result.status)) return result;
    const seconds=Number(result.headers?.get("retry-after") || "0.25");
    if (!Number.isFinite(seconds) || seconds>2 || seconds<0) return result;
    await result.body?.cancel();
    await new Promise(resolve=>setTimeout(resolve,Math.max(100,seconds*1000)));
  }
}

interface RawTokenResponse {
  access_token: string;
  refresh_token?: string;
  scope: string;
  token_type: string;
  expires_in: number;
  id_token?: string;
}

function parseEmailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { email?: string };
    return payload.email ?? null;
  } catch {
    return null;
  }
}

export async function exchangeCodeForTokens(c: GoogleClientConfig, code: string): Promise<GoogleTokenSet> {
  const body = new URLSearchParams({
    code,
    client_id: c.clientId,
    client_secret: c.clientSecret,
    redirect_uri: c.redirectUri,
    grant_type: "authorization_code",
  });
  const res = await googleRequest(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status} ${await res.text()}`);
  const t = (await res.json()) as RawTokenResponse;
  if (!t?.access_token || !Number.isFinite(t.expires_in) || t.expires_in <= 30)
    throw new Error("Invalid Google token response. Reconnect the account.");
  if (!t.refresh_token) {
    throw new Error("Google did not return a refresh token; re-authorize with prompt=consent");
  }
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    scope: t.scope,
    tokenType: t.token_type,
    expiresAt: new Date(Date.now() + (t.expires_in - 30) * 1000),
    email: parseEmailFromIdToken(t.id_token),
  };
}

export async function refreshAccessToken(c: GoogleClientConfig, refreshToken: string): Promise<Pick<GoogleTokenSet, "accessToken" | "expiresAt" | "scope" | "tokenType">> {
  const body = new URLSearchParams({
    client_id: c.clientId,
    client_secret: c.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  const res = await googleRequest(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`Google token refresh failed: ${res.status} ${await res.text()}`);
  const t = (await res.json()) as RawTokenResponse;
  if (!t?.access_token || !Number.isFinite(t.expires_in) || t.expires_in <= 30)
    throw new Error("Invalid Google token response. Reconnect the account.");
  return {
    accessToken: t.access_token,
    expiresAt: new Date(Date.now() + (t.expires_in - 30) * 1000),
    scope: t.scope,
    tokenType: t.token_type,
  };
}

// ---------------------------------------------------------------------------
// Gmail: create a draft (never sends — human clicks "Send" inside Gmail).
// ---------------------------------------------------------------------------

function buildRfc822(
  to: string,
  from: string,
  subject: string,
  body: string,
  signature: string,
): string {
  if ([to,from,subject].some(h=>/[\r\n]/.test(h)) ||
      ![to,from].every(e=>/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(e)) || !body.trim() || !subject.trim())
    throw new Error("A single recipient, sender, subject and message are required.");
  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
  ].join("\r\n");
  // Trailing signature is required per CLAUDE.md (AI disclosure).
  // Format is intentionally simple — Gmail's compose UI renders the bare line
  // and the user can leave or remove it as policy requires.
  return headers + "\r\n" + body + "\n\n---\n" + signature;
}

export async function createGmailDraft(
  accessToken: string,
  fromEmail: string,
  to: string,
  subject: string,
  body: string,
  signature: string,
): Promise<{ draftId: string; messageId: string; openUrl: string }> {
  const raw = Buffer.from(buildRfc822(to, fromEmail, subject, body, signature), "utf8").toString("base64url");
  const res = await googleRequest("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { raw } }),
  });
  if (!res.ok) throw new Error(`Gmail draft create failed: ${res.status} ${await res.text()}`);
  const d = (await res.json()) as { id: string; message: { id: string } };
  if (!d?.id || !d.message?.id) throw new Error("Invalid Gmail response. Check drafts before retrying.");
  return {
    draftId: d.id,
    messageId: d.message.id,
    // Gmail compose deep-link that opens the draft in the user's browser.
    openUrl: `https://mail.google.com/mail/u/0/#drafts?compose=${d.message.id}`,
  };
}

// ---------------------------------------------------------------------------
// Calendar: create an event with Meet link + attendees + agenda.
// ---------------------------------------------------------------------------

export interface CalendarEventInput {
  summary: string;
  description: string;
  startTime: string; // ISO
  endTime: string; // ISO
  attendees: string[]; // emails
  timezone?: string;
  conferenceRequest?: boolean;
  bookingKey?: string;
}

export interface CalendarEventResult {
  eventId: string;
  htmlLink: string;
  meetLink: string | null;
  startTime: string;
  endTime: string;
}

export async function createCalendarEvent(
  accessToken: string,
  input: CalendarEventInput
): Promise<CalendarEventResult> {
  const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
  url.searchParams.set("conferenceDataVersion", "1");
  url.searchParams.set("sendUpdates", "all");

  const requestId = `verakis-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const body = {
    // A stable Google event ID makes concurrent submissions collide instead of sending duplicate invitations.
    ...(input.bookingKey && { id: createHash("sha256").update(input.bookingKey).digest("hex") }),
    reminders: { useDefault: false, overrides: [{method:"popup",minutes:15}] },
    summary: input.summary,
    description: input.description,
    start: { dateTime: input.startTime, timeZone: input.timezone ?? "UTC" },
    end: { dateTime: input.endTime, timeZone: input.timezone ?? "UTC" },
    attendees: Array.from(new Set(input.attendees.map(a=>a.toLowerCase()))).map((email) => ({ email })),
    conferenceData: input.conferenceRequest === false ? undefined : {
      createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" } },
    },
  };

  const res = await googleRequest(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Calendar event create failed: ${res.status} ${await res.text()}`);
  const e = (await res.json()) as {
    id: string;
    htmlLink: string;
    hangoutLink?: string;
    conferenceData?: { entryPoints?: Array<{ entryPointType: string; uri: string }> };
    start: { dateTime: string };
    end: { dateTime: string };
  };
  if (!e?.id || !e.start?.dateTime || !e.end?.dateTime ||
      Date.parse(e.start.dateTime)!==Date.parse(input.startTime) || Date.parse(e.end.dateTime)!==Date.parse(input.endTime))
    throw new Error("Calendar returned an unexpected event. Verify the booking in Calendar.");
  const meet =
    e.hangoutLink ??
    e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ??
    null;
  return {
    eventId: e.id,
    htmlLink: e.htmlLink,
    meetLink: meet,
    startTime: e.start.dateTime,
    endTime: e.end.dateTime,
  };
}

/**
 * Free/busy query — used by EP7 bulk-schedule to keep a 30-minute minimum gap.
 * Returns busy intervals across the user's primary calendar.
 */
export async function getBusyIntervals(
  accessToken: string,
  fromIso: string,
  toIso: string,
  participants: string[] = []
): Promise<Array<{ start: string; end: string }>> {
  const ids=Array.from(new Set(["primary",...participants.map(s=>s.toLowerCase())]));
  const res = await googleRequest("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ timeMin: fromIso, timeMax: toIso, items: ids.map(id=>({id})) }),
  },true);
  if (!res.ok) throw new Error(`Calendar freeBusy failed: ${res.status} ${await res.text()}`);
  const j = await res.json() as { calendars?: Record<string,{busy?:Array<{start:string;end:string}>;errors?:unknown[]}> };
  return ids.flatMap(id=>{
    const cal=j?.calendars?.[id];
    if (!Array.isArray(cal?.busy) || cal.errors?.length || cal.busy.some(b=>!(Date.parse(b.start)<Date.parse(b.end))))
      throw new Error("Calendar availability could not be verified. Check calendar sharing permissions.");
    return cal.busy;
  });
}

// ---------------------------------------------------------------------------
// Microsoft deep-links — used when Google is not available, or when the user
// prefers their Microsoft stack. Both are 100% client-side (no API token).
// ---------------------------------------------------------------------------

export function outlookMailtoLink(
  to: string,
  subject: string,
  body: string,
  signature: string,
): string {
  const params = new URLSearchParams();
  params.set("subject", subject);
  params.set("body", body + "\n\n---\n" + signature);
  return `mailto:${to}?${params.toString().replace(/\+/g, "%20")}`;
}

export function teamsMeetingDeepLink(
  subject: string,
  startTime: string,
  endTime: string,
  attendees: string[],
  agenda: string
): string {
  const u = new URL("https://teams.microsoft.com/l/meeting/new");
  u.searchParams.set("subject", subject);
  u.searchParams.set("startTime", startTime);
  u.searchParams.set("endTime", endTime);
  if (attendees.length > 0) u.searchParams.set("attendees", attendees.join(","));
  u.searchParams.set("content", agenda);
  return u.toString();
}
