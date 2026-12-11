import assert from "node:assert/strict";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  SyncBurndownGaugeName,
  SyncBurndownGaugeSchema,
  SyncLane,
} from "@closedloop-ai/telemetry-contract/sync";
import { metrics } from "@opentelemetry/api";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { afterEach, test } from "vitest";
import { OutboxResumeOutcome } from "../src/main/agent-sync/session-outbox-engine-state.js";
import type { SyncBurndownStoreSample } from "../src/main/database/sync-burndown-store.js";
import { withFleetScopedResource } from "../src/main/telemetry/fleet-scoped-metric-exporter.js";
import {
  DesktopOtelLocalBuffer,
  DesktopOtelMetricExporter,
} from "../src/main/telemetry/local-buffer-otel-exporters.js";
import { recordSyncBurndownSample } from "../src/main/telemetry/sync-burndown-gauges.js";
import { DesktopOtelSignal } from "../src/shared/renderer-otel-bridge-constants.js";
import { SYNC_LANE_IDS } from "../src/shared/sync-burndown-contract.js";
import { buildHarness, emptySample } from "./sync-burndown-reporter-harness.js";

type CollectedPoint = { name: string; value: number; lane: string | undefined };

let activeProvider: MeterProvider | null = null;
let activeExporter: InMemoryMetricExporter | null = null;
let activeBuffer: DesktopOtelLocalBuffer | null = null;

afterEach(async () => {
  if (activeProvider) {
    await activeProvider.shutdown();
  }
  activeProvider = null;
  activeExporter = null;
  activeBuffer = null;
  metrics.disable();
});

function startMeterProvider(): void {
  const exporter = new InMemoryMetricExporter(AggregationTemporality.DELTA);
  const provider = new MeterProvider({
    readers: [
      new PeriodicExportingMetricReader({
        exporter,
        exportIntervalMillis: 600_000,
      }),
    ],
  });
  metrics.disable();
  metrics.setGlobalMeterProvider(provider);
  activeProvider = provider;
  activeExporter = exporter;
}

async function collectPoints(): Promise<CollectedPoint[]> {
  const provider = activeProvider;
  const exporter = activeExporter;
  if (!(provider && exporter)) {
    throw new Error("meter provider was not started");
  }
  await provider.forceFlush();
  const points: CollectedPoint[] = [];
  for (const resourceMetrics of exporter.getMetrics()) {
    for (const scopeMetrics of resourceMetrics.scopeMetrics) {
      for (const metric of scopeMetrics.metrics) {
        for (const dataPoint of metric.dataPoints) {
          const lane = dataPoint.attributes[TelemetryAttribute.SyncLane];
          points.push({
            name: metric.descriptor.name,
            value: Number(dataPoint.value),
            lane: typeof lane === "string" ? lane : undefined,
          });
        }
      }
    }
  }
  return points;
}

function startProductionMetricPipeline(): void {
  const buffer = new DesktopOtelLocalBuffer(1000);
  const provider = new MeterProvider({
    readers: [
      new PeriodicExportingMetricReader({
        exporter: withFleetScopedResource(
          new DesktopOtelMetricExporter(buffer)
        ),
        exportIntervalMillis: 600_000,
      }),
    ],
  });
  metrics.disable();
  metrics.setGlobalMeterProvider(provider);
  activeProvider = provider;
  activeBuffer = buffer;
}

async function collectExportedPoints(): Promise<CollectedPoint[]> {
  const provider = activeProvider;
  const buffer = activeBuffer;
  if (!(provider && buffer)) {
    throw new Error("production metric pipeline was not started");
  }
  await provider.forceFlush();
  const points = buffer
    .snapshot()
    .filter((record) => record.signal === DesktopOtelSignal.Metric)
    .map((record) => {
      const lane = record.attributes?.[TelemetryAttribute.SyncLane];
      return {
        name: record.name ?? "",
        value: Number(record.value),
        lane: typeof lane === "string" ? lane : undefined,
      };
    });
  buffer.reset();
  return points;
}

