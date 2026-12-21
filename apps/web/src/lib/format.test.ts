import { describe, expect, it } from "vitest";
import {
  formatNumber, formatPercent, formatConfidence,
  formatCurrency,
  formatDate,
  formatDelta,
  formatDuration,
  humanizeCron,
  relativeTime,
  riskCategory,
  riskColor,
} from "./format";

describe("riskCategory", () => {
  it("classifies green below 40", () => {
    expect(riskCategory(0)).toBe("green");
    expect(riskCategory(39)).toBe("green");
  });
  it("classifies amber from 40 to 70 inclusive", () => {
    expect(riskCategory(40)).toBe("amber");
    expect(riskCategory(55)).toBe("amber");
    expect(riskCategory(70)).toBe("amber");
  });
  it("classifies red above 70", () => {
    expect(riskCategory(71)).toBe("red");
    expect(riskCategory(100)).toBe("red");
  });
});

describe("riskColor", () => {
  it("returns the exact spec colors", () => {
    expect(riskColor("green")).toBe("#16a34a");
    expect(riskColor("amber")).toBe("#d97706");
    expect(riskColor("red")).toBe("#dc2626");
  });
});

describe("formatCurrency", () => {
  it("formats compact USD", () => {
    expect(formatCurrency(950)).toBe("$950");
    expect(formatCurrency(12_500)).toBe("$12.5K");
    expect(formatCurrency(1_200_000)).toBe("$1.2M");
    expect(formatCurrency(3_400_000_000)).toBe("$3.4B");
  });
  it("trims trailing .0", () => {
    expect(formatCurrency(1_000_000)).toBe("$1M");
    expect(formatCurrency(5_000)).toBe("$5K");
  });
  it("handles negatives and zero", () => {
    expect(formatCurrency(-2_500)).toBe("-$2.5K");
    expect(formatCurrency(0)).toBe("$0");
  });
});

describe("formatDate", () => {
  it("formats as YYYY-MM-DD", () => {
    expect(formatDate("2026-06-11T10:30:00Z")).toMatch(/^2026-06-1[01]$/);
    expect(formatDate(new Date(2026, 5, 11))).toBe("2026-06-11");
  });
  it("returns em dash for empty or invalid input", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
    expect(formatDate("not a date")).toBe("—");
  });
});

describe("relativeTime", () => {
  const now = new Date("2026-06-11T12:00:00Z");
  it("formats recent times", () => {
    expect(relativeTime("2026-06-11T11:59:50Z", now)).toBe("just now");
    expect(relativeTime("2026-06-11T11:55:00Z", now)).toBe("5m ago");
    expect(relativeTime("2026-06-11T10:00:00Z", now)).toBe("2h ago");
    expect(relativeTime("2026-06-08T12:00:00Z", now)).toBe("3d ago");
  });
  it("falls back to a date for older timestamps", () => {
    expect(relativeTime("2026-01-01T00:00:00Z", now)).toMatch(/^2026-01-01$/);
  });
});

describe("formatDelta", () => {
  it("signs positive deltas and passes negatives through", () => {
    expect(formatDelta(12)).toBe("+12");
    expect(formatDelta(-5)).toBe("-5");
    expect(formatDelta(0)).toBe("0");
    expect(formatDelta(null)).toBe("—");
  });
});

describe("formatDuration", () => {
  it("formats ms, seconds, and minutes", () => {
    expect(formatDuration(450)).toBe("450ms");
    expect(formatDuration(1200)).toBe("1.2s");
    expect(formatDuration(125_000)).toBe("2m 05s");
    expect(formatDuration(null)).toBe("—");
  });
});

describe("formatConfidence", () => {
  it("handles 0-1 and 0-100 scales", () => {
    expect(formatConfidence(0.91)).toBe("91%");
    expect(formatConfidence(91)).toBe("91%");
    expect(formatConfidence(null)).toBe("—");
  });
});

describe("humanizeCron", () => {
  it("humanizes common daily and weekly schedules", () => {
    expect(humanizeCron("0 7 * * *")).toBe("Daily at 07:00");
    expect(humanizeCron("30 9 * * 1")).toBe("Weekly on Mon at 09:30");
    expect(humanizeCron("*/15 * * * *")).toBe("Every 15 minutes");
    expect(humanizeCron(null)).toBe("Event-driven");
  });
});


it("formats measurements at display boundaries", () => {
  expect([21.949123,21949,1250000,NaN].map(formatNumber)).toEqual(["21.9","21.9K","1.25M","—"]);
  expect(formatPercent(.834728)).toBe("83.5%");
  expect(formatDuration(119999)).toBe("2m 00s");
});
