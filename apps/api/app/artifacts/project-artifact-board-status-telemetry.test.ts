import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmissionRollupCause } from "@/lib/observability/fixed-window-emission-throttle";
import {
  boardStatusFailureThrottle,
  reportBoardStatusFailure,
} from "./project-artifact-board-status-telemetry";

vi.mock("@repo/observability/log", () => ({
  log: { warn: vi.fn() },
}));

const FIRST_ORGANIZATION = "org-a";
const SECOND_ORGANIZATION = "org-b";
const PROJECT_ID = "project-a";

function rawFailure(code: string) {
  return Object.assign(new Error("optional status query failed"), {
    code: "P2010",
    meta: { code },
  });
}

describe("Board optional-status failure telemetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-07T00:00:00.000Z"));
    vi.clearAllMocks();
    boardStatusFailureThrottle.clear();
  });

  afterEach(() => {
    boardStatusFailureThrottle.clear();
    vi.useRealTimers();
  });

  it("emits once per organization and reason, then rolls up suppressed failures", () => {
    reportBoardStatusFailure(
      FIRST_ORGANIZATION,
      PROJECT_ID,
      rawFailure("57014")
    );
    reportBoardStatusFailure(
      FIRST_ORGANIZATION,
      PROJECT_ID,
      rawFailure("57014")
    );
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      "telemetry.enrichment_failed",
      expect.objectContaining({
        organizationId: FIRST_ORGANIZATION,
        reason: "57014",
        occurrences: 1,
      })
    );

    reportBoardStatusFailure(
      SECOND_ORGANIZATION,
      PROJECT_ID,
      rawFailure("57014")
    );
    reportBoardStatusFailure(
      FIRST_ORGANIZATION,
      PROJECT_ID,
      rawFailure("40001")
    );
    expect(log.warn).toHaveBeenCalledTimes(3);

    vi.setSystemTime(new Date("2026-11-07T00:01:01.000Z"));
    reportBoardStatusFailure(
      FIRST_ORGANIZATION,
      PROJECT_ID,
      rawFailure("57014")
    );
    expect(log.warn).toHaveBeenCalledTimes(5);
    expect(log.warn).toHaveBeenCalledWith(
      "telemetry.enrichment_failed",
      expect.objectContaining({
        aggregated: true,
        flushedBy: EmissionRollupCause.Expiry,
        organizationId: FIRST_ORGANIZATION,
        reason: "57014",
        occurrences: 1,
      })
    );
  });

  it("starts a fresh budget after the per-case throttle reset", () => {
    reportBoardStatusFailure(
      FIRST_ORGANIZATION,
      PROJECT_ID,
      rawFailure("57014")
    );
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("cannot turn an optional-status fallback into a reporting failure", () => {
    vi.mocked(log.warn).mockImplementationOnce(() => {
      throw new Error("logging unavailable");
    });
    expect(() =>
      reportBoardStatusFailure(
        FIRST_ORGANIZATION,
        PROJECT_ID,
        rawFailure("57014")
      )
    ).not.toThrow();
  });
});
