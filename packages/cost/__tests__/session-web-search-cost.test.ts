import { describe, expect, it } from "vitest";
import { WEB_SEARCH_COST_PER_REQUEST_USD } from "../src/harness-cost-parity";
import {
  MAX_SESSION_ESTIMATED_COST_USD,
  MAX_SESSION_WEB_SEARCH_REQUESTS,
  SESSION_WEB_SEARCH_REQUESTS_JSON_PATH,
  sessionWebSearchCostUsd,
  sessionWebSearchRequests,
} from "../src/session-web-search-cost";

const withCount = (web_search_requests: unknown) => ({
  usageExtras: { web_search_requests },
});

describe("sessionWebSearchRequests", () => {
  it("reads the count the collector persists", () => {
    expect(sessionWebSearchRequests(withCount(3))).toBe(3);
  });

  it("reports 0 for metadata that never recorded a web search", () => {
    expect(sessionWebSearchRequests({ usageExtras: {} })).toBe(0);
    expect(sessionWebSearchRequests({})).toBe(0);
    expect(sessionWebSearchRequests(undefined)).toBe(0);
    expect(sessionWebSearchRequests(null)).toBe(0);
    expect(sessionWebSearchRequests("usageExtras")).toBe(0);
    expect(sessionWebSearchRequests([{ usageExtras: { x: 1 } }])).toBe(0);
  });

  it("clamps exactly where the SQL twin clamps", () => {
    expect(sessionWebSearchRequests(withCount(-5))).toBe(0);
    expect(sessionWebSearchRequests(withCount(-0.4))).toBe(0);
    expect(sessionWebSearchRequests(withCount(2.9))).toBe(2);
  });

  it("coerces like SQLite's CAST, not like Number() (review: whitlockk)", () => {
    expect(sessionWebSearchRequests(withCount("2e3"))).toBe(2);
    expect(sessionWebSearchRequests(withCount([3]))).toBe(0);
    expect(sessionWebSearchRequests(withCount({ count: 3 }))).toBe(0);
    expect(sessionWebSearchRequests(withCount("12abc"))).toBe(12);
    expect(sessionWebSearchRequests(withCount("  7  "))).toBe(7);
    expect(sessionWebSearchRequests(withCount("-4"))).toBe(0);
  });

  it("refuses a count too large to price instead of overflowing the column", () => {
    expect(sessionWebSearchRequests(withCount(10_000_000_000))).toBe(0);
    expect(
      sessionWebSearchRequests(withCount(MAX_SESSION_WEB_SEARCH_REQUESTS + 1))
    ).toBe(0);
    expect(sessionWebSearchRequests(withCount(Number.MAX_SAFE_INTEGER))).toBe(
      0
    );
    expect(sessionWebSearchRequests(withCount("99999999999999"))).toBe(0);
    expect(
      sessionWebSearchRequests(withCount(MAX_SESSION_WEB_SEARCH_REQUESTS))
    ).toBe(MAX_SESSION_WEB_SEARCH_REQUESTS);
  });

  it("bounds the count at what the destination column can actually store", () => {
    expect(
      MAX_SESSION_WEB_SEARCH_REQUESTS * WEB_SEARCH_COST_PER_REQUEST_USD
    ).toBeLessThanOrEqual(MAX_SESSION_ESTIMATED_COST_USD);
    expect(
      (MAX_SESSION_WEB_SEARCH_REQUESTS + 1) * WEB_SEARCH_COST_PER_REQUEST_USD
    ).toBeGreaterThan(MAX_SESSION_ESTIMATED_COST_USD);
  });

  it("never yields a non-number a cost sum could inherit", () => {
    expect(sessionWebSearchRequests(withCount("not-a-number"))).toBe(0);
    expect(sessionWebSearchRequests(withCount(Number.NaN))).toBe(0);
    expect(sessionWebSearchRequests(withCount(Number.POSITIVE_INFINITY))).toBe(
      0
    );
    expect(sessionWebSearchRequests(withCount({}))).toBe(0);
  });

  it("casts a boolean count the way SQLite's JSON true/false arrive", () => {
    expect(sessionWebSearchRequests(withCount(true))).toBe(1);
    expect(sessionWebSearchRequests(withCount(false))).toBe(0);
  });
});

describe("sessionWebSearchCostUsd", () => {
  it("prices the count at the shared per-request rate", () => {
    expect(sessionWebSearchCostUsd(withCount(3))).toBeCloseTo(
      3 * WEB_SEARCH_COST_PER_REQUEST_USD,
      12
    );
  });

  it("charges a session that never searched nothing at all", () => {
    expect(sessionWebSearchCostUsd({})).toBe(0);
  });
});

describe("SESSION_WEB_SEARCH_REQUESTS_JSON_PATH", () => {
  it("is the path the desktop SQL fragment interpolates", () => {
    expect(SESSION_WEB_SEARCH_REQUESTS_JSON_PATH).toBe(
      "$.usageExtras.web_search_requests"
    );
  });
});
