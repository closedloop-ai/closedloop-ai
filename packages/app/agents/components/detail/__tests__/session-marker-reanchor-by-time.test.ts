import type {
  AgentSessionDetail,
  SessionMarker,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { idlessSay } from "../../../lib/__tests__/timeline-row-space-fixtures";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { buildActivityMarkers } from "../session-activity-markers";

const ORIGIN_MS = Date.parse("2026-07-09T10:00:00.000Z");
const MISSING_ROW = 900;
const MISLEADING_PERCENT = 10;

function sayAt(row: number, offsetMs: number): TurnItem {
  return idlessSay(row, new Date(ORIGIN_MS + offsetMs).toISOString(), 0);
}

function sessionWith(
  turnItems: TurnItem[],
  overrides: Partial<AgentSessionDetail> = {}
): AgentSessionDetail {
  return {
    ...createAgentSessionDetailFixture(),
    span: { first: "0:00:00", last: "6:00:00", startMs: ORIGIN_MS },
    turnItems,
    ...overrides,
  };
}

function markerAt(t: string): SessionMarker {
  return {
    kind: "commit",
    label: "seed",
    t,
    tl: MISSING_ROW,
    x: MISLEADING_PERCENT,
  };
}

function reanchoredRow(session: AgentSessionDetail, t: string) {
  return buildActivityMarkers({ ...session, markers: [markerAt(t)] }, null)[0]
    ?.tl;
}

describe("a persisted marker whose row is missing re-anchors by its clock (ISS-13080)", () => {
  const rows = [sayAt(0, 0), sayAt(1, 5 * 60_000), sayAt(2, 5 * 3_600_000)];

  it("lands on the row nearest the offset, not the row at x% of the row count", () => {
    expect(reanchoredRow(sessionWith(rows), "5:00:30")).toBe(2);
  });

  it("keeps a marker exactly at the reach limit and drops one a second beyond it", () => {
    const session = sessionWith([sayAt(0, 0), sayAt(1, 5 * 3_600_000)]);
    expect(reanchoredRow(session, "0:10:00")).toBe(0);
    expect(reanchoredRow(session, "0:10:01")).toBeUndefined();
  });

  it("yields no row when every row is farther than the reach", () => {
    const session = sessionWith([sayAt(0, 0), sayAt(1, 5 * 3_600_000)]);
    expect(reanchoredRow(session, "2:30:00")).toBeUndefined();
  });

  it("plots a marker with no row at its clock position, not the producer x", () => {
    const session = sessionWith([sayAt(0, 0), sayAt(1, 5 * 3_600_000)]);
    const window = { startMs: ORIGIN_MS, endMs: ORIGIN_MS + 6 * 3_600_000 };
    const marker = { ...markerAt("2:30:00"), x: 50 };
    const [built] = buildActivityMarkers(
      { ...session, markers: [marker] },
      window
    );
    expect(built?.tl).toBeUndefined();
    expect(built?.x).toBeCloseTo((2.5 / 6) * 100, 6);
  });

  it("applies the same reach to an absolute instant", () => {
    const session = sessionWith(rows);
    const near = new Date(ORIGIN_MS + 5 * 3_600_000 + 60_000).toISOString();
    const far = new Date(ORIGIN_MS + 3 * 3_600_000).toISOString();
    expect(reanchoredRow(session, near)).toBe(2);
    expect(reanchoredRow(session, far)).toBeUndefined();
  });

  it("keeps the row-count fallback when an offset has no origin to anchor it", () => {
    const session = sessionWith(rows, { span: null });
    expect(reanchoredRow(session, "5:00:30")).toBe(0);
  });

  it("leaves a marker whose row exists untouched", () => {
    const session = sessionWith(rows);
    const [marker] = buildActivityMarkers(
      { ...session, markers: [{ ...markerAt("0:00:00"), tl: 1 }] },
      null
    );
    expect(marker?.tl).toBe(1);
  });
});
