import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { beforeEach, describe, expect, it, vi } from "vitest";

const logMock = vi.hoisted(() => ({
  warn: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({ log: logMock }));

const {
  ACTIVITY_TILING_STRIPPED_EVENT,
  activityTilingStrippedThrottle,
  countStrippedTilings,
  reportStrippedTilings,
  resolveActivityTilingStripPatch,
  shouldClearRecordedTilingStrip,
} = await import("./activity-tiling-strip");

const {
  EmissionRollupCause,
  FIXED_WINDOW_EMISSION_MAX_ENTRIES,
  FIXED_WINDOW_EMISSION_WINDOW_MS,
} = await import("@/lib/observability/fixed-window-emission-throttle");

const CONTEXT = {
  computeTargetId: "ct-1",
  organizationId: "org-1",
} as const;

function buildSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "sess-1",
    status: "active",
    harness: "claude",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  } as SyncedAgentSession;
}

function buildTilingRow() {
  return {
    phase: "coding",
    startMs: 0,
    endMs: 1000,
    confidence: 0.9,
    evidenceLayers: ["structural"],
    version: 7,
  };
}

describe("resolveActivityTilingStripPatch", () => {
  it("records the strip a payload declares", () => {
    expect(
      resolveActivityTilingStripPatch(
        buildSession({ activitySegmentRowsStripped: true })
      )
    ).toEqual({ activitySegmentRowsStripped: true });
  });

  it("leaves the column untouched for a payload that reports nothing", () => {
    expect(resolveActivityTilingStripPatch(buildSession())).toEqual({});
  });

  it("does not clear on a payload that merely CARRIES tiling rows", () => {
    expect(
      resolveActivityTilingStripPatch(
        buildSession({ activitySegmentRows: [buildTilingRow()] })
      )
    ).toEqual({});
  });

  it("keeps the declared strip when a payload contradicts itself", () => {
    expect(
      resolveActivityTilingStripPatch(
        buildSession({
          activitySegmentRows: [buildTilingRow()],
          activitySegmentRowsStripped: true,
        })
      )
    ).toEqual({ activitySegmentRowsStripped: true });
  });

  it("refuses a declared strip that arrives behind the watermark", () => {
    expect(
      resolveActivityTilingStripPatch(
        buildSession({ activitySegmentRowsStripped: true }),
        false
      )
    ).toEqual({});
  });
});

describe("shouldClearRecordedTilingStrip", () => {
  it("clears a recorded strip once tiling rows were actually persisted", () => {
    expect(
      shouldClearRecordedTilingStrip({
        recordedStripped: true,
        activityTilingPersisted: true,
      })
    ).toBe(true);
  });

  it("does NOT clear when the slice persisted no tiling rows", () => {
    expect(
      shouldClearRecordedTilingStrip({
        recordedStripped: true,
        activityTilingPersisted: false,
      })
    ).toBe(false);
  });

  it("writes nothing for a row that never recorded a strip", () => {
    for (const recordedStripped of [false, null, undefined]) {
      expect(
        shouldClearRecordedTilingStrip({
          recordedStripped,
          activityTilingPersisted: true,
        })
      ).toBe(false);
    }
  });
});

describe("countStrippedTilings", () => {
  const stripped = buildSession({
    externalSessionId: "stripped",
    activitySegmentRowsStripped: true,
  });
  const clean = buildSession({ externalSessionId: "clean" });

  it("counts a stripped session the batch actually persisted", () => {
    expect(countStrippedTilings([stripped, clean], ["stripped", "clean"])).toBe(
      1
    );
  });

  it("ignores a stripped session the batch did NOT persist", () => {
    expect(countStrippedTilings([stripped, clean], ["clean"])).toBe(0);
  });

  it("counts nothing for a batch that persisted nothing", () => {
    expect(countStrippedTilings([stripped], [])).toBe(0);
  });

  it("ignores a NON-FINAL chunk of a stripped session", () => {
    const nonFinal = buildSession({
      externalSessionId: "stripped",
      activitySegmentRowsStripped: true,
      chunk: { index: 0, total: 3 },
    });

    expect(countStrippedTilings([nonFinal], ["stripped"])).toBe(0);
  });

  it("counts the FINAL chunk of that same split", () => {
    const final = buildSession({
      externalSessionId: "stripped",
      activitySegmentRowsStripped: true,
      chunk: { index: 2, total: 3 },
    });

    expect(countStrippedTilings([final], ["stripped"])).toBe(1);
  });
});