function gaugeValue(
  points: CollectedPoint[],
  metricName: string,
  lane: string
): number | undefined {
  return points.find(
    (point) => point.name === metricName && point.lane === lane
  )?.value;
}

function sampleWithSessionBacklog(): SyncBurndownStoreSample {
  const sample = emptySample();
  return {
    ...sample,
    sessionOutbox: {
      ...sample.sessionOutbox,
      pending: 7,
      readyPending: 7,
      deadLettered: 3,
      oldestPendingSinceIso: "2026-08-06T11:58:30.000Z",
    },
  };
}

test("ISS-9246: a reporter sample reaches the metrics pipeline as per-lane gauges", async () => {
  startMeterProvider();
  const harness = buildHarness({
    sample: sampleWithSessionBacklog(),
    onSample: recordSyncBurndownSample,
  });

  await harness.reporter.sampleOnce();
  const points = await collectPoints();

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.ItemsRemaining,
      SyncLane.SessionMetadata
    ),
    7
  );
  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.OldestPendingAgeMs,
      SyncLane.SessionMetadata
    ),
    90_000
  );
  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.DeadLettered,
      SyncLane.SessionMetadata
    ),
    3
  );

  assert.deepEqual(
    new Set(
      points
        .filter((point) => point.name === SyncBurndownGaugeName.ItemsRemaining)
        .map((point) => point.lane)
    ),
    new Set(SYNC_LANE_IDS)
  );
});

test("ISS-9246: an UNMEASURED dead-letter count is absent, not a zero", async () => {
  startMeterProvider();
  const harness = buildHarness({
    sample: sampleWithSessionBacklog(),
    onSample: recordSyncBurndownSample,
  });
  harness.setSourceKeys({ session: null });

  await harness.reporter.sampleOnce();
  const points = await collectPoints();

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.DeadLettered,
      SyncLane.SessionMetadata
    ),
    undefined,
    "an unmeasured dead-letter count must not be published at all"
  );

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.DeadLettered,
      SyncLane.TranscriptArchive
    ),
    0,
    "a measured zero must still be published"
  );
});

test("ISS-9246: a drained lane publishes a measured zero age, not silence", async () => {
  startMeterProvider();
  const harness = buildHarness({
    sample: emptySample(),
    onSample: recordSyncBurndownSample,
  });

  await harness.reporter.sampleOnce();
  const points = await collectPoints();

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.OldestPendingAgeMs,
      SyncLane.SessionMetadata
    ),
    0
  );
  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.ItemsRemaining,
      SyncLane.SessionMetadata
    ),
    0
  );
});

test("ISS-9246: the gauge attribute schema is strict, so an unknown key cannot ride along", () => {
  assert.equal(
    SyncBurndownGaugeSchema.safeParse({
      [TelemetryAttribute.SyncLane]: SyncLane.SessionMetadata,
    }).success,
    true
  );
  assert.equal(
    SyncBurndownGaugeSchema.safeParse({
      [TelemetryAttribute.SyncLane]: SyncLane.SessionMetadata,
      "sync.burndown.not_a_contract_key": 1,
    }).success,
    false
  );
  assert.equal(
    SyncBurndownGaugeSchema.safeParse({
      [TelemetryAttribute.SyncLane]: "lane_from_a_newer_build",
    }).success,
    false
  );
});

test("ISS-9246: a lane payload missing the optional ISS-7401/7096/7246 fields still publishes", async () => {
  startMeterProvider();
  const sample = sampleWithSessionBacklog();
  const skewed: SyncBurndownStoreSample = {
    ...sample,
    sessionOutbox: {
      ...sample.sessionOutbox,
      parkedPending: 0,
      withheld: 0,
    },
  };
  const harness = buildHarness({
    sample: skewed,
    onSample: recordSyncBurndownSample,
  });

  await harness.reporter.sampleOnce();
  const points = await collectPoints();

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.ItemsRemaining,
      SyncLane.SessionMetadata
    ),
    7
  );
});

