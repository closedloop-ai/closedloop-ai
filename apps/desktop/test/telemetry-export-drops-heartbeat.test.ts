import assert from "node:assert/strict";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  KEYLESS_TELEMETRY_MAX_BODY_BYTES,
  KeylessTelemetrySignal,
} from "@repo/shared-platform/keyless-telemetry";
import { afterEach, test } from "vitest";
import { createApiOtlpTelemetryTransport } from "../src/main/telemetry/api-otlp-telemetry-transport.js";
import type { DesktopOtelRuntime } from "../src/main/telemetry/app-otel-runtime.js";
import {
  createDesktopAppLifecycleTelemetry,
  DesktopAppOperatingMode,
  type DesktopTelemetryExportCounts,
} from "../src/main/telemetry/app-otel-runtime-lifecycle.js";
import { DesktopOtelSignal } from "../src/shared/renderer-otel-bridge-constants.js";
import {
  collectAppLifecycleRecords,
  createTrackedRuntimeFactory,
  manualHeartbeat,
} from "./app-otel-runtime-test-helpers.js";

const { createTestRuntime, resetTrackedRuntime } =
  createTrackedRuntimeFactory();

afterEach(resetTrackedRuntime);

const EXPORT_COUNT_ATTRIBUTES = [
  TelemetryAttribute.AppTelemetryExportSentCount,
  TelemetryAttribute.AppTelemetryExportDroppedOversizeCount,
  TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount,
  TelemetryAttribute.AppTelemetryExportDroppedRateLimitedCount,
  TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount,
  TelemetryAttribute.AppTelemetryExportDroppedInvalidCount,
];

test("each heartbeat reports the transport's sent and per-cause drop counts, read at that tick", async () => {
  const runtime = createTestRuntime();
  await runtime.start();
  const heartbeat = manualHeartbeat();
  const api = scriptedApi();
  const transport = createApiOtlpTelemetryTransport({
    getApiOrigin: () => "https://api.example.test",
    fetchFn: api.fetchFn,
    now: () => api.clock.now,
    shutdownDrainMs: 0,
  });
  transport.start({ appInstallationId: "install-1" });

  const lifecycle = createDesktopAppLifecycleTelemetry({
    runtime,
    getOperatingMode: () => DesktopAppOperatingMode.SinglePlayer,
    getTelemetryExportCounts: () => transport.getDiagnostics(),
    setIntervalFn: heartbeat.setIntervalFn,
    clearIntervalFn: () => {},
    logWarning: () => {},
  });
  lifecycle.start();

  await send(transport, KEYLESS_TELEMETRY_MAX_BODY_BYTES + 1);
  for (let i = 0; i < 6; i++) {
    await send(transport);
  }
  heartbeat.tick();
  for (let i = 0; i < 5; i++) {
    api.answerNext(HTTP_PAYLOAD_TOO_LARGE);
    await send(transport);
  }
  api.answerNext(HTTP_TOO_MANY_REQUESTS);
  await send(transport);
  await send(transport);
  await send(transport);
  for (let i = 0; i < 4; i++) {
    api.clock.now += COOLDOWN_SKIP_MS;
    api.answerNext(HTTP_SERVICE_UNAVAILABLE);
    await send(transport);
  }
  api.clock.now += COOLDOWN_SKIP_MS;
  api.answerNext(UNREACHABLE);
  await send(transport);
  api.answerNext(UNREACHABLE);
  await send(transport);
  heartbeat.tick();
  lifecycle.stop();
  await transport.stop();

  assert.deepEqual(heartbeatExportCounts(runtime), [
    exportCounts({ sent: 6, droppedOversize: 1 }),
    exportCounts({
      sent: 6,
      droppedOversize: 1,
      droppedNoSession: 2,
      droppedRateLimited: 3,
      droppedCollectorUnavailable: 4,
      droppedInvalid: 5,
    }),
  ]);
});

