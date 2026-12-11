import type {
  ActivityBucket,
  SyncedActivitySegmentRow,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { createActivityBuckets } from "@repo/app/agents/lib/__tests__/session-timeline-geometry-fixtures";
import { describe, expect, it } from "vitest";
import {
  alignBucketRowsToTranscript,
  buildTraceRowInstants,
  getLimitDotPercent,
  getWindowPercent,
} from "../timeline-geometry";
import {
  resolveSessionTimelineWindow,
  type SessionTimelineWindowSource,
} from "../timeline-window-bounds";

const STARTED_AT = "2026-06-10T09:00:00.000Z";
const STALE_ENDED_AT = "2026-06-10T10:00:00.000Z";
const LAST_ACTIVITY_AT = "2026-06-10T13:00:00.000Z";
const FIRST_ROW_AT = "2026-06-10T09:30:00.000Z";
const LAST_ROW_AT = "2026-06-10T12:30:00.000Z";
const POST_END_ROW_AT = "2026-06-10T11:00:00.000Z";
const SYNC_BUMP_AT = "2026-06-10T18:00:00.000Z";

const ACTOR = {
  color: "var(--primary)",
  harness: "codex",
  human: null,
  name: "gpt-5.5",
  sessionId: "session-timeline-window",
};

describe("buildTraceRowInstants", () => {
  const subSessionAt = "2026-06-10T09:04:00.000Z";
  const subSessionRow = 900;
  const transcript: TurnItem[] = [
    promptRow(0, "2026-06-10T09:00:00.000Z"),
    subagentRow(subSessionRow, subSessionAt),
    promptRow(1, "2026-06-10T09:08:00.000Z"),
  ];

  it("answers a sub-session's out-of-order row with its own early instant", () => {
    const instants = buildTraceRowInstants(transcript);

    expect(instants.get(subSessionRow)).toBe(Date.parse(subSessionAt));
    expect(instants.get(subSessionRow)).toBeLessThan(
      instants.get(1) ?? Number.NaN
    );
  });

  it("omits a row whose timestamp does not parse rather than inventing one", () => {
    const instants = buildTraceRowInstants([
      ...transcript,
      untimedPromptRow(2),
    ]);

    expect(instants.has(2)).toBe(false);
    expect(instants.size).toBe(3);
  });
});

function untimedPromptRow(row: number): TurnItem {
  return {
    _row: row,
    actor: ACTOR,
    cum: 0,
    t: "not-a-date",
    text: `turn ${row}`,
    tMs: Number.NaN,
    type: "prompt",
  };
}

function subagentRow(row: number, at: string): TurnItem {
  return {
    _row: row,
    actor: ACTOR,
    body: [],
    cost: null,
    cum: 0,
    duration: null,
    model: null,
    status: "completed",
    sub: "review",
    subagentType: "review",
    t: at,
    tMs: Date.parse(at),
    tokens: null,
    type: "subagent",
  };
}

function promptRow(row: number, at: string): TurnItem {
  return {
    _row: row,
    actor: ACTOR,
    cum: 0,
    t: at,
    tMs: Date.parse(at),
    text: `turn ${row}`,
    type: "prompt",
  };
}

function staleEndedSource(
  overrides: Partial<SessionTimelineWindowSource> = {}
): SessionTimelineWindowSource {
  return {
    endedAt: STALE_ENDED_AT,
    lastActivityAt: LAST_ACTIVITY_AT,
    startedAt: STARTED_AT,
    turnItems: [
      promptRow(0, FIRST_ROW_AT),
      promptRow(1, POST_END_ROW_AT),
      promptRow(2, LAST_ROW_AT),
    ],
    updatedAt: LAST_ACTIVITY_AT,
    ...overrides,
  };
}

function bucketsOf(count: number): ActivityBucket[] {
  return Array.from({ length: count }, (_, index) => ({
    byModel: {},
    cCache: 0,
    cIn: 0,
    cOut: 0,
    key: `b-${index}`,
    label: `${index}`,
    tl0: 999,
    toolStart: 0,
    total: 1,
  }));
}

function tiling(startAt: string, endAt: string): SyncedActivitySegmentRow[] {
  return [
    {
      confidence: 0.9,
      endMs: Date.parse(endAt),
      evidenceLayers: ["structural"],
      phase: "implement",
      startMs: Date.parse(startAt),
      version: 1,
    },
  ];
}

describe("resolveSessionTimelineWindow (ISS-4833)", () => {
  it("anchors both ends to the plotted rows, so a sweeper-stamped endedAt cannot inflate the window", () => {
    const window = resolveSessionTimelineWindow(staleEndedSource());

    expect(window).toEqual({
      startMs: Date.parse(FIRST_ROW_AT),
      endMs: Date.parse(LAST_ROW_AT),
    });
  });

  it("reaches past a stale endedAt to cover rows dated after it (ISS-4821)", () => {
    const window = resolveSessionTimelineWindow(staleEndedSource());

    expect(window?.endMs).toBeGreaterThan(Date.parse(STALE_ENDED_AT));
  });

  it("unions the Activity-phases tiling bounds so the axis reconciles with the phases caption", () => {
    const window = resolveSessionTimelineWindow(
      staleEndedSource({
        activitySegmentRows: tiling(STARTED_AT, LAST_ACTIVITY_AT),
      })
    );

    expect(window).toEqual({
      startMs: Date.parse(STARTED_AT),
      endMs: Date.parse(LAST_ACTIVITY_AT),
    });
  });

  it("keeps the axis on the full run when the event read was truncated", () => {
    const window = resolveSessionTimelineWindow(
      staleEndedSource({ eventsTruncated: true })
    );

    expect(window?.endMs).toBe(Date.parse(LAST_ACTIVITY_AT));
  });

  it("still ends at the last plotted row when the read was NOT truncated", () => {
    const window = resolveSessionTimelineWindow(staleEndedSource());

    expect(window?.endMs).toBe(Date.parse(LAST_ROW_AT));
  });

  it("does not extend a truncated axis to the sync-bump timestamp", () => {
    const window = resolveSessionTimelineWindow({
      ...staleEndedSource({ eventsTruncated: true }),
      endedAt: null,
      lastActivityAt: null,
      updatedAt: SYNC_BUMP_AT,
    });

    expect(window?.endMs).toBe(Date.parse(LAST_ROW_AT));
  });

  it("ignores a malformed tiling row rather than letting it widen the window", () => {
    const window = resolveSessionTimelineWindow(
      staleEndedSource({
        activitySegmentRows: [
          {
            confidence: 0.9,
            endMs: Number.NaN,
            evidenceLayers: [],
            phase: "implement",
            startMs: Number.NaN,
            version: 1,
          },
        ],
      })
    );

    expect(window).toEqual({
      startMs: Date.parse(FIRST_ROW_AT),
      endMs: Date.parse(LAST_ROW_AT),
    });
  });

  it("degrades to the lifecycle anchors when nothing is plotted (pre-backfill / version-skewed detail)", () => {
    const window = resolveSessionTimelineWindow({
      endedAt: LAST_ACTIVITY_AT,
      lastActivityAt: STARTED_AT,
      startedAt: STARTED_AT,
      turnItems: [],
      updatedAt: LAST_ACTIVITY_AT,
    });

    expect(window).toEqual({
      startMs: Date.parse(STARTED_AT),
      endMs: Date.parse(LAST_ACTIVITY_AT),
    });
  });

  it("returns null when no bound is usable at all", () => {
    expect(
      resolveSessionTimelineWindow({
        endedAt: null,
        lastActivityAt: null,
        startedAt: null,
        turnItems: [],
        updatedAt: null,
      })
    ).toBeNull();
  });

  it("returns null rather than repairing an inverted window", () => {
    expect(
      resolveSessionTimelineWindow({
        endedAt: STARTED_AT,
        lastActivityAt: null,
        startedAt: LAST_ACTIVITY_AT,
        turnItems: [],
        updatedAt: null,
      })
    ).toBeNull();
  });
});

describe("getLimitDotPercent (ISS-4821)", () => {
  const session = staleEndedSource();

  it("places an event dated after a stale endedAt at its true fraction", () => {
    const window = resolveSessionTimelineWindow(staleEndedSource());

    expect(getLimitDotPercent(window, session, POST_END_ROW_AT, 1)).toBeCloseTo(
      50,
      5
    );
  });

  it("clamped that same event to the right edge on the prior window — the reported bug", () => {
    expect(
      getLimitDotPercent(
        priorWindow(staleEndedSource()),
        session,
        POST_END_ROW_AT,
        1
      )
    ).toBe(100);
  });

  it("falls back to the transcript-row ordinal when the window is unusable", () => {
    expect(getLimitDotPercent(null, session, POST_END_ROW_AT, 2)).toBe(100);
  });
});

describe("alignBucketRowsToTranscript (ISS-4821)", () => {
  it("spreads post-endedAt rows across the buckets instead of collapsing them into the last one", () => {
    const session = staleEndedSource();
    const window = resolveSessionTimelineWindow(staleEndedSource());

    const aligned = alignBucketRowsToTranscript(
      createActivityBuckets(4),
      session,
      window
    );

    expect(aligned.map((bucket) => bucket.tl0)).toEqual([0, 0, 1, 2]);
  });

  it("is a no-op when the window is unusable", () => {
    const session = staleEndedSource();
    const buckets = idleBucketsOf(2);

    expect(alignBucketRowsToTranscript(buckets, session, null)).toBe(buckets);
  });
});

describe("alignBucketRowsToTranscript per-slice anchoring (FEA-3412 / FEA-3586)", () => {
  it("anchors each bar to the earliest row in its OWN slice", () => {
    const session = minuteSlicedSource();
    const window = resolveSessionTimelineWindow(session);

    const aligned = alignBucketRowsToTranscript(bucketsOf(3), session, window);

    expect(aligned.map((bucket) => bucket.tl0)).toEqual([0, 1, 2]);
  });

  it("buckets over the real activity span when endedAt overshoots it", () => {
    const session = minuteSlicedSource({
      endedAt: "2026-06-10T12:44:00.000Z",
      lastActivityAt: "2026-06-10T12:44:00.000Z",
      updatedAt: "2026-06-10T12:44:00.000Z",
    });
    const window = resolveSessionTimelineWindow(session);

    const aligned = alignBucketRowsToTranscript(bucketsOf(3), session, window);

    expect(aligned.map((bucket) => bucket.tl0)).toEqual([0, 1, 2]);
  });

  it("still repairs a zero-duration session rather than leaving the raw index", () => {
    const instant = "2026-06-10T12:01:00.000Z";
    const session = minuteSlicedSource({
      endedAt: instant,
      lastActivityAt: instant,
      startedAt: instant,
      turnItems: [promptRow(0, instant)],
      updatedAt: instant,
    });
    const window = resolveSessionTimelineWindow(session);

    const aligned = alignBucketRowsToTranscript(bucketsOf(3), session, window);

    expect(aligned.map((bucket) => bucket.tl0)).toEqual([0, 0, 0]);
  });
});

describe("alignBucketRowsToTranscript unrepairable buckets (ISS-5124)", () => {
  it("demotes an unrepaired jump target instead of passing the raw sync index through, when the window is unusable", () => {
    const aligned = alignBucketRowsToTranscript(
      bucketsOf(3),
      staleEndedSource(),
      null
    );

    expect(aligned.map((bucket) => bucket.tl0)).toEqual([null, null, null]);
  });

  it("demotes an unrepaired jump target when the transcript carries no timed rows", () => {
    const window = resolveSessionTimelineWindow(staleEndedSource());
    const untimed: SessionTimelineWindowSource = { turnItems: [] };

    const aligned = alignBucketRowsToTranscript(
      bucketsOf(3),
      untimed,
      window ?? null
    );

    expect(aligned.map((bucket) => bucket.tl0)).toEqual([null, null, null]);
  });

  it("preserves every non-jump field while demoting", () => {
    const [demoted] = alignBucketRowsToTranscript(
      bucketsOf(1),
      staleEndedSource(),
      null
    );

    expect(demoted).toMatchObject({ key: "b-0", label: "0", total: 1 });
  });
});

describe("resolveSessionTimelineWindow phase-tiling bounds (ISS-5137)", () => {
  function idleRow(startAt: string, endAt: string): SyncedActivitySegmentRow {
    return {
      confidence: 0,
      endMs: Date.parse(endAt),
      evidenceLayers: [],
      phase: "idle",
      startMs: Date.parse(startAt),
      version: 1,
    };
  }

  function activeRow(startAt: string, endAt: string): SyncedActivitySegmentRow {
    return {
      confidence: 0.9,
      endMs: Date.parse(endAt),
      evidenceLayers: ["structural"],
      phase: "implement",
      startMs: Date.parse(startAt),
      version: 1,
    };
  }

  it("covers the tiling's idle tail, because the caption beneath the axis measures it too", () => {
    const window = resolveSessionTimelineWindow(
      staleEndedSource({
        activitySegmentRows: [
          activeRow(FIRST_ROW_AT, LAST_ROW_AT),
          idleRow(LAST_ROW_AT, LAST_ACTIVITY_AT),
        ],
        endedAt: LAST_ACTIVITY_AT,
      })
    );

    expect(window?.endMs).toBe(Date.parse(LAST_ACTIVITY_AT));
  });

  it("covers the tiling's leading idle gap for the same reason", () => {
    const window = resolveSessionTimelineWindow(
      staleEndedSource({
        activitySegmentRows: [
          idleRow(STARTED_AT, FIRST_ROW_AT),
          activeRow(FIRST_ROW_AT, LAST_ROW_AT),
        ],
      })
    );

    expect(window?.startMs).toBe(Date.parse(STARTED_AT));
  });

  it("still keeps a swept endedAt out of the window when the session has NO tiling", () => {
    const window = resolveSessionTimelineWindow(
      staleEndedSource({
        activitySegmentRows: undefined,
        endedAt: LAST_ACTIVITY_AT,
      })
    );

    expect(window?.endMs).toBe(Date.parse(LAST_ROW_AT));
  });

  it("still unions an UNATTRIBUTED but observed phase span, which is not idle", () => {
    const window = resolveSessionTimelineWindow(
      staleEndedSource({
        activitySegmentRows: [
          {
            confidence: 0,
            endMs: Date.parse(LAST_ACTIVITY_AT),
            evidenceLayers: [],
            phase: "other",
            startMs: Date.parse(LAST_ROW_AT),
            version: 1,
          },
        ],
      })
    );

    expect(window?.endMs).toBe(Date.parse(LAST_ACTIVITY_AT));
  });

  it("covers transcript rows past the tiling's own span", () => {
    const window = resolveSessionTimelineWindow(
      staleEndedSource({
        activitySegmentRows: [activeRow(FIRST_ROW_AT, POST_END_ROW_AT)],
      })
    );

    expect(window?.endMs).toBe(Date.parse(LAST_ROW_AT));
    expect(window?.endMs).toBeGreaterThan(Date.parse(POST_END_ROW_AT));
  });
});

describe("resolveSessionTimelineWindow swept-tiling geometry cost (ISS-5137)", () => {
  const SWEPT_SPAN_END_MS = Date.parse(LAST_ACTIVITY_AT) + 1;

  function sweptSource(): SessionTimelineWindowSource {
    return staleEndedSource({
      activitySegmentRows: [
        {
          confidence: 0.9,
          endMs: Date.parse(LAST_ROW_AT) + 1,
          evidenceLayers: ["structural"],
          phase: "implement",
          startMs: Date.parse(STARTED_AT),
          version: 1,
        },
        {
          confidence: 0,
          endMs: SWEPT_SPAN_END_MS,
          evidenceLayers: [],
          phase: "idle",
          startMs: Date.parse(LAST_ROW_AT) + 1,
          version: 1,
        },
      ],
      endedAt: LAST_ACTIVITY_AT,
    });
  }

  it("converges on the PRIOR window, so the geometry here is what already shipped", () => {
    const session = sweptSource();
    const reconciled = resolveSessionTimelineWindow(session);
    const prior = priorWindow(session);

    expect(reconciled?.startMs).toBe(prior?.startMs);
    expect((reconciled?.endMs ?? 0) - (prior?.endMs ?? 0)).toBe(1);
  });

  it("compresses event dots toward the left edge, which the idle-exclusion window did not", () => {
    const swept = resolveSessionTimelineWindow(sweptSource());
    const withoutTiling = resolveSessionTimelineWindow(
      staleEndedSource({ activitySegmentRows: undefined })
    );

    expect(getWindowPercent(withoutTiling, LAST_ROW_AT)).toBe(100);
    expect(getWindowPercent(swept, LAST_ROW_AT)).toBeCloseTo(87.5, 4);
  });

  it("does NOT move bar-click jump targets, because the bucketing clamp is an identity here", () => {
    const session = sweptSource();
    const swept = alignBucketRowsToTranscript(
      createActivityBuckets(8),
      session,
      resolveSessionTimelineWindow(session)
    );
    const withoutTiling = alignBucketRowsToTranscript(
      createActivityBuckets(8),
      session,
      resolveSessionTimelineWindow(
        staleEndedSource({ activitySegmentRows: undefined })
      )
    );

    expect(swept.map((bucket) => bucket.tl0)).toEqual(
      withoutTiling.map((bucket) => bucket.tl0)
    );
    expect(swept[0].tl0).toBe(0);
  });
});

describe("getWindowPercent (persisted-geometry rebasing seam)", () => {
  const window = {
    endMs: Date.parse(LAST_ROW_AT),
    startMs: Date.parse(FIRST_ROW_AT),
  };

  it("places an absolute instant at its true fraction of the window", () => {
    expect(getWindowPercent(window, POST_END_ROW_AT)).toBeCloseTo(50, 5);
  });

  it("returns null — not a fabricated 0 — when the window or the instant is unusable", () => {
    expect(getWindowPercent(null, POST_END_ROW_AT)).toBeNull();
    expect(getWindowPercent(window, "not-a-timestamp")).toBeNull();
    expect(
      getWindowPercent(
        { endMs: Date.parse(FIRST_ROW_AT), startMs: Date.parse(FIRST_ROW_AT) },
        FIRST_ROW_AT
      )
    ).toBeNull();
  });
});

function priorWindow(
  session: SessionTimelineWindowSource
): { endMs: number; startMs: number } | null {
  const startMs = Date.parse(String(session.startedAt ?? ""));
  const endMs = Date.parse(String(session.endedAt ?? session.updatedAt ?? ""));
  if (
    !(Number.isFinite(startMs) && Number.isFinite(endMs)) ||
    endMs < startMs
  ) {
    return null;
  }
  return { endMs, startMs };
}

function idleBucketsOf(count: number): ActivityBucket[] {
  return bucketsOf(count).map((bucket) => ({ ...bucket, tl0: null }));
}

function minuteSlicedSource(
  overrides: Partial<SessionTimelineWindowSource> = {}
): SessionTimelineWindowSource {
  return {
    endedAt: "2026-06-10T12:03:30.000Z",
    lastActivityAt: "2026-06-10T12:03:30.000Z",
    startedAt: "2026-06-10T12:01:00.000Z",
    turnItems: [
      promptRow(0, "2026-06-10T12:01:00.000Z"),
      promptRow(1, "2026-06-10T12:02:00.000Z"),
      promptRow(2, "2026-06-10T12:03:30.000Z"),
    ],
    updatedAt: "2026-06-10T12:03:30.000Z",
    ...overrides,
  };
}
