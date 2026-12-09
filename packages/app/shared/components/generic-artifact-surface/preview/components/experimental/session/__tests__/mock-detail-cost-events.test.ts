import { describe, expect, it } from "vitest";
import {
  Harness,
  Provenance,
  type SessionRow,
  SessionStatus,
  sessionRows,
} from "../mock";
import { buildSessionDetail, type SessionDetail } from "../mock-detail";

const MS_PER_MINUTE = 60_000;

const baseRow: SessionRow = {
  ...sessionRows[0],
  id: "ses_test",
  name: "Fix the widget",
  user: { name: "Dana Owner", initials: "DO" },
  status: SessionStatus.Active,
  harness: Harness.Claude,
  provenance: Provenance.Agent,
  model: "claude-opus-4-8",
  repo: "closedloop-ai/closedloop-ai",
  prNumber: null,
  prTitle: null,
  prUrl: null,
  prState: null,
  durationMs: 30 * MS_PER_MINUTE,
  cost: 10,
  inputTokens: 100_000,
  outputTokens: 50_000,
  startedAgoMinutes: 90,
};

function totalCost(detail: Pick<SessionDetail, "costEvents">): number {
  return detail.costEvents.reduce(
    (sum, event) => sum + event.cIn + event.cOut + event.cCache,
    0
  );
}

describe("buildSessionDetail cost events", () => {
  function profileDetail(overrides: Partial<Omit<SessionRow, "status">>) {
    return buildSessionDetail({
      ...baseRow,
      ...overrides,
      status: SessionStatus.Active,
    });
  }

  it("returns no cost events when the row cost is zero or negative", () => {
    expect(profileDetail({ cost: 0 }).costEvents).toEqual([]);
    expect(profileDetail({ cost: -1 }).costEvents).toEqual([]);
  });

  it("returns a single planning event at minute 0 when duration is zero", () => {
    const detail = profileDetail({ durationMs: 0, cost: 10 });

    expect(detail.costEvents).toHaveLength(1);
    const [event] = detail.costEvents;
    expect(event).toMatchObject({
      atMinutes: 0,
      model: "claude-opus-4-8",
      phase: "Planning",
      traceRow: 0,
    });
    expect(event.cIn).toBeCloseTo(0.8);
    expect(event.cOut).toBeCloseTo(2.3);
    expect(event.cCache).toBeCloseTo(6.9);
  });

  it("treats negative durations like zero", () => {
    const detail = profileDetail({ durationMs: -5 * MS_PER_MINUTE, cost: 1 });

    expect(detail.costEvents).toHaveLength(1);
    expect(detail.costEvents[0]?.atMinutes).toBe(0);
  });

  it("spreads cost over the profile plus one sample per distinct marker time and reconciles to the total", () => {
    const detail = profileDetail({
      durationMs: 80 * MS_PER_MINUTE,
      cost: 12.5,
      prNumber: 3,
    });
    const distinctMarkerTimes = new Set(
      detail.timelineMarkers.map((marker) => marker.atMinutes)
    );

    expect(detail.timelineMarkers).toHaveLength(6);
    expect(distinctMarkerTimes.size).toBe(5);
    expect(detail.costEvents).toHaveLength(12 + distinctMarkerTimes.size);
    expect(totalCost(detail)).toBeCloseTo(12.5, 8);
  });

  it("splits every event 8/23/69 across input, output and cache", () => {
    const detail = profileDetail({ durationMs: 40 * MS_PER_MINUTE, cost: 10 });

    expect(detail.costEvents.length).toBeGreaterThan(0);
    for (const event of detail.costEvents) {
      const sum = event.cIn + event.cOut + event.cCache;
      expect(event.cIn / sum).toBeCloseTo(0.08);
      expect(event.cOut / sum).toBeCloseTo(0.23);
      expect(event.cCache / sum).toBeCloseTo(0.69);
    }
  });

  it("uses haiku as the secondary model for opus and sonnet primaries", () => {
    for (const model of ["claude-opus-4-8", "claude-sonnet-4-5"]) {
      const detail = profileDetail({ model, durationMs: 40 * MS_PER_MINUTE });
      const models = new Set(detail.costEvents.map((event) => event.model));

      expect(models).toEqual(new Set([model, "claude-haiku-4-5"]));
    }
  });

  it("keeps a single model for primaries that are neither opus nor sonnet", () => {
    const detail = profileDetail({
      model: "gpt-5",
      durationMs: 40 * MS_PER_MINUTE,
    });

    expect(new Set(detail.costEvents.map((event) => event.model))).toEqual(
      new Set(["gpt-5"])
    );
  });

  it("clamps cost event trace rows into the trace and maps early events to row 0", () => {
    const detail = profileDetail({ durationMs: 80 * MS_PER_MINUTE });
    const rows = detail.costEvents.map((event) => event.traceRow);
    const late = detail.costEvents.find(
      (event) => event.atMinutes === 80 * 0.94
    );

    expect(Math.min(...rows)).toBe(0);
    expect(Math.max(...rows)).toBeLessThanOrEqual(detail.turnCount - 1);
    expect(late?.traceRow).toBe(10);
  });

  it("clamps trace rows for events at or past the end of the duration", () => {
    const detail = profileDetail({
      provenance: Provenance.Bot,
      durationMs: 10 * MS_PER_MINUTE,
      prNumber: 1,
    });

    expect(detail.costEvents.length).toBeGreaterThan(0);
    for (const event of detail.costEvents) {
      expect(event.traceRow).toBe(0);
    }
  });
});