test("start and shutdown carry no export counts, because they are sampled spans", async () => {
  const runtime = createTestRuntime();
  await runtime.start();

  const lifecycle = createDesktopAppLifecycleTelemetry({
    runtime,
    getOperatingMode: () => DesktopAppOperatingMode.SinglePlayer,
    getTelemetryExportCounts: () => ({
      sent: 6,
      droppedOversize: 1,
      droppedNoSession: 2,
      droppedRateLimited: 3,
      droppedCollectorUnavailable: 4,
      droppedInvalid: 5,
    }),
    setIntervalFn: manualHeartbeat().setIntervalFn,
    clearIntervalFn: () => {},
    logWarning: () => {},
  });

  lifecycle.start();
  lifecycle.emitShutdown();

  const boundarySpans = collectAppLifecycleRecords(
    runtime,
    DesktopOtelSignal.Trace
  );
  assert.equal(boundarySpans.length, 2);
  for (const record of boundarySpans) {
    for (const attribute of EXPORT_COUNT_ATTRIBUTES) {
      assert.equal(attribute in (record.attributes ?? {}), false);
    }
  }
});

test("a build with no keyless transport omits the counts rather than reporting zeros", async () => {
  const runtime = createTestRuntime();
  await runtime.start();
  const heartbeat = manualHeartbeat();

  const lifecycle = createDesktopAppLifecycleTelemetry({
    runtime,
    getOperatingMode: () => DesktopAppOperatingMode.SinglePlayer,
    setIntervalFn: heartbeat.setIntervalFn,
    clearIntervalFn: () => {},
    logWarning: () => {},
  });

  lifecycle.start();
  heartbeat.tick();
  lifecycle.stop();

  const beats = collectAppLifecycleRecords(runtime, DesktopOtelSignal.Log);
  assert.equal(beats.length, 1);
  for (const attribute of EXPORT_COUNT_ATTRIBUTES) {
    assert.equal(attribute in (beats[0].attributes ?? {}), false);
  }
});

function exportCounts(
  counts: Partial<DesktopTelemetryExportCounts>
): Record<string, number> {
  return {
    [TelemetryAttribute.AppTelemetryExportSentCount]: counts.sent ?? 0,
    [TelemetryAttribute.AppTelemetryExportDroppedOversizeCount]:
      counts.droppedOversize ?? 0,
    [TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount]:
      counts.droppedNoSession ?? 0,
    [TelemetryAttribute.AppTelemetryExportDroppedRateLimitedCount]:
      counts.droppedRateLimited ?? 0,
    [TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount]:
      counts.droppedCollectorUnavailable ?? 0,
    [TelemetryAttribute.AppTelemetryExportDroppedInvalidCount]:
      counts.droppedInvalid ?? 0,
  };
}

function heartbeatExportCounts(
  runtime: DesktopOtelRuntime
): Record<string, unknown>[] {
  return collectAppLifecycleRecords(runtime, DesktopOtelSignal.Log).map(
    (record) =>
      Object.fromEntries(
        EXPORT_COUNT_ATTRIBUTES.map((attribute) => [
          attribute,
          record.attributes?.[attribute],
        ])
      )
  );
}

const COOLDOWN_SKIP_MS = 60 * 60 * 1000;

const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_SERVICE_UNAVAILABLE = 503;
const UNREACHABLE = "unreachable";

function send(
  transport: ReturnType<typeof createApiOtlpTelemetryTransport>,
  bytes = 1
): Promise<boolean> {
  return transport.export(KeylessTelemetrySignal.Logs, new Uint8Array(bytes));
}

function scriptedApi() {
  const clock = { now: 10_000 };
  const answers: (number | typeof UNREACHABLE)[] = [];
  const fetchFn = (() => {
    const next = answers.shift() ?? 200;
    if (next === UNREACHABLE) {
      return Promise.reject(new TypeError("fetch failed"));
    }
    return Promise.resolve(new Response(null, { status: next }));
  }) as typeof fetch;
  return {
    clock,
    fetchFn,
    answerNext: (answer: number | typeof UNREACHABLE) => {
      answers.push(answer);
    },
  };
}