test("ISS-9246: a lane the store never queried publishes NO depth and NO age, not zeros", async () => {
  startMeterProvider();
  const harness = buildHarness({
    sample: emptySample(),
    onSample: recordSyncBurndownSample,
  });
  harness.setSourceKeys({ session: null, invocation: null });

  await harness.reporter.sampleOnce();
  const points = await collectPoints();

  for (const lane of [SyncLane.SessionMetadata, SyncLane.InvocationParts]) {
    assert.equal(
      gaugeValue(points, SyncBurndownGaugeName.ItemsRemaining, lane),
      undefined,
      `${lane}: a depth nobody measured must not be published as a drained 0`
    );
    assert.equal(
      gaugeValue(points, SyncBurndownGaugeName.OldestPendingAgeMs, lane),
      undefined,
      `${lane}: an unmeasured lane has no backlog age, so none may be published`
    );
  }

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.ItemsRemaining,
      SyncLane.TranscriptArchive
    ),
    0
  );
  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.OldestPendingAgeMs,
      SyncLane.TranscriptArchive
    ),
    0
  );
});

test("ISS-9246: losing a source key retracts the lane instead of re-exporting its last real value", async () => {
  startProductionMetricPipeline();
  const harness = buildHarness({
    sample: sampleWithSessionBacklog(),
    onSample: recordSyncBurndownSample,
  });

  await harness.reporter.sampleOnce();
  const measured = await collectExportedPoints();

  assert.equal(
    gaugeValue(
      measured,
      SyncBurndownGaugeName.DeadLettered,
      SyncLane.SessionMetadata
    ),
    3
  );
  assert.equal(
    gaugeValue(
      measured,
      SyncBurndownGaugeName.ItemsRemaining,
      SyncLane.SessionMetadata
    ),
    7
  );

  harness.setSourceKeys({ session: null });
  harness.setSample(emptySample());
  await harness.reporter.sampleOnce();
  const unmeasured = await collectExportedPoints();

  for (const gauge of [
    SyncBurndownGaugeName.DeadLettered,
    SyncBurndownGaugeName.ItemsRemaining,
    SyncBurndownGaugeName.OldestPendingAgeMs,
  ]) {
    assert.equal(
      gaugeValue(unmeasured, gauge, SyncLane.SessionMetadata),
      undefined,
      `${gauge} must go absent, not carry its last measured value forward`
    );
  }

  assert.equal(
    gaugeValue(
      unmeasured,
      SyncBurndownGaugeName.DeadLettered,
      SyncLane.TranscriptArchive
    ),
    0
  );
});

test("ISS-10082: a resume-blocked lane publishes NO backlog age, not a measured zero", async () => {
  startMeterProvider();
  const harness = buildHarness({
    sample: emptySample(),
    onSample: recordSyncBurndownSample,
  });
  harness.reporter.recordSessionResumeOutcome(OutboxResumeOutcome.ReadFailed);

  await harness.reporter.sampleOnce();
  const points = await collectPoints();

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.OldestPendingAgeMs,
      SyncLane.SessionMetadata
    ),
    undefined,
    "a lane whose resume read is failing has measured no backlog age, so none may be published"
  );

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.OldestPendingAgeMs,
      SyncLane.TranscriptArchive
    ),
    0,
    "a counted-empty lane must still publish its measured zero"
  );
});

test("ISS-10380: counted-empty component inventory publishes no backlog age", async () => {
  startMeterProvider();
  const harness = buildHarness({
    sample: emptySample(),
    onSample: recordSyncBurndownSample,
  });

  await harness.reporter.sampleOnce();
  const points = await collectPoints();

  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.ItemsRemaining,
      SyncLane.ComponentInventory
    ),
    0,
    "the component remainder was measured, so the metrics pipeline is active"
  );
  assert.equal(
    gaugeValue(
      points,
      SyncBurndownGaugeName.OldestPendingAgeMs,
      SyncLane.ComponentInventory
    ),
    undefined,
    "a cursor sweep has no per-item timestamp from which to measure age"
  );
});
