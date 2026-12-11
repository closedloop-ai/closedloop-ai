import type {
  AgentSessionDetail,
  SessionMarker,
} from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  buildActivityMarkers,
  buildLimitDotEvents,
} from "../session-activity-markers";
import { buildDotCells } from "../session-timeline-dot-cells";

const WINDOW_START_AT = "2026-06-10T09:00:00.000Z";
const WINDOW_MID_AT = "2026-06-10T10:00:00.000Z";
const WINDOW_END_AT = "2026-06-10T11:00:00.000Z";
const WINDOW = {
  endMs: Date.parse(WINDOW_END_AT),
  startMs: Date.parse(WINDOW_START_AT),
};
const PRODUCER_PERCENT = 7;

function sessionWith(
  overrides: Partial<AgentSessionDetail>
): AgentSessionDetail {
  return { ...createAgentSessionDetailFixture(), ...overrides };
}

describe("persisted throttle dots follow the resolved window (whitlockk review)", () => {
  it("rebases an explicit throttle from its absolute t0 instead of keeping the producer's x0", () => {
    const dots = buildLimitDotEvents(
      sessionWith({
        throttles: [
          {
            durMin: 5,
            tl: 0,
            t0: WINDOW_MID_AT,
            t1: WINDOW_END_AT,
            x0: PRODUCER_PERCENT,
          },
        ],
      }),
      WINDOW
    );

    expect(dots).toHaveLength(1);
    expect(dots[0].x).toBeCloseTo(50, 5);
  });

  it("keeps the producer's x0 when the session resolves no window at all", () => {
    const dots = buildLimitDotEvents(
      sessionWith({
        throttles: [
          {
            durMin: 5,
            tl: 0,
            t0: WINDOW_MID_AT,
            t1: WINDOW_END_AT,
            x0: PRODUCER_PERCENT,
          },
        ],
      }),
      null
    );

    expect(dots[0].x).toBe(PRODUCER_PERCENT);
  });

  it("keeps the producer's x0 when the throttle carries no parseable instant", () => {
    const dots = buildLimitDotEvents(
      sessionWith({
        throttles: [
          {
            durMin: 5,
            tl: 0,
            t0: "not-a-timestamp",
            t1: "not-a-timestamp",
            x0: PRODUCER_PERCENT,
          },
        ],
      }),
      WINDOW
    );

    expect(dots[0].x).toBe(PRODUCER_PERCENT);
  });
});

describe("a limit dot carries its instant only where x already encodes it (ISS-8653)", () => {
  it("attaches atMs for a throttle inside the resolved window", () => {
    const dots = buildLimitDotEvents(
      sessionWith({
        throttles: [
          {
            durMin: 5,
            tl: 0,
            t0: WINDOW_MID_AT,
            t1: WINDOW_END_AT,
            x0: PRODUCER_PERCENT,
          },
        ],
      }),
      WINDOW
    );

    expect(dots[0].atMs).toBe(Date.parse(WINDOW_MID_AT));
  });

  it("attaches none when the session resolves no window to bound the instant", () => {
    const dots = buildLimitDotEvents(
      sessionWith({
        throttles: [
          {
            durMin: 5,
            tl: 0,
            t0: WINDOW_MID_AT,
            t1: WINDOW_END_AT,
            x0: PRODUCER_PERCENT,
          },
        ],
      }),
      null
    );

    expect(dots[0].atMs).toBeUndefined();
  });

  it("attaches none for a throttle dated outside the window, whose x is clamped", () => {
    const dots = buildLimitDotEvents(
      sessionWith({
        throttles: [
          {
            durMin: 5,
            tl: 0,
            t0: "2026-06-10T12:00:00.000Z",
            t1: "2026-06-10T12:05:00.000Z",
            x0: PRODUCER_PERCENT,
          },
        ],
      }),
      WINDOW
    );

    expect(dots[0].x).toBe(100);
    expect(dots[0].atMs).toBeUndefined();
  });
});

