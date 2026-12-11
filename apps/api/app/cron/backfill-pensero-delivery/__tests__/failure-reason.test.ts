import { PenseroDeliveryRequestError } from "@repo/pensero/delivery-client";
import { describe, expect, it } from "vitest";
import {
  buildDegradedAlertMessage,
  type FailedUnit,
  FailureSummaryScope,
  formatFailureSummary,
  sanitizeFailureReason,
  summarizeFailureReasons,
} from "../failure-reason";

const NOT_FOUND =
  "Pensero delivery request failed: 404 (endpoint=/v1/delivery basePathSegments=0)";
const TIMEOUT = "The operation was aborted due to timeout";
const ORG_A = "org-aaaa";
const ORG_B = "org-bbbb";

function failed(
  organizationId: string,
  reason: string,
  count = 1
): FailedUnit[] {
  return Array.from({ length: count }, () => ({ organizationId, reason }));
}

describe("summarizeFailureReasons", () => {
  it("returns null when no day failed", () => {
    expect(summarizeFailureReasons([])).toBeNull();
  });

  it("names the reason all eight failed days shared", () => {
    const summary = summarizeFailureReasons(failed(ORG_A, NOT_FOUND, 8));

    expect(summary).toEqual({
      reason: NOT_FOUND,
      count: 8,
      distinctReasons: 1,
      organizationIds: [ORG_A],
      organizationsOmitted: 0,
    });
  });

  it("picks the MOST COMMON reason and still reports how many others there were", () => {
    const summary = summarizeFailureReasons([
      ...failed(ORG_A, TIMEOUT),
      ...failed(ORG_A, NOT_FOUND, 2),
      ...failed(ORG_A, "fetch failed"),
    ]);

    expect(summary?.reason).toBe(NOT_FOUND);
    expect(summary?.count).toBe(2);
    expect(summary?.distinctReasons).toBe(3);
  });

  it("breaks a tie deterministically so one incident reads as one incident", () => {
    const first = summarizeFailureReasons([
      ...failed(ORG_A, TIMEOUT),
      ...failed(ORG_A, NOT_FOUND),
    ]);
    const reversed = summarizeFailureReasons([
      ...failed(ORG_A, NOT_FOUND),
      ...failed(ORG_A, TIMEOUT),
    ]);

    expect(first?.reason).toBe(reversed?.reason);
    expect(first?.count).toBe(1);
  });

  it("counts DISTINCT reasons before sanitizing, so a redaction cannot merge two", () => {
    const summary = summarizeFailureReasons([
      ...failed(ORG_A, "GET /api/v1/delivery?start_date=2026-08-01 failed"),
      ...failed(ORG_A, "GET /api/v1/delivery?start_date=2026-08-02 failed"),
    ]);

    expect(summary?.distinctReasons).toBe(2);
  });
});

describe("the dominant failure names its own subject", () => {
  it("names the organization whose days carried the dominant reason", () => {
    const summary = summarizeFailureReasons(failed(ORG_A, NOT_FOUND, 11));

    expect(summary?.organizationIds).toEqual([ORG_A]);
  });

  it("names only the organizations that carried the DOMINANT reason", () => {
    const summary = summarizeFailureReasons([
      ...failed(ORG_A, NOT_FOUND, 3),
      ...failed(ORG_B, TIMEOUT, 1),
    ]);

    expect(summary?.reason).toBe(NOT_FOUND);
    expect(summary?.organizationIds).toEqual([ORG_A]);
    expect(summary?.organizationIds).not.toContain(ORG_B);
  });

  it("names every organization sharing one cause, deduplicated and ordered", () => {
    const summary = summarizeFailureReasons([
      ...failed(ORG_B, NOT_FOUND, 2),
      ...failed(ORG_A, NOT_FOUND, 2),
    ]);

    expect(summary?.organizationIds).toEqual([ORG_A, ORG_B]);
    expect(summary?.count).toBe(4);
  });

  it("caps the named list and COUNTS the rest instead of truncating silently", () => {
    const summary = summarizeFailureReasons(
      Array.from({ length: 8 }, (_, index) => ({
        organizationId: `org-${index}`,
        reason: NOT_FOUND,
      }))
    );

    expect(summary?.organizationIds).toHaveLength(5);
    expect(summary?.organizationsOmitted).toBe(3);
  });
});

