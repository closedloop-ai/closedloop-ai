import {
  SESSION_STATUS,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import {
  SESSION_DURATION_ENDED_DETAIL,
  SESSION_DURATION_RUNNING_DETAIL,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { buildSessionDetailContent } from "../detail-content";
import { DURATION_UNRECORDED_DETAIL } from "../session-detail-captions";

const STARTED_AT = new Date("2026-06-10T10:00:00.000Z");
const ENDED_AT = new Date("2026-06-10T12:30:00.000Z");
const RUNNING_FIXTURE_NOW = new Date("2026-06-10T12:30:00.000Z");
const STALE_FIXTURE_NOW = new Date(
  STARTED_AT.getTime() + (STALE_SESSION_DISPLAY_THRESHOLD_HOURS + 6) * 3_600_000
);

const REPRO_STARTED_AT = new Date("2026-07-28T14:58:31.028Z");
const REPRO_ENDED_AT = new Date("2026-07-29T22:02:53.365Z");
const inflatedCompletedSession = createAgentSessionDetailFixture({
  status: SESSION_STATUS.INACTIVE,
  startedAt: REPRO_STARTED_AT,
  endedAt: REPRO_ENDED_AT,
  lastActivityAt: new Date("2026-08-04T17:28:37.425Z"),
  updatedAt: new Date("2026-08-04T17:58:39.726Z"),
  wallClock: "170h 30m",
});

const unendedTerminalSession = createAgentSessionDetailFixture({
  status: SESSION_STATUS.INACTIVE,
  startedAt: STARTED_AT,
  endedAt: null,
  lastActivityAt: STARTED_AT,
  wallClock: null,
});

const runningSession = createAgentSessionDetailFixture({
  status: SESSION_STATUS.ACTIVE,
  startedAt: STARTED_AT,
  endedAt: null,
  lastActivityAt: STARTED_AT,
  wallClock: null,
});

const endedSession = createAgentSessionDetailFixture({
  status: SESSION_STATUS.INACTIVE,
  startedAt: STARTED_AT,
  endedAt: ENDED_AT,
  lastActivityAt: new Date("2026-06-11T09:00:00.000Z"),
  wallClock: null,
});

const staleActiveSession = createAgentSessionDetailFixture({
  status: SESSION_STATUS.ACTIVE,
  startedAt: STARTED_AT,
  endedAt: null,
  lastActivityAt: STARTED_AT,
  wallClock: null,
});

const runningWithStaleEndSession = createAgentSessionDetailFixture({
  status: SESSION_STATUS.ACTIVE,
  startedAt: STARTED_AT,
  endedAt: ENDED_AT,
  lastActivityAt: ENDED_AT,
  wallClock: null,
});

function endedMetadata(session: typeof endedSession): string | undefined {
  return buildSessionDetailContent(session).metadata.find(
    (entry) => entry.label === "Ended"
  )?.value;
}

function durationMetric(session: typeof endedSession): {
  value: string | null;
  detail?: string;
} {
  const metric = buildSessionDetailContent(session).metrics.find(
    (entry) => entry.label === "Duration"
  );
  if (!metric) {
    throw new Error("Duration metric missing from session detail content");
  }
  return metric;
}

function overview(session: typeof endedSession) {
  return buildSessionDetailContent(session).overview;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("session detail Duration — ISS-5131 wall-time rule", () => {
  it("measures a terminal session start -> endedAt, not to a later activity/sync timestamp", () => {
    expect(durationMetric(inflatedCompletedSession).value).toBe("31h 4m");
    expect(overview(inflatedCompletedSession).durationLabel).toBe("31h 4m");
    expect(durationMetric(inflatedCompletedSession).value).not.toBe("170h 30m");
  });

  it("captions each surface with the bounds its number was measured between", () => {
    vi.useFakeTimers();
    vi.setSystemTime(RUNNING_FIXTURE_NOW);
    expect(durationMetric(endedSession).detail).toBe(
      SESSION_DURATION_ENDED_DETAIL
    );
    expect(overview(endedSession).durationDetail).toBe(
      SESSION_DURATION_ENDED_DETAIL
    );
    expect(durationMetric(runningSession).detail).toBe(
      SESSION_DURATION_RUNNING_DETAIL
    );
    expect(overview(runningSession).durationDetail).toBe(
      SESSION_DURATION_RUNNING_DETAIL
    );
  });

  it("keeps timing a stored-active run now that staleness no longer folds it (ISS-10364)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(STALE_FIXTURE_NOW);
    expect(durationMetric(staleActiveSession).value).toBe("30h 0m");
    expect(durationMetric(staleActiveSession).detail).toBe(
      SESSION_DURATION_RUNNING_DETAIL
    );
    expect(overview(staleActiveSession).durationLabel).toBe("30h 0m");
    expect(overview(staleActiveSession).durationDetail).toBe(
      SESSION_DURATION_RUNNING_DETAIL
    );
  });

  it("hands MetricCard a null — not an em-dash string — for a terminal session with no end instant", () => {
    expect(durationMetric(unendedTerminalSession).value).toBeNull();
    expect(overview(unendedTerminalSession).durationLabel).toBeNull();
  });

  it("stops claiming measured bounds once the value is absent", () => {
    expect(durationMetric(unendedTerminalSession).detail).toBe(
      DURATION_UNRECORDED_DETAIL
    );
    expect(overview(unendedTerminalSession).durationDetail).toBe(
      DURATION_UNRECORDED_DETAIL
    );
  });

  it("measures a running session against now", () => {
    vi.useFakeTimers();
    vi.setSystemTime(RUNNING_FIXTURE_NOW);
    expect(durationMetric(runningSession).value).toBe("2h 30m");
    expect(overview(runningSession).durationLabel).toBe("2h 30m");
  });

  it("keeps the MetricCard and the Overview label byte-identical on every session", () => {
    for (const session of [
      inflatedCompletedSession,
      unendedTerminalSession,
      endedSession,
    ]) {
      expect(durationMetric(session).value).toBe(
        overview(session).durationLabel
      );
      expect(durationMetric(session).detail).toBe(
        overview(session).durationDetail
      );
    }
  });

  it("divides the event rate by the SAME span the Duration shows", () => {
    const stats = overview(inflatedCompletedSession);
    const eventCount = inflatedCompletedSession.events.length;
    const spanMinutes =
      (REPRO_ENDED_AT.getTime() - REPRO_STARTED_AT.getTime()) / 60_000;
    expect(stats.durationLabel).toBe("31h 4m");
    expect(stats.eventRateHint).toBe(
      `${Math.round(eventCount / spanMinutes)} events / min`
    );
  });
});

describe('session detail "Ended" metadata reconciles with the Duration window', () => {
  it("says the length was not recorded, not that the session is still running", () => {
    expect(durationMetric(unendedTerminalSession).value).toBeNull();
    expect(durationMetric(unendedTerminalSession).detail).toBe(
      DURATION_UNRECORDED_DETAIL
    );
    expect(endedMetadata(unendedTerminalSession)).not.toBe("Still running");
    expect(endedMetadata(unendedTerminalSession)).toBe("Not recorded");
  });

  it("says the session is still running even when a stale endedAt lingers", () => {
    vi.useFakeTimers();
    vi.setSystemTime(RUNNING_FIXTURE_NOW);
    expect(durationMetric(runningWithStaleEndSession).detail).toBe(
      SESSION_DURATION_RUNNING_DETAIL
    );
    expect(endedMetadata(runningWithStaleEndSession)).toBe("Still running");
  });

  it("prints the end timestamp for a session that really did end", () => {
    expect(durationMetric(endedSession).detail).toBe(
      SESSION_DURATION_ENDED_DETAIL
    );
    const value = endedMetadata(endedSession);
    expect(value).not.toBe("Still running");
    expect(value).not.toBe("Not recorded");
  });

  it("never says 'Still running' while the Duration card names measured bounds", () => {
    for (const session of [
      inflatedCompletedSession,
      unendedTerminalSession,
      runningSession,
      runningWithStaleEndSession,
      endedSession,
    ]) {
      const isRunningCaption =
        durationMetric(session).detail === SESSION_DURATION_RUNNING_DETAIL;
      expect(endedMetadata(session) === "Still running").toBe(isRunningCaption);
    }
  });
});
