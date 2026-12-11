import {
  SESSION_STATUS,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import { resolveSessionDetailDisplayStatus } from "../session-detail-display-status";

const NOW = new Date("2026-06-10T12:00:00.000Z");
const HOUR_MS = 3_600_000;
const SOME_INSTANT = new Date(NOW.getTime() - 2 * HOUR_MS);
const SILENT_PAST_CUTOFF = new Date(
  NOW.getTime() - (STALE_SESSION_DISPLAY_THRESHOLD_HOURS + 6) * HOUR_MS
);

describe("resolveSessionDetailDisplayStatus", () => {
  it("folds a recognized lifecycle status to itself, regardless of timestamps", () => {
    for (const status of [
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ERROR,
    ]) {
      expect(
        resolveSessionDetailDisplayStatus({
          awaitingInputSince: SOME_INSTANT,
          endedAt: SOME_INSTANT,
          lastActivityAt: SOME_INSTANT,
          now: NOW,
          startedAt: SOME_INSTANT,
          status,
        })
      ).toBe(status);
    }
  });

  it("ISS-10364: folds a retired or unrecognized spelling to Active, the same fail-open every other unmodelled status takes", () => {
    for (const status of ["waiting", "stale", "unknown", "quiesced"]) {
      expect(
        resolveSessionDetailDisplayStatus({
          awaitingInputSince: null,
          endedAt: null,
          lastActivityAt: SOME_INSTANT,
          now: NOW,
          startedAt: SOME_INSTANT,
          status,
        })
      ).toBe(SESSION_STATUS.ACTIVE);
    }
  });

  it("ISS-10364: awaitingInputSince and endedAt no longer influence the chip at all", () => {
    expect(
      resolveSessionDetailDisplayStatus({
        awaitingInputSince: SOME_INSTANT,
        endedAt: new Date("not-a-date"),
        lastActivityAt: SOME_INSTANT,
        now: NOW,
        startedAt: SOME_INSTANT,
        status: SESSION_STATUS.ACTIVE,
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("ISS-10364: the injected clock no longer changes the fold — the same inputs resolve identically before and after the old cutoff", () => {
    const input = {
      awaitingInputSince: null,
      endedAt: null,
      lastActivityAt: SILENT_PAST_CUTOFF,
      startedAt: SILENT_PAST_CUTOFF,
      status: SESSION_STATUS.ACTIVE,
    };
    expect(resolveSessionDetailDisplayStatus({ ...input, now: NOW })).toBe(
      SESSION_STATUS.ACTIVE
    );
    expect(
      resolveSessionDetailDisplayStatus({
        ...input,
        now: new Date(NOW.getTime() + 2 * HOUR_MS),
      })
    ).toBe(SESSION_STATUS.ACTIVE);
  });
});
