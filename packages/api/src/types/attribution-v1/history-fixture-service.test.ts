import { describe, expect, it } from "vitest";
import { Outcome } from "./constants.ts";
import { HistoryFixtureService } from "./history-fixture-service.ts";
import { HISTORY_REHEARSAL, RecoveryStatus, ReportState } from "./recovery.ts";

describe("fixture service archive recovery", () => {
  it("leaves uncertain issued work pending across takeover and proceeds with an independent gap", () => {
    const service = new HistoryFixtureService();
    service.report("old", ReportState.Partial);
    service.report("next", ReportState.Complete);
    expect(service.acquire("old", 0)).toBeUndefined();
    service.report("old", ReportState.Complete);
    const lease = service.acquire("old", 0);
    if (!lease) {
      throw new Error(
        "Expected complete inventory to establish the fixture lead"
      );
    }
    service.proveGap("first");
    expect(service.issue("first", lease, 0)).toBe(RecoveryStatus.Eligible);
    expect(service.fetch("first", lease, 1, true)).toBe(true);
    expect(service.issue("unproved", lease, 2)).toBe(RecoveryStatus.Pending);
    const expiry = HISTORY_REHEARSAL.leaseSeconds;
    expect(service.acquire("next", expiry - 1)).toBeUndefined();
    const successor = service.acquire("next", expiry);
    if (!successor) {
      throw new Error("Expected takeover exactly at expiry");
    }
    expect(service.parse("first", lease, expiry, true)).toBe(false);
    expect(service.issue("first", successor, expiry)).toBe(
      RecoveryStatus.Pending
    );
    expect(service.fetch("first", successor, expiry, true)).toBe(false);
    expect(service.parse("first", successor, expiry, true)).toBe(false);
    service.proveGap("second");
    expect(service.issue("second", successor, expiry)).toBe(
      RecoveryStatus.Eligible
    );
    expect(service.progress("first")).toMatchObject({
      fetched: true,
      parsed: false,
      adopted: false,
    });
  });

  it("defers new history while an issued authorized file finishes, and fences consent changes", () => {
    const service = new HistoryFixtureService();
    service.report("fixture", ReportState.Complete);
    service.proveGap("one");
    service.proveGap("two");
    const lease = service.acquire("fixture", 0);
    if (!lease) {
      throw new Error("Expected fixture lead");
    }
    expect(service.issue("one", lease, 0)).toBe(RecoveryStatus.Eligible);
    service.stopped = true;
    expect(service.issue("two", lease, 1)).toBe(Outcome.HistoryDeferred);
    expect(service.fetch("one", lease, 1, true)).toBe(true);
    expect(service.parse("one", lease, 2, true)).toBe(true);
    expect(service.adopt("one", lease, 3, false)).toBe(false);
    expect(service.adopt("one", lease, 3, true)).toBe(true);
    expect(service.issue("two", lease, 3)).toBe(Outcome.HistoryDeferred);
  });
});
