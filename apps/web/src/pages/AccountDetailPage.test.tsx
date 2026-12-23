import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ScheduledCall, Signal } from "../api/types";
import { ScheduledCallsPanel, SignalsCard } from "./AccountDetailPage";

vi.mock("../api/client", () => ({ api: {}, request: vi.fn(), ApiError: Error }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ user: { role: "cs_manager" } }) }));

const observedAt = "2026-12-12T12:00:00Z";
const base: Signal = {
  type: "feature_adoption_pct", label: "Feature Adoption", category: "product", source: "Mixpanel",
  direction: "decreases_risk", unit: "percent", value: 0.5, previousValue: 0, observedAt, previousAt: observedAt,
};

it("renders observed signals with catalog units, fractional changes, zero and new readings", () => {
  const html = renderToStaticMarkup(<SignalsCard signals={[
    base,
    { ...base, type: "dau_wau_ratio", label: "DAU/WAU", unit: "ratio", value: 0.61, previousValue: 0.607 },
    { ...base, type: "latest_csat", label: "Latest CSAT", unit: "score", value: 4.6, previousValue: 4.2 },
    { ...base, type: "days_since_qbr", label: "Days Since QBR", unit: "days", value: 0, previousValue: null },
    { ...base, type: "custom_usage", label: "custom_usage", unit: "count", category: "custom", value: 5.8 },
  ]}/>);
  for (const text of ["0.5%", "0%", "+0.5 pp", "61%", "+0.3 pp", "4.6/5", "0 days", "First reading", "Custom usage", "5.8", "Mixpanel"]) {
    expect(html).toContain(text);
  }
  expect(html).not.toContain("over 7 days");
  expect(html).not.toContain("Tickets");
  expect(renderToStaticMarkup(<SignalsCard signals={[]}/>)).toContain("No signals recorded");
});

const booking: ScheduledCall = {
  id: "one", accountId: "account", subject: "Renewal discussion", externalEventId: "event",
  provider: "google", startTime: observedAt, endTime: "2026-12-12T12:30:00Z", createdAt: observedAt,
  attendees: ["alex@example.test"], agenda: "Check usage", outreachId: null, deepLink: null,
  eventLink: "https://calendar.google.com/calendar/event?id=event", meetLink: "https://meet.google.com/abc",
};

it("renders real call details and separates prepared links from invitations", () => {
  const html = renderToStaticMarkup(<ScheduledCallsPanel loading={false} calls={[
    booking,
    { ...booking, id: "two", subject: null, provider: "teams_deeplink", agenda: "Discuss adoption",
      externalEventId: null, deepLink: "https://teams.microsoft.com/l/meeting/new", eventLink: null, meetLink: null },
    { ...booking, id: "three", meetLink: "https://meet.google.com.example.test", eventLink: "javascript:alert(1)" },
  ]}/>);
  for (const text of ["Renewal discussion","30 min","alex@example.test","Google Calendar","Discuss adoption","Link prepared","Open in Teams"]) {
    expect(html).toContain(text);
  }
  expect(html).toContain(booking.eventLink);
  expect(html).toContain(booking.meetLink);
  expect(html).not.toContain("javascript:");
  expect(html).not.toContain("meet.google.com.example.test");
  expect(html).not.toContain("teams_deeplink");
});