describe("reportStrippedTilings", () => {
  beforeEach(() => {
    logMock.warn.mockClear();
    activityTilingStrippedThrottle.clear();
  });

  it("raises the monitored event for a batch that persisted a strip", () => {
    reportStrippedTilings(CONTEXT, 2);

    expect(logMock.warn).toHaveBeenCalledTimes(1);
    expect(logMock.warn).toHaveBeenCalledWith(ACTIVITY_TILING_STRIPPED_EVENT, {
      computeTargetId: "ct-1",
      organizationId: "org-1",
      strippedSessionCount: 2,
      occurrences: 1,
    });
  });

  it("stays silent for a batch that stripped nothing", () => {
    reportStrippedTilings(CONTEXT, 0);

    expect(logMock.warn).not.toHaveBeenCalled();
  });

  it("pins the event name the Datadog monitor keys on", () => {
    expect(ACTIVITY_TILING_STRIPPED_EVENT).toBe(
      "agent_session_activity_tiling_stripped"
    );
  });
});

describe("reportStrippedTilings emission throttle", () => {
  beforeEach(() => {
    logMock.warn.mockClear();
    activityTilingStrippedThrottle.clear();
  });

  it("emits ONCE per (org, target) window however many batches a caller drives", () => {
    for (let batch = 0; batch < 50; batch += 1) {
      reportStrippedTilings(CONTEXT, 1);
    }

    expect(logMock.warn).toHaveBeenCalledTimes(1);
  });

  it("still emits the first warning for a target that has not reported yet", () => {
    for (let batch = 0; batch < 50; batch += 1) {
      reportStrippedTilings(CONTEXT, 1);
    }
    logMock.warn.mockClear();

    reportStrippedTilings({ ...CONTEXT, computeTargetId: "ct-2" }, 3);

    expect(logMock.warn).toHaveBeenCalledTimes(1);
    expect(logMock.warn).toHaveBeenCalledWith(ACTIVITY_TILING_STRIPPED_EVENT, {
      computeTargetId: "ct-2",
      organizationId: "org-1",
      strippedSessionCount: 3,
      occurrences: 1,
    });
  });

  it("flushes the batches a closed window suppressed as one aggregate rollup", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-06-10T12:00:00.000Z"));
      for (let batch = 0; batch < 4; batch += 1) {
        reportStrippedTilings(CONTEXT, 1);
      }
      logMock.warn.mockClear();

      vi.setSystemTime(
        new Date(Date.now() + FIXED_WINDOW_EMISSION_WINDOW_MS + 1)
      );
      reportStrippedTilings(CONTEXT, 1);
    } finally {
      vi.useRealTimers();
    }

    expect(logMock.warn).toHaveBeenNthCalledWith(
      1,
      ACTIVITY_TILING_STRIPPED_EVENT,
      {
        computeTargetId: "ct-1",
        organizationId: "org-1",
        occurrences: 3,
        aggregated: true,
        flushedBy: EmissionRollupCause.Window,
      }
    );
    expect(logMock.warn).toHaveBeenNthCalledWith(
      2,
      ACTIVITY_TILING_STRIPPED_EVENT,
      {
        computeTargetId: "ct-1",
        organizationId: "org-1",
        strippedSessionCount: 1,
        occurrences: 1,
      }
    );
  });

  it("bounds its own keyspace under a flood of distinct targets", () => {
    const overshoot = 50;
    for (let index = 0; index < FIXED_WINDOW_EMISSION_MAX_ENTRIES; index += 1) {
      reportStrippedTilings({ ...CONTEXT, computeTargetId: `ct-${index}` }, 1);
    }
    logMock.warn.mockClear();

    for (let index = 0; index < overshoot; index += 1) {
      reportStrippedTilings(
        { ...CONTEXT, computeTargetId: `late-${index}` },
        1
      );
    }

    expect(activityTilingStrippedThrottle.size).toBe(
      FIXED_WINDOW_EMISSION_MAX_ENTRIES
    );
    expect(logMock.warn).toHaveBeenCalledTimes(overshoot);
  });

  it("never lets a reporting failure escape to its caller", () => {
    logMock.warn.mockImplementationOnce(() => {
      throw new Error("log sink down");
    });

    expect(() => reportStrippedTilings(CONTEXT, 1)).not.toThrow();
  });
});
