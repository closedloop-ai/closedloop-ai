import { beforeEach, describe, expect, it, vi } from "vitest";

const emitTelemetryMetric = vi.fn();

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: (metric: unknown) => emitTelemetryMetric(metric),
}));

import { ActivityTilingSkipReason } from "./activity-segment-persistence";
import type { UpsertSessionSliceResult } from "./session-slice-result";
import {
  DefinitionWriteHashDropReason,
  SessionSyncMetric,
} from "./session-sync-metrics";
import { createStatusFoldTally } from "./status-fold-telemetry";

const CONTEXT = {
  organizationId: "org-1",
  userId: "user-1",
  computeTargetId: "target-1",
};

function buildOutcome(
  overrides: Partial<UpsertSessionSliceResult> = {}
): UpsertSessionSliceResult {
  return {
    persisted: true,
    unmodelledStatus: null,
    droppedContradictorySessionEnd: false,
    observedRepositoryFullNames: [],
    indexKeyProjections: 0,
    ...overrides,
  };
}

describe("createStatusFoldTally — never-throw contract (ISS-5981)", () => {
  beforeEach(() => {
    emitTelemetryMetric.mockReset();
  });

  it("tolerates an outcome that omits the unmodelled field entirely", () => {
    const tally = createStatusFoldTally();
    const partial = buildOutcome();
    Reflect.deleteProperty(partial, "unmodelledStatus");

    expect(() => tally.record(partial)).not.toThrow();
    expect(() => tally.emit(CONTEXT)).not.toThrow();
    expect(emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.UnmodelledStatusFolded,
      })
    );
  });

  it("does not throw when the emitter itself throws", () => {
    emitTelemetryMetric.mockImplementationOnce(() => {
      throw new Error("datadog unavailable");
    });
    const tally = createStatusFoldTally();
    tally.record(buildOutcome({ unmodelledStatus: "brand-new-status" }));

    expect(() => tally.emit(CONTEXT)).not.toThrow();
    expect(emitTelemetryMetric).toHaveBeenCalledTimes(1);
  });
});

describe("createStatusFoldTally — contradictory session ends (ISS-8552)", () => {
  beforeEach(() => {
    emitTelemetryMetric.mockReset();
  });

  it("emits ONE batch count carrying every slice that dropped an end", () => {
    const tally = createStatusFoldTally();
    tally.record(buildOutcome({ droppedContradictorySessionEnd: true }));
    tally.record(buildOutcome({ droppedContradictorySessionEnd: false }));
    tally.record(buildOutcome({ droppedContradictorySessionEnd: true }));

    tally.emit(CONTEXT);

    expect(emitTelemetryMetric).toHaveBeenCalledTimes(1);
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.ContradictorySessionEndDropped,
        computeTargetId: CONTEXT.computeTargetId,
        count: 2,
      })
    );
  });

  it("stays silent when no slice dropped an end", () => {
    const tally = createStatusFoldTally();
    tally.record(buildOutcome({ droppedContradictorySessionEnd: false }));

    tally.emit(CONTEXT);

    expect(emitTelemetryMetric).not.toHaveBeenCalled();
  });

  it("keeps the ingest refusals on separate counters", () => {
    const tally = createStatusFoldTally();
    tally.record(
      buildOutcome({
        unmodelledStatus: "brand-new-status",
        droppedContradictorySessionEnd: false,
      })
    );

    tally.emit(CONTEXT);

    expect(emitTelemetryMetric).toHaveBeenCalledTimes(1);
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.UnmodelledStatusFolded,
      })
    );
  });

  it("tolerates an outcome that omits the field entirely", () => {
    const tally = createStatusFoldTally();
    const partial = buildOutcome({ droppedContradictorySessionEnd: true });
    Reflect.deleteProperty(partial, "droppedContradictorySessionEnd");

    expect(() => tally.record(partial)).not.toThrow();
    expect(() => tally.emit(CONTEXT)).not.toThrow();
    expect(emitTelemetryMetric).not.toHaveBeenCalled();
  });
});

describe("createStatusFoldTally — dropped createdAt (ISS-12251)", () => {
  beforeEach(() => {
    emitTelemetryMetric.mockReset();
  });

  it("emits ONE batch count carrying every slice that dropped a createdAt", () => {
    const tally = createStatusFoldTally();
    tally.record(buildOutcome({ droppedImplausibleCreatedAt: true }));
    tally.record(buildOutcome({ droppedImplausibleCreatedAt: false }));
    tally.record(buildOutcome({ droppedImplausibleCreatedAt: true }));
    tally.record(buildOutcome());

    tally.emit(CONTEXT);

    expect(emitTelemetryMetric).toHaveBeenCalledTimes(1);
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.ImplausibleCreatedAtDropped,
        computeTargetId: CONTEXT.computeTargetId,
        count: 2,
      })
    );
  });
});

