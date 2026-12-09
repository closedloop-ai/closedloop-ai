import assert from "node:assert/strict";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { afterEach, test } from "vitest";
import type { DesktopOtelRuntime } from "../src/main/telemetry/app-otel-runtime.js";
import {
  createDesktopAppLifecycleTelemetry,
  DesktopAppOperatingMode,
} from "../src/main/telemetry/app-otel-runtime-lifecycle.js";
import {
  AgentMonitorRuntimeStatusKind,
  READY_AGENT_MONITOR_RUNTIME_STATUS,
  resolveCaptureLivenessStatus,
  STARTING_AGENT_MONITOR_RUNTIME_STATUS,
} from "../src/shared/agent-monitor-status.js";
import { DesktopOtelSignal } from "../src/shared/renderer-otel-bridge-constants.js";
import {
  collectAppLifecycleRecords,
  createTrackedRuntimeFactory,
  manualHeartbeat,
} from "./app-otel-runtime-test-helpers.js";

const { createTestRuntime, resetTrackedRuntime } =
  createTrackedRuntimeFactory();

afterEach(resetTrackedRuntime);

test("the heartbeat reports a capture status that tracks the runtime, not the process", async () => {
  const runtime = createTestRuntime();
  await runtime.start();
  const heartbeat = manualHeartbeat();
  let captureStatus: AgentMonitorRuntimeStatusKind =
    AgentMonitorRuntimeStatusKind.Ready;

  const lifecycle = createDesktopAppLifecycleTelemetry({
    runtime,
    getOperatingMode: () => DesktopAppOperatingMode.SinglePlayer,
    getAgentMonitorRuntimeStatus: () => captureStatus,
    setIntervalFn: heartbeat.setIntervalFn,
    clearIntervalFn: () => {},
    logWarning: () => {},
  });

  lifecycle.start();
  heartbeat.tick();
  captureStatus = AgentMonitorRuntimeStatusKind.Failed;
  heartbeat.tick();
  lifecycle.stop();

  assert.deepEqual(heartbeatCaptureStatuses(runtime), [
    AgentMonitorRuntimeStatusKind.Ready,
    AgentMonitorRuntimeStatusKind.Failed,
  ]);
});

test("start and shutdown carry no capture status, because neither has a verdict yet", async () => {
  const runtime = createTestRuntime();
  await runtime.start();
  const heartbeat = manualHeartbeat();

  const lifecycle = createDesktopAppLifecycleTelemetry({
    runtime,
    getOperatingMode: () => DesktopAppOperatingMode.SinglePlayer,
    getAgentMonitorRuntimeStatus: () => AgentMonitorRuntimeStatusKind.Failed,
    setIntervalFn: heartbeat.setIntervalFn,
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
    const attributes = record.attributes ?? {};
    assert.equal(
      TelemetryAttribute.AppAgentMonitorRuntimeStatus in attributes,
      false
    );
  }
});

test("a caller that supplies no status still emits an unannotated heartbeat", async () => {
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
  assert.deepEqual(heartbeatCaptureStatuses(runtime), [undefined]);
});

function heartbeatCaptureStatuses(runtime: DesktopOtelRuntime): unknown[] {
  return collectAppLifecycleRecords(runtime, DesktopOtelSignal.Log).map(
    (record) =>
      record.attributes?.[TelemetryAttribute.AppAgentMonitorRuntimeStatus]
  );
}

test("a terminal capture failure is reported even while the DB runtime still reads ready", () => {
  assert.equal(
    resolveCaptureLivenessStatus(READY_AGENT_MONITOR_RUNTIME_STATUS, true),
    AgentMonitorRuntimeStatusKind.Failed
  );
  assert.equal(
    resolveCaptureLivenessStatus(STARTING_AGENT_MONITOR_RUNTIME_STATUS, true),
    AgentMonitorRuntimeStatusKind.Failed
  );
});

test("with no terminal capture failure the DB runtime verdict is passed through unchanged", () => {
  assert.equal(
    resolveCaptureLivenessStatus(READY_AGENT_MONITOR_RUNTIME_STATUS, false),
    AgentMonitorRuntimeStatusKind.Ready
  );
  assert.equal(
    resolveCaptureLivenessStatus(STARTING_AGENT_MONITOR_RUNTIME_STATUS, false),
    AgentMonitorRuntimeStatusKind.Starting
  );
});
