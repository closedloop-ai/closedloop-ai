import {
  BranchLifecycleBoundaryKind,
  BranchLifecyclePhase,
  type BranchLifecyclePhaseSegment,
} from "@repo/api/src/types/branch";
import { describe, expect, it } from "vitest";
import {
  deriveBranchLifecyclePhaseSegments,
  normalizeBranchLifecyclePhaseSegments,
} from "./branch-lifecycle-phase";

describe("deriveBranchLifecyclePhaseSegments — timestampSortValue edge cases", () => {
  it("sorts an event with a non-empty unparseable observedAt after valid events (POSITIVE_INFINITY sort value)", () => {
    const segments = deriveBranchLifecyclePhaseSegments({
      events: [
        {
          kind: BranchLifecycleBoundaryKind.ReviewFeedback,
          observedAt: "bad-date",
          evidenceId: "ev-bad",
        },
        {
          kind: BranchLifecycleBoundaryKind.SessionStart,
          observedAt: "2026-08-01T00:00:00.000Z",
          evidenceId: "ev-start",
        },
        {
          kind: BranchLifecycleBoundaryKind.SessionEnd,
          observedAt: "2026-08-01T01:00:00.000Z",
          evidenceId: "ev-end",
        },
      ],
    });
    expect(segments.length).toBeGreaterThanOrEqual(1);
    expect(segments[0].phase).toBe(BranchLifecyclePhase.Build);
  });
});

describe("deriveBranchLifecyclePhaseSegments — toBoundary falsy observedAt / evidenceId", () => {
  it("handles a non-SessionStart/End event with null observedAt (toBoundary omits observedAt)", () => {
    const segments = deriveBranchLifecyclePhaseSegments({
      sessionStartedAt: "2026-08-01T00:00:00.000Z",
      sessionEndedAt: "2026-08-01T01:00:00.000Z",
      events: [
        {
          kind: BranchLifecycleBoundaryKind.BranchWrite,
          observedAt: null,
          evidenceId: "write-1",
        },
      ],
    });
    expect(segments).toHaveLength(1);
    expect(segments[0].phase).toBe(BranchLifecyclePhase.Build);
  });

  it("handles a non-SessionStart/End event with null evidenceId (toBoundary omits evidenceId)", () => {
    const segments = deriveBranchLifecyclePhaseSegments({
      sessionStartedAt: "2026-08-01T00:00:00.000Z",
      sessionEndedAt: "2026-08-01T01:00:00.000Z",
      events: [
        {
          kind: BranchLifecycleBoundaryKind.PrRaised,
          observedAt: "2026-08-01T00:30:00.000Z",
          evidenceId: "pr-raised",
        },
        {
          kind: BranchLifecycleBoundaryKind.ReviewFeedback,
          observedAt: "2026-08-01T00:45:00.000Z",
          evidenceId: null,
        },
      ],
    });
    const reviewSegment = segments.find(
      (s) => s.phase === BranchLifecyclePhase.Review
    );
    expect(reviewSegment).toBeDefined();
  });
});

describe("normalizeBranchLifecyclePhaseSegments — equal sequence fallthrough to compareOptionalTimestamp", () => {
  it("sorts segments with identical sequence by startedAt (branch 5[1]: left.sequence === right.sequence)", () => {
    const earlier: BranchLifecyclePhaseSegment = {
      sequence: 0,
      phase: BranchLifecyclePhase.Build,
      startedAt: "2026-08-01T00:00:00.000Z",
      startBoundary: { kind: BranchLifecycleBoundaryKind.SessionStart },
    };
    const later: BranchLifecyclePhaseSegment = {
      sequence: 0,
      phase: BranchLifecyclePhase.Review,
      startedAt: "2026-08-01T01:00:00.000Z",
      startBoundary: { kind: BranchLifecycleBoundaryKind.PrRaised },
    };
    const result = normalizeBranchLifecyclePhaseSegments([later, earlier]);
    expect(result[0].phase).toBe(BranchLifecyclePhase.Build);
    expect(result[1].phase).toBe(BranchLifecyclePhase.Review);
  });
});
