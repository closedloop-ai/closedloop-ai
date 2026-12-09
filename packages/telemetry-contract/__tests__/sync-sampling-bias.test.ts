import { describe, expect, it } from "vitest";
import { CollectorTailSamplingPolicy } from "../collector-tail-sampling-policy";
import {
  AppTelemetryAttributes,
  SyncTelemetryAttributes,
  TelemetryAttribute,
} from "../src/attributes";
import {
  SyncMeasureRetention,
  SyncMeasureSampling,
} from "../src/sync-sampling-bias";
import { SyncBatchCounterSchema, SyncLane, SyncOutcome } from "../sync";

const syncAttributeKeys = [
  TelemetryAttribute.SyncEvent,
  TelemetryAttribute.SyncOutcome,
  TelemetryAttribute.SyncPayloadBytes,
  TelemetryAttribute.SyncLatencyMs,
  TelemetryAttribute.SyncReason,
  TelemetryAttribute.SyncLane,
  TelemetryAttribute.SyncDeadLetteredCount,
  TelemetryAttribute.SyncBatchId,
  TelemetryAttribute.SyncSessionCount,
  TelemetryAttribute.SyncAttempt,
  TelemetryAttribute.SyncPayloadShaping,
  TelemetryAttribute.SyncTilingStrippedCount,
  TelemetryAttribute.SyncFreshestSessionLagMs,
  TelemetryAttribute.AppOrganizationId,
  TelemetryAttribute.AppOperatingMode,
];

function keysWithRetention(retention: string): string[] {
  return Object.entries(SyncMeasureSampling)
    .filter(([, entry]) => entry.retention === retention)
    .map(([key]) => key)
    .sort();
}

describe("sync measure sampling bias (ISS-7497)", () => {
  it("classifies every attribute the sync schema admits, and nothing else", () => {
    expect(Object.keys(SyncMeasureSampling).sort()).toEqual(
      [...syncAttributeKeys].sort()
    );
    expect(Object.keys(SyncMeasureSampling).sort()).toEqual(
      [...SyncTelemetryAttributes].sort()
    );
  });

  it("splits Complete from Sampled only while the baseline keeps some traces but not all", () => {
    expect(
      CollectorTailSamplingPolicy.baselineSamplingPercentage
    ).toBeGreaterThan(0);
    expect(CollectorTailSamplingPolicy.baselineSamplingPercentage).toBeLessThan(
      100
    );
  });

  it("gives a successful sync batch no attribute of its own that any keep policy reads", () => {
    const syncKeys: readonly string[] = SyncTelemetryAttributes;
    expect(syncKeys).not.toContain(
      CollectorTailSamplingPolicy.serverErrorAttributeKey
    );
    const appKeys: readonly string[] = AppTelemetryAttributes;
    expect(appKeys).toContain(
      CollectorTailSamplingPolicy.serverErrorAttributeKey
    );
  });

  it("certifies as Complete only what a producer pins to an ERROR span, and freshness lag as Sampled", () => {
    expect(keysWithRetention(SyncMeasureRetention.Complete)).toEqual([
      "sync.dead_lettered_count",
      "sync.reason",
    ]);
    expect(keysWithRetention(SyncMeasureRetention.Sampled)).toEqual([
      "sync.freshest_session_lag_ms",
    ]);
    expect(SyncMeasureSampling[TelemetryAttribute.SyncOutcome].retention).toBe(
      SyncMeasureRetention.Mixed
    );
  });

  it("keeps the counter's outcome required and its attribute set closed", () => {
    expect(
      SyncBatchCounterSchema.safeParse({
        [TelemetryAttribute.SyncLane]: SyncLane.SessionMetadata,
      }).success
    ).toBe(false);
    expect(
      SyncBatchCounterSchema.safeParse({
        [TelemetryAttribute.SyncOutcome]: SyncOutcome.Success,
        [TelemetryAttribute.SyncLane]: SyncLane.SessionMetadata,
      }).success
    ).toBe(true);
    expect(
      SyncBatchCounterSchema.safeParse({
        [TelemetryAttribute.SyncOutcome]: SyncOutcome.DeadLetter,
      }).success
    ).toBe(true);
    expect(
      SyncBatchCounterSchema.safeParse({
        [TelemetryAttribute.SyncOutcome]: SyncOutcome.Success,
        [TelemetryAttribute.SyncPayloadBytes]: 2048,
      }).success
    ).toBe(false);
  });
});