describe("persisted markers follow the resolved window (whitlockk / codex review)", () => {
  it("rebases a cloud marker from its absolute t (deriveCorrectionMarkers writes source.observedAt)", () => {
    const markers = buildActivityMarkers(
      sessionWith({
        markers: [
          {
            kind: "commit",
            label: "seed",
            t: WINDOW_MID_AT,
            tl: 0,
            x: PRODUCER_PERCENT,
          },
        ],
      }),
      WINDOW
    );

    expect(markers).toHaveLength(1);
    expect(markers[0].x).toBeCloseTo(50, 5);
  });

  it("rebases a DESKTOP marker — whose t is a relative clock offset — from its transcript row's instant", () => {
    const rowAt = WINDOW_MID_AT;
    const markers = buildActivityMarkers(
      sessionWith({
        markers: [
          {
            kind: "commit",
            label: "seed",
            t: "1:00:00",
            tl: 4,
            x: PRODUCER_PERCENT,
          },
        ],
        turnItems: [
          {
            _row: 4,
            actor: {
              color: "var(--primary)",
              harness: "codex",
              human: null,
              name: "gpt-5.5",
              sessionId: "persisted-geometry",
            },
            cum: 0,
            t: rowAt,
            tMs: Date.parse(rowAt),
            text: "turn 4",
            type: "prompt",
          },
        ],
      }),
      WINDOW
    );

    expect(markers[0].x).toBeCloseTo(50, 5);
  });

  it("keeps the stored fraction when the session resolves no window at all", () => {
    const markers = buildActivityMarkers(
      sessionWith({
        markers: [
          {
            kind: "commit",
            label: "seed",
            t: WINDOW_MID_AT,
            tl: 0,
            x: PRODUCER_PERCENT,
          },
        ],
      }),
      null
    );

    expect(markers[0].x).toBe(PRODUCER_PERCENT);
  });

  it("keeps the stored fraction when neither an instant nor a timed row is available", () => {
    const markers = buildActivityMarkers(
      sessionWith({
        markers: [
          {
            kind: "commit",
            label: "seed",
            t: "1:00:00",
            tl: 999,
            x: PRODUCER_PERCENT,
          },
        ],
        turnItems: [],
      }),
      WINDOW
    );

    expect(markers[0].x).toBe(PRODUCER_PERCENT);
  });
});

describe("a persisted marker with no anchorable row yields no jump target (ISS-7632)", () => {
  it("yields no row for a non-finite tl rather than passing NaN off as a number", () => {
    const markers = buildActivityMarkers(
      sessionWith({
        markers: [
          {
            kind: "commit",
            label: "seed",
            t: WINDOW_MID_AT,
            tl: Number.NaN,
            x: PRODUCER_PERCENT,
          },
        ],
      }),
      WINDOW
    );

    expect(markers).toHaveLength(1);
    expect(markers[0].tl).toBeUndefined();
  });

  it("yields no row for a tl the sync boundary dropped", () => {
    const markers = buildActivityMarkers(
      sessionWith({ markers: [markerWithoutRow()] }),
      WINDOW
    );

    expect(markers).toHaveLength(1);
    expect(markers[0].tl).toBeUndefined();
  });

  it("carries the absence into the dot cell the rail reads its jump target from", () => {
    const markers = buildActivityMarkers(
      sessionWith({ markers: [markerWithoutRow()] }),
      WINDOW
    );

    const [cell] = buildDotCells(markers, [], 1);

    const events = [...cell.b, ...cell.g, ...cell.r];
    expect(events).toHaveLength(1);
    expect(events[0].tl).toBeUndefined();
    expect(events[0].tl ?? null).toBeNull();
  });
});

function markerWithoutRow(): SessionMarker {
  return {
    kind: "commit",
    label: "seed",
    t: WINDOW_MID_AT,
    x: PRODUCER_PERCENT,
  } as SessionMarker;
}
