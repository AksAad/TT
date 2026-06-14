import { describe, expect, it } from "vitest";
import { VerakisError } from "@verakis/core";
import type { ConnectorAuthConfig } from "@verakis/core";
import { CsvConnector, parseCsv } from "./csv";
import { SalesforceConnector } from "./salesforce";
import { createBuiltinConnectors } from "./index";

const emptyConfig: ConnectorAuthConfig = { secrets: {}, settings: {} };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("parseCsv", () => {
  it("handles quoted fields with commas, escaped quotes, and newlines", () => {
    const rows = parseCsv('a,"b,1","say ""hi""","line1\nline2"\nx,y,z,w');
    expect(rows).toEqual([
      ["a", "b,1", 'say "hi"', "line1\nline2"],
      ["x", "y", "z", "w"],
    ]);
  });

  it("handles CRLF and trailing newlines", () => {
    expect(parseCsv("a,b\r\nc,d\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });
});

describe("CsvConnector", () => {
  it("stages accounts and recognized signals, returned by the next sync", async () => {
    const csv = new CsvConnector();
    await csv.connect(emptyConfig);

    const content = [
      "account_name,industry,mrr,plan_tier,sessions_30d,nps,observed_at",
      '"Acme, Inc.",Manufacturing,1200,enterprise,80,40,2026-06-01T00:00:00Z',
      "Globex,Tech,500,starter,12,-10,2026-06-01T00:00:00Z",
    ].join("\n");

    const report = csv.loadCsv(content);
    expect(report.rows).toBe(2);
    expect(report.errors).toEqual([]);

    const result = await csv.sync(null);
    expect(result.accounts).toHaveLength(2);
    expect(result.accounts[0]).toMatchObject({
      name: "Acme, Inc.",
      industry: "Manufacturing",
      mrr: 1200,
      planTier: "enterprise",
      externalIds: { csv: "Acme, Inc." },
    });
    expect(result.signals).toHaveLength(4); // sessions_30d + nps per account
    const acmeSessions = result.signals.find((s) => s.accountId === "Acme, Inc." && s.type === "sessions_30d");
    expect(acmeSessions).toMatchObject({ value: 80, source: "csv", observedAt: "2026-06-01T00:00:00Z" });

    // Staging is cleared: second sync returns nothing.
    const second = await csv.sync(null);
    expect(second.accounts).toHaveLength(0);
    expect(second.signals).toHaveLength(0);
  });

  it("reports bad rows with row numbers and never stages them", async () => {
    const csv = new CsvConnector();
    await csv.connect(emptyConfig);

    const content = ["account_name,mrr,sessions_30d", ",100,5", "Globex,not-a-number,5", "Initech,300,abc", "Valid,100,5"].join("\n");
    const report = csv.loadCsv(content);

    expect(report.rows).toBe(1);
    expect(report.errors).toContain("Row 2: account_name is required");
    expect(report.errors.some((e) => e.startsWith("Row 3: mrr"))).toBe(true);
    expect(report.errors.some((e) => e.startsWith('Row 4: signal "sessions_30d"'))).toBe(true);

    const result = await csv.sync(null);
    expect(result.accounts).toHaveLength(1);
    expect(result.accounts[0].name).toBe("Valid");
  });

  it("flags unknown columns and missing account_name header", () => {
    const csv = new CsvConnector();
    expect(csv.loadCsv("foo,bar\n1,2").errors).toEqual(['Missing required header "account_name"']);
    const report = csv.loadCsv("account_name,mystery_metric\nAcme,5");
    expect(report.errors.some((e) => e.includes('Unknown column "mystery_metric"'))).toBe(true);
    expect(report.rows).toBe(1);
  });
});

describe("BaseConnector guard rails", () => {
  it("throws integration failure when sync is called before connect", async () => {
    const csv = new CsvConnector();
    await expect(csv.sync(null)).rejects.toMatchObject({ code: "INTEGRATION_FAILURE" });
  });

  it("rejects connect with missing required secrets, naming the keys not the values", async () => {
    const sf = new SalesforceConnector();
    const validation = await sf.validate(emptyConfig);
    expect(validation.valid).toBe(false);
    expect(validation.errors).toContain("Missing required secret: instanceUrl");
    expect(validation.errors).toContain("Missing required secret: accessToken");
    await expect(sf.connect(emptyConfig)).rejects.toBeInstanceOf(VerakisError);
  });

  it("reports unhealthy before connect and healthy after", async () => {
    const csv = new CsvConnector();
    expect((await csv.healthCheck()).healthy).toBe(false);
    await csv.connect(emptyConfig);
    expect((await csv.healthCheck()).healthy).toBe(true);
  });
});

describe("SalesforceConnector", () => {
  const config: ConnectorAuthConfig = {
    secrets: { instanceUrl: "https://example.my.salesforce.com", accessToken: "token-123" },
    settings: {},
  };

  it("shapes the SOQL query URL and bearer auth, maps records, follows nextRecordsUrl", async () => {
    const calls: { url: string; auth: string | undefined }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization });
      if (calls.length === 1) {
        return jsonResponse({
          records: [{ Id: "001A", Name: "Acme", Industry: "Manufacturing", AnnualRevenue: 120000, BillingCountry: "US" }],
          done: false,
          nextRecordsUrl: "/services/data/v59.0/query/01g-next",
        });
      }
      return jsonResponse({ records: [{ Id: "001B", Name: "Globex", Industry: null, AnnualRevenue: null, BillingCountry: "DE" }], done: true });
    };

    const sf = new SalesforceConnector({ fetchImpl });
    await sf.connect(config);
    const result = await sf.sync(null);

    expect(calls[0].url).toBe(
      "https://example.my.salesforce.com/services/data/v59.0/query?q=" +
        encodeURIComponent("SELECT Id, Name, Industry, AnnualRevenue, BillingCountry FROM Account"),
    );
    expect(calls[0].auth).toBe("Bearer token-123");
    expect(calls[1].url).toBe("https://example.my.salesforce.com/services/data/v59.0/query/01g-next");

    expect(result.accounts).toEqual([
      { name: "Acme", externalIds: { salesforce: "001A" }, industry: "Manufacturing", geography: "US", mrr: 10000 },
      { name: "Globex", externalIds: { salesforce: "001B" }, industry: null, geography: "DE" },
    ]);
    expect(result.cursor).toBeNull();
    expect(result.warnings).toEqual([]);
  });

  it("preserves partial progress in warnings when a later page fails", async () => {
    let call = 0;
    const fetchImpl: typeof fetch = async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse({
          records: [{ Id: "001A", Name: "Acme" }],
          done: false,
          nextRecordsUrl: "/services/data/v59.0/query/01g-next",
        });
      }
      return new Response("server error", { status: 500, statusText: "Internal Server Error" });
    };

    const sf = new SalesforceConnector({ fetchImpl });
    await sf.connect(config);
    const result = await sf.sync(null);

    expect(result.accounts).toHaveLength(1);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("partial progress");
    expect(result.cursor).toBe("/services/data/v59.0/query/01g-next");
  });

  it("throws integration failure when nothing was synced at all", async () => {
    const fetchImpl: typeof fetch = async () => new Response("nope", { status: 401, statusText: "Unauthorized" });
    const sf = new SalesforceConnector({ fetchImpl });
    await sf.connect(config);
    await expect(sf.sync(null)).rejects.toMatchObject({ code: "INTEGRATION_FAILURE", retryable: true });
  });
});

describe("createBuiltinConnectors", () => {
  it("returns fresh instances of all five connectors", () => {
    const a = createBuiltinConnectors();
    const b = createBuiltinConnectors();
    expect(a.map((c) => c.manifest.id)).toEqual(["salesforce", "hubspot", "mixpanel", "zendesk", "csv"]);
    expect(a[0]).not.toBe(b[0]);
  });
});
