import { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import { MAX_SYNCED_BRANCH_LIFECYCLE_EVENTS } from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it } from "vitest";
import { mergeBranchLifecycleEvents } from "./branch-lifecycle-events";

describe("mergeBranchLifecycleEvents", () => {
  it("persists every accepted lifecycle event rather than the newest 50 (ISS-8247)", () => {
    const events = Array.from(
      { length: MAX_SYNCED_BRANCH_LIFECYCLE_EVENTS + 2 },
      (_, index) => ({
        kind: BranchLifecycleBoundaryKind.BranchWrite,
        observedAt: new Date(Date.UTC(2026, 6, 1, 0, index)).toISOString(),
        evidenceId: `desktop-artifact-link:${index}`,
      })
    );

    const merged = mergeBranchLifecycleEvents(events);

    expect(merged).toHaveLength(MAX_SYNCED_BRANCH_LIFECYCLE_EVENTS + 2);
    expect(merged[0]?.evidenceId).toBe("desktop-artifact-link:0");
    expect(merged.at(-1)?.evidenceId).toBe(
      `desktop-artifact-link:${MAX_SYNCED_BRANCH_LIFECYCLE_EVENTS + 1}`
    );
  });

  it("replaces an earlier lifecycle event with the same evidenceId (FEA-3851 method correction)", () => {
    const stale = {
      kind: BranchLifecycleBoundaryKind.ReviewFeedback,
      observedAt: "2026-07-01T00:00:00.000Z",
      evidenceId: "desktop-artifact-link:l-42",
    };
    const corrected = {
      kind: BranchLifecycleBoundaryKind.ReadOnlyReference,
      observedAt: "2026-07-01T00:00:00.000Z",
      evidenceId: "desktop-artifact-link:l-42",
    };

    const merged = mergeBranchLifecycleEvents([stale], [corrected]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.kind).toBe(BranchLifecycleBoundaryKind.ReadOnlyReference);
    expect(
      merged.some(
        (event) => event.kind === BranchLifecycleBoundaryKind.ReviewFeedback
      )
    ).toBe(false);
  });

  it("keeps distinct evidence-less lifecycle events even when kinds differ", () => {
    const readOnly = {
      kind: BranchLifecycleBoundaryKind.ReadOnlyReference,
      observedAt: "2026-07-01T00:00:00.000Z",
    };
    const feedback = {
      kind: BranchLifecycleBoundaryKind.ReviewFeedback,
      observedAt: "2026-07-01T00:00:00.000Z",
    };

    const merged = mergeBranchLifecycleEvents([readOnly], [feedback]);

    expect(merged).toHaveLength(2);
  });

  it("is idempotent for an evidence-less boundary re-synced unchanged", () => {
    const boundary = {
      kind: BranchLifecycleBoundaryKind.BranchWrite,
      observedAt: "2026-07-01T00:00:00.000Z",
    };

    const merged = mergeBranchLifecycleEvents([boundary], [{ ...boundary }]);

    expect(merged).toHaveLength(1);
  });

  it("keeps evidence-less boundaries that differ in observedAt", () => {
    const merged = mergeBranchLifecycleEvents([
      {
        kind: BranchLifecycleBoundaryKind.BranchWrite,
        observedAt: "2026-07-01T00:00:00.000Z",
      },
      {
        kind: BranchLifecycleBoundaryKind.BranchWrite,
        observedAt: "2026-07-01T00:05:00.000Z",
      },
    ]);

    expect(merged).toHaveLength(2);
  });

  it("orders lifecycle events deterministically with ties and missing timestamps", () => {
    const events = [
      ...Array.from(
        { length: MAX_SYNCED_BRANCH_LIFECYCLE_EVENTS },
        (_, index) => ({
          kind: BranchLifecycleBoundaryKind.BranchWrite,
          observedAt: new Date(Date.UTC(2026, 6, 1, 0, index)).toISOString(),
          evidenceId: `desktop-artifact-link:${index}`,
        })
      ),
      {
        kind: BranchLifecycleBoundaryKind.ReviewFeedback,
        observedAt: new Date(
          Date.UTC(2026, 6, 1, 0, MAX_SYNCED_BRANCH_LIFECYCLE_EVENTS - 1)
        ).toISOString(),
        evidenceId: "desktop-artifact-link:tie",
      },
      {
        kind: BranchLifecycleBoundaryKind.BranchWrite,
        evidenceId: "desktop-artifact-link:no-time-b",
      },
      {
        kind: BranchLifecycleBoundaryKind.BranchWrite,
        evidenceId: "desktop-artifact-link:no-time-a",
      },
    ];

    const merged = mergeBranchLifecycleEvents(events);

    expect(merged).toHaveLength(MAX_SYNCED_BRANCH_LIFECYCLE_EVENTS + 3);
    expect(merged[0]?.evidenceId).toBe("desktop-artifact-link:0");
    expect(
      merged.some((event) => event.evidenceId === "desktop-artifact-link:1")
    ).toBe(true);
    expect(
      merged.some((event) => event.evidenceId === "desktop-artifact-link:2")
    ).toBe(true);
    expect(merged.at(-2)?.evidenceId).toBe("desktop-artifact-link:no-time-a");
    expect(merged.at(-1)?.evidenceId).toBe("desktop-artifact-link:no-time-b");
  });
});
