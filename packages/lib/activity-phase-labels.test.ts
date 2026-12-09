import {
  ACTIVITY_PHASE_LABEL,
  UNKNOWN_ACTIVITY_PHASE_LABEL,
} from "@repo/api/src/activity-phase-labels";
import type { SyncedActivitySegmentRow } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  BRANCH_ACTIVITY_ORDER,
  UNATTRIBUTED_KEY,
} from "./branches/activity-rollup.js";
import {
  buildActivitySegments,
  IDLE_PHASE_KEY,
  OTHER_PHASE_KEY,
} from "./sessions/activity-segment-aggregation.js";

function row(
  phase: string,
  startMs: number,
  endMs: number
): SyncedActivitySegmentRow {
  return {
    phase,
    startMs,
    endMs,
    confidence: 0.9,
    evidenceLayers: [],
    version: 1,
  };
}

describe("ACTIVITY_PHASE_LABEL", () => {
  it("pins every canonical label to its exact user-facing string", () => {
    expect(ACTIVITY_PHASE_LABEL).toEqual({
      explore: "Explore",
      plan: "Plan",
      implement: "Implement",
      review: "Review",
      validate: "Validate",
      rework: "Rework",
      idle: "Idle",
      other: "Other",
      unattributed: "Unattributed",
    });
    expect(UNKNOWN_ACTIVITY_PHASE_LABEL).toBe("Unknown");
  });

  it("names every phase in the canonical branch taxonomy order", () => {
    for (const phase of BRANCH_ACTIVITY_ORDER) {
      expect(ACTIVITY_PHASE_LABEL[phase]).toBeTruthy();
    }
    expect(Object.keys(ACTIVITY_PHASE_LABEL).sort()).toEqual(
      [...BRANCH_ACTIVITY_ORDER, UNATTRIBUTED_KEY].sort()
    );
  });

  it("is keyed by the shared @repo/lib phase-key constants", () => {
    expect(ACTIVITY_PHASE_LABEL[OTHER_PHASE_KEY]).toBe(
      ACTIVITY_PHASE_LABEL.other
    );
    expect(ACTIVITY_PHASE_LABEL[IDLE_PHASE_KEY]).toBe(
      ACTIVITY_PHASE_LABEL.idle
    );
    expect(ACTIVITY_PHASE_LABEL[UNATTRIBUTED_KEY]).toBe(
      ACTIVITY_PHASE_LABEL.unattributed
    );
  });

  it("keeps the two catch-all buckets distinguishable", () => {
    expect(ACTIVITY_PHASE_LABEL.other).not.toBe(
      ACTIVITY_PHASE_LABEL.unattributed
    );
  });
});

describe("the wire label is the canonical label", () => {
  it("serializes ActivitySegment.label from ACTIVITY_PHASE_LABEL", () => {
    const segments = buildActivitySegments(
      [
        row("implement", 0, 100),
        row(OTHER_PHASE_KEY, 100, 200),
        row(IDLE_PHASE_KEY, 200, 300),
      ],
      []
    );

    const labelByKey = new Map(segments.map((s) => [s.key, s.label]));
    expect(labelByKey.get("implement")).toBe(ACTIVITY_PHASE_LABEL.implement);
    expect(labelByKey.get(OTHER_PHASE_KEY)).toBe(ACTIVITY_PHASE_LABEL.other);
    expect(labelByKey.get(IDLE_PHASE_KEY)).toBe(ACTIVITY_PHASE_LABEL.idle);
  });

  it("titleizes a phase key outside the taxonomy rather than dropping it", () => {
    const segments = buildActivitySegments([row("handoff", 0, 100)], []);
    expect(segments.find((s) => s.key === "handoff")?.label).toBe("Handoff");
  });

  it("titleizes a COMPOUND unknown key the way the display maps do", () => {
    const segments = buildActivitySegments([row("auto-review", 0, 100)], []);
    expect(segments.find((s) => s.key === "auto-review")?.label).toBe(
      "Auto Review"
    );
  });

  it("does not resolve an inherited Object.prototype key as a label", () => {
    const segments = buildActivitySegments([row("constructor", 0, 100)], []);
    expect(segments.find((s) => s.key === "constructor")?.label).toBe(
      "Constructor"
    );
  });
});
