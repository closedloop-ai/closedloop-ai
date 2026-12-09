import {
  type SyncTelemetryAttributes,
  TelemetryAttribute,
} from "./attributes.js";

export const SyncMeasureRetention = {
  Complete: "complete",
  Sampled: "sampled",
  Mixed: "mixed",
} as const;

export type SyncMeasureRetention =
  (typeof SyncMeasureRetention)[keyof typeof SyncMeasureRetention];

export type SyncMeasureSamplingEntry = {
  readonly retention: SyncMeasureRetention;
  readonly sound: string;
  readonly unsound: string;
};

export const SyncMeasureSampling = {
  [TelemetryAttribute.SyncEvent]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Identifying a span as a sync batch.",
    unsound:
      "Counting batches. Failures are whole and successes are a sample, so the total is neither.",
  },
  [TelemetryAttribute.SyncOutcome]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Failure and dead-letter counts, which arrive whole.",
    unsound:
      "Any RATE, from spans — the measure this ticket was filed for. Read it off the `sync.batch.count` metric instead, which counts every batch because `tail_sampling` is trace-only. A span-derived rate divides a whole failure numerator by a sampled success denominator and reads catastrophically worse than the fleet is.",
  },
  [TelemetryAttribute.SyncPayloadBytes]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Payload sizes of failed batches, which are retained whole.",
    unsound:
      "Any fleet-wide payload statistic, for the reason `sync.latency_ms` gives: the healthy half is a health-correlated sample, so the mix of the two is weighted towards whatever failures ship.",
  },
  [TelemetryAttribute.SyncLatencyMs]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Latency of failed batches, which are retained whole.",
    unsound:
      "Any fleet-wide statistic — mean, median, percentile or trend. Inclusion of a success is correlated with whether its activity window errored AND with how long that window ran, so no statistic over that population is unbiased; only the individual retained values are real. Since ISS-9254 `keep-slow` reads the whole trace's duration rather than a span attribute, so a long window is retained whole — a second, duration-correlated skew stacked on the health one, and still not the per-batch slow-side skew a latency sample is usually corrected for.",
  },
  [TelemetryAttribute.SyncReason]: {
    retention: SyncMeasureRetention.Complete,
    sound:
      "Reason mix and per-reason counts. The contract admits this attribute only as why a batch was a `failure` or `dead_letter`, and that span is retained whole.",
    unsound:
      "A per-reason rate against attempts. The attempt denominator is sampled even though this numerator is not.",
  },
  [TelemetryAttribute.SyncLane]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Which lane the failures come from, and in what proportion.",
    unsound: "Per-lane success rate or throughput.",
  },
  [TelemetryAttribute.SyncDeadLetteredCount]: {
    retention: SyncMeasureRetention.Complete,
    sound:
      "DLQ depth, by lane and by org. Attached only on the dead-letter arm, whose span is ERROR and retained whole — the one sync measure this ticket certifies as trustworthy.",
    unsound:
      "A dead-letter RATE. Dividing a whole count by attempts reintroduces the sampled denominator.",
  },
  [TelemetryAttribute.SyncBatchId]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Joining a span to the desktop-side record of the same attempt.",
    unsound: "Counting distinct batches.",
  },
  [TelemetryAttribute.SyncSessionCount]: {
    retention: SyncMeasureRetention.Mixed,
    sound:
      "Sessions per failed batch, and bytes-per-session against `sync.payload_bytes`, on the failure side.",
    unsound: "Fleet session throughput.",
  },
  [TelemetryAttribute.SyncAttempt]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Retry depth on the failures that carry it.",
    unsound:
      "What share of batches ever retry. A first attempt that then succeeds is on the sampled side.",
  },
  [TelemetryAttribute.SyncPayloadShaping]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "How the payloads that failed had been reshaped.",
    unsound: "How often chunking happens at all.",
  },
  [TelemetryAttribute.SyncTilingStrippedCount]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Sessions that shipped without their tiling on a failed batch.",
    unsound: "A fleet strip rate.",
  },
  [TelemetryAttribute.SyncFreshestSessionLagMs]: {
    retention: SyncMeasureRetention.Sampled,
    sound:
      "Reading one retained value as a lag that genuinely occurred. Each observation is real even though the population is not.",
    unsound:
      "Every aggregate: threshold alarm, minimum, percentile, trend. Emitted from one call site on the accepted-ack path, so it rides ONLY the success span and is entirely on the sampled side, with inclusion correlated with the health of its activity window AND with how long that window ran — since ISS-9254 a window that trips `keep-slow` is retained whole. A quiet install can pass a whole alarm window with no retained sample while syncing normally, and that silence is indistinguishable from health. The 15-minute freshness alarm cannot be built on this without a decision to move it onto the metrics pipeline.",
  },
  [TelemetryAttribute.AppOrganizationId]: {
    retention: SyncMeasureRetention.Mixed,
    sound: "Attributing a retained span to a tenant.",
    unsound:
      "Per-org rates. Every measure above keeps its own retention once sliced by org; slicing narrows the population, it does not unbias it.",
  },
  [TelemetryAttribute.AppOperatingMode]: {
    retention: SyncMeasureRetention.Mixed,
    sound:
      "Telling a multiplayer batch awaiting attribution apart from a single-player one.",
    unsound: "Install counts by mode.",
  },
} as const satisfies Record<
  (typeof SyncTelemetryAttributes)[number],
  SyncMeasureSamplingEntry
>;