describe("sanitizeFailureReason", () => {
  it("KEEPS the path — the positive control for every removal below", () => {
    expect(sanitizeFailureReason(NOT_FOUND)).toBe(NOT_FOUND);
    expect(sanitizeFailureReason("GET /api/v1/delivery?x=1 failed")).toContain(
      "/api/v1/delivery"
    );
  });

  it("replaces an ABSOLUTE URL whole — host and base path, not just the query", () => {
    const sanitized = sanitizeFailureReason(
      "GET https://tenant.example/private/customer-42/v1/delivery?start_date=2026-08-01&team_identifiers=Engineering failed"
    );

    for (const forbidden of [
      "tenant.example",
      "customer-42",
      "private",
      "team_identifiers",
      "start_date",
      "Engineering",
    ]) {
      expect(sanitized).not.toContain(forbidden);
    }
    expect(sanitized).toBe("GET [redacted-url] failed");
  });

  it("drops the query from a root-relative target but keeps its path", () => {
    expect(
      sanitizeFailureReason("GET /v1/delivery?start_date=2026-08-01 failed")
    ).toBe("GET /v1/delivery failed");
  });

  it("scrubs credential-shaped text and email addresses", () => {
    const sanitized = sanitizeFailureReason(
      "rejected for ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa on behalf of person@example.com"
    );

    expect(sanitized).not.toContain("ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(sanitized).not.toContain("person@example.com");
    expect(sanitized).toContain("rejected for");
  });

  it("caps a pathological upstream message instead of filling the channel", () => {
    const sanitized = sanitizeFailureReason("x".repeat(5000));

    expect(sanitized.length).toBeLessThan(250);
    expect(sanitized.endsWith("…")).toBe(true);
  });

  it("adds no truncation marker to a reason that fits", () => {
    expect(sanitizeFailureReason("fetch failed")).toBe("fetch failed");
  });

  it("passes the doubled-path remedy through whole", () => {
    const reason = new PenseroDeliveryRequestError(404, 3, true).message;

    const sanitized = sanitizeFailureReason(reason);

    expect(sanitized).toBe(reason);
    expect(sanitized).toContain("already ends in /v1/delivery");
    expect(sanitized.endsWith("…")).toBe(false);
  });
});

describe("formatFailureSummary", () => {
  it("renders the reason, both counts, and the subject in the alert's key=value shape", () => {
    expect(
      formatFailureSummary(
        {
          reason: NOT_FOUND,
          count: 8,
          distinctReasons: 1,
          organizationIds: [ORG_A],
          organizationsOmitted: 0,
        },
        FailureSummaryScope.Day
      )
    ).toBe(
      `dominantFailure="${NOT_FOUND}" dominantFailureDays=8 distinctFailureReasons=1 dominantFailureOrgIds="${ORG_A}"`
    );
  });

  it("labels an ORGANIZATION-scoped count as organizations, not days", () => {
    const formatted = formatFailureSummary(
      {
        reason: NOT_FOUND,
        count: 7,
        distinctReasons: 1,
        organizationIds: [ORG_A],
        organizationsOmitted: 0,
      },
      FailureSummaryScope.Organization
    );

    expect(formatted).toContain("dominantFailureOrgs=7");
    expect(formatted).not.toContain("dominantFailureDays");
  });

  it("keeps the id list under a DIFFERENT key from the organization COUNT", () => {
    const formatted = formatFailureSummary(
      {
        reason: NOT_FOUND,
        count: 7,
        distinctReasons: 1,
        organizationIds: [ORG_A, ORG_B],
        organizationsOmitted: 0,
      },
      FailureSummaryScope.Organization
    );

    expect(formatted).toContain(`dominantFailureOrgIds="${ORG_A},${ORG_B}"`);
    expect(formatted).toContain("dominantFailureOrgs=7");
  });

  it("reports the omitted remainder only when there IS one", () => {
    const capped = formatFailureSummary(
      {
        reason: NOT_FOUND,
        count: 8,
        distinctReasons: 1,
        organizationIds: [ORG_A],
        organizationsOmitted: 3,
      },
      FailureSummaryScope.Day
    );
    const complete = formatFailureSummary(
      {
        reason: NOT_FOUND,
        count: 8,
        distinctReasons: 1,
        organizationIds: [ORG_A],
        organizationsOmitted: 0,
      },
      FailureSummaryScope.Day
    );

    expect(capped).toContain("dominantFailureOrgIdsOmitted=3");
    expect(complete).not.toContain("dominantFailureOrgIdsOmitted");
  });
});

describe("buildDegradedAlertMessage", () => {
  it("appends the cause when failed days had one", () => {
    expect(
      buildDegradedAlertMessage(
        {
          reason: NOT_FOUND,
          count: 8,
          distinctReasons: 1,
          organizationIds: [ORG_A],
          organizationsOmitted: 0,
        },
        "days=8 daysFailed=8"
      )
    ).toBe(
      `Pensero delivery backfill ran degraded: days=8 daysFailed=8 dominantFailure="${NOT_FOUND}" dominantFailureDays=8 distinctFailureReasons=1 dominantFailureOrgIds="${ORG_A}"`
    );
  });

  it("says nothing about a cause when no day failed", () => {
    expect(buildDegradedAlertMessage(null, "days=8 daysFailed=0")).toBe(
      "Pensero delivery backfill ran degraded: days=8 daysFailed=0"
    );
  });
});