describe("createStatusFoldTally — dropped definition write times (ISS-14348)", () => {
  beforeEach(() => {
    emitTelemetryMetric.mockReset();
  });

  it("sums every slice's dropped times into ONE batch count", () => {
    const tally = createStatusFoldTally();
    tally.record(buildOutcome({ droppedImplausibleDefinitionWriteTimes: 2 }));
    tally.record(buildOutcome({ droppedImplausibleDefinitionWriteTimes: 0 }));
    tally.record(buildOutcome({ droppedImplausibleDefinitionWriteTimes: 1 }));
    tally.record(buildOutcome());

    tally.emit(CONTEXT);

    expect(emitTelemetryMetric).toHaveBeenCalledTimes(1);
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.ImplausibleDefinitionWriteTimeDropped,
        computeTargetId: CONTEXT.computeTargetId,
        count: 3,
      })
    );
  });
});

describe("createStatusFoldTally — dropped definition write hashes (ISS-14348)", () => {
  beforeEach(() => {
    emitTelemetryMetric.mockReset();
  });

  it("sums each reason across slices into one emission per reason", () => {
    const tally = createStatusFoldTally();
    tally.record(
      buildOutcome({
        droppedMalformedDefinitionWriteHashes: 2,
        droppedOverCapDefinitionWriteHashes: 0,
      })
    );
    tally.record(
      buildOutcome({
        droppedMalformedDefinitionWriteHashes: 1,
        droppedOverCapDefinitionWriteHashes: 4,
      })
    );
    tally.record(buildOutcome());

    tally.emit(CONTEXT);

    expect(emitTelemetryMetric).toHaveBeenCalledTimes(2);
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.DefinitionWriteHashDropped,
        reason: DefinitionWriteHashDropReason.Malformed,
        organizationId: CONTEXT.organizationId,
        count: 3,
      })
    );
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.DefinitionWriteHashDropped,
        reason: DefinitionWriteHashDropReason.OverCap,
        count: 4,
      })
    );
  });
});

describe("createStatusFoldTally — tiling slice refusals (ISS-8603)", () => {
  beforeEach(() => {
    emitTelemetryMetric.mockReset();
  });

  it("SUMS same-reason refusals into ONE emission per batch", () => {
    const tally = createStatusFoldTally();
    tally.record(
      buildOutcome({
        activityTilingSkipReason: ActivityTilingSkipReason.VersionMismatch,
      })
    );
    tally.record(buildOutcome({ activityTilingSkipReason: null }));
    tally.record(
      buildOutcome({
        activityTilingSkipReason: ActivityTilingSkipReason.VersionMismatch,
      })
    );

    tally.emit(CONTEXT);

    expect(emitTelemetryMetric).toHaveBeenCalledTimes(1);
    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.ActivityTilingSliceRefused,
        reason: "version_mismatch",
        count: 2,
      })
    );
  });

  it("stays silent when no slice was refused", () => {
    const tally = createStatusFoldTally();
    tally.record(buildOutcome({ activityTilingSkipReason: null }));

    tally.emit(CONTEXT);

    expect(emitTelemetryMetric).not.toHaveBeenCalled();
  });

  it("drops a reason that names an Object.prototype member", () => {
    const tally = createStatusFoldTally();
    for (const inherited of ["toString", "constructor", "valueOf"]) {
      tally.record(
        buildOutcome({
          activityTilingSkipReason: inherited as ActivityTilingSkipReason,
        })
      );
    }

    expect(() => tally.emit(CONTEXT)).not.toThrow();
    expect(emitTelemetryMetric).not.toHaveBeenCalled();
  });

  it("never emits a count that is not a positive whole measurement", () => {
    const tally = createStatusFoldTally();
    tally.record(
      buildOutcome({
        activityTilingSkipReason: ActivityTilingSkipReason.VersionMismatch,
      })
    );
    tally.record(
      buildOutcome({
        activityTilingSkipReason: "toString" as ActivityTilingSkipReason,
      })
    );

    tally.emit(CONTEXT);

    const emittedCounts: unknown[] = emitTelemetryMetric.mock.calls.map(
      (call) => call[0].count
    );
    expect(emittedCounts).toEqual([1]);
    for (const count of emittedCounts) {
      expect(Number.isInteger(count)).toBe(true);
      expect(count).toBeGreaterThan(0);
    }
  });

  it("tolerates an omitted field and an unmodelled reason", () => {
    const tally = createStatusFoldTally();
    const partial = buildOutcome();
    Reflect.deleteProperty(partial, "activityTilingSkipReason");
    const bogus = buildOutcome({
      activityTilingSkipReason: "not_a_reason" as ActivityTilingSkipReason,
    });

    expect(() => {
      tally.record(partial);
      tally.record(bogus);
    }).not.toThrow();
    expect(() => tally.emit(CONTEXT)).not.toThrow();
    expect(emitTelemetryMetric).not.toHaveBeenCalled();
  });
});
