import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";
import type { CostReconciliationService } from "../src/main/cost/cost-reconciliation-service.js";
import type { AgentDashboardDesignSystemRuntime } from "../src/main/dashboard/agent-dashboard-design-system-runtime.js";
import {
  type DesktopApplicationShutdownDeps,
  runDesktopApplicationShutdown,
  SIGN_IN_RELEASE_BUDGET_MS,
} from "../src/main/lifecycle/desktop-application-shutdown.js";
import type { ShutdownResult } from "../src/main/lifecycle/shutdown.js";
import {
  QuiesceOutcome,
  TRANSCRIPT_SYNC_LANE_NAME,
} from "../src/main/lifecycle/sync-lane-quiesce.js";
import type {
  DesktopAppExceptionEventInput,
  DesktopOtelRuntime,
} from "../src/main/telemetry/app-otel-runtime.js";
import { Observability } from "../src/main/telemetry/observability.js";
import { processExceptionTelemetryBridge } from "../src/main/telemetry/process-exception-telemetry-bridge.js";
import type {
  DesktopShutdownDiagnostics,
  DesktopShutdownTrigger,
} from "../src/main/telemetry/telemetry-protocol.js";
import type { DesktopTray } from "../src/main/tray.js";
import type { DesktopWindow } from "../src/main/window.js";
import type { DesktopGatewayServer } from "../src/server/server.js";
import { deferred } from "./deferred.js";

const Step = {
  RuntimeBeginClosing: "runtime.beginClosing",
  ReleaseSignIn: "releaseSignIn",
  ReleaseSignInSettled: "releaseSignIn:settled",
  DisposeAuthSessionLaneRecovery: "disposeAuthSessionLaneRecovery",
  RealtimeHostDispose: "realtimeHost.dispose",
  StopAgentCapture: "stopAgentCapture",
  StopAgentCaptureSettled: "stopAgentCapture:settled",
  CostReconciliationStop: "costReconciliation.stop",
  TranscriptSyncQuiesce: TRANSCRIPT_SYNC_LANE_NAME,
  TranscriptSyncQuiesceSettled: `${TRANSCRIPT_SYNC_LANE_NAME}:settled`,
  RuntimeClose: "runtime.close",
  RuntimeCloseSettled: "runtime.close:settled",
  UpdateTelemetryFlush: "updateTelemetry.flushPendingTerminalRecord",
  UpdateTelemetryInstallStarted: "updateTelemetry.installStarted",
  UpdateTelemetryRestartInitiated: "updateTelemetry.restartInitiated",
  LifecycleTelemetryStop: "appLifecycleTelemetry.stop",
  LifecycleTelemetryEmitShutdown: "appLifecycleTelemetry.emitShutdown",
  OtelRuntimeShutdown: "appOtelRuntime.shutdown",
  OtelRuntimeShutdownSettled: "appOtelRuntime.shutdown:settled",
  UnregisterDisabledDbIpc: "unregisterDisabledAgentDashboardDbIpcHandlers",
  GetUpdateCheckTimer: "getUpdateCheckTimer",
  ClearUpdateCheckTimer: "clearUpdateCheckTimer",
  TelemetryFlush: "observability.shutdown",
  CloudRegistrationStop: "cloudRegistration.stop",
  ServerStop: "server.stop",
  DesktopWindowDispose: "desktopWindow.dispose",
  TrayDispose: "tray.dispose",
} as const;
type Step = (typeof Step)[keyof typeof Step];

const AGENT_MONITOR_PHASE = "agentMonitor.stop";
const SHUTDOWN_SEQUENCE_TRIGGER: DesktopShutdownTrigger = "shutdown-sequence";

const EXPECTED_HAPPY_PATH: readonly Step[] = [
  Step.RuntimeBeginClosing,
  Step.ReleaseSignIn,
  Step.ReleaseSignInSettled,
  Step.DisposeAuthSessionLaneRecovery,
  Step.RealtimeHostDispose,
  Step.StopAgentCapture,
  Step.StopAgentCaptureSettled,
  Step.CostReconciliationStop,
  Step.TranscriptSyncQuiesce,
  Step.TranscriptSyncQuiesceSettled,
  Step.RuntimeClose,
  Step.RuntimeCloseSettled,
  Step.UpdateTelemetryFlush,
  Step.LifecycleTelemetryStop,
  Step.LifecycleTelemetryEmitShutdown,
  Step.OtelRuntimeShutdown,
  Step.OtelRuntimeShutdownSettled,
  Step.UnregisterDisabledDbIpc,
  Step.GetUpdateCheckTimer,
  Step.ClearUpdateCheckTimer,
  Step.TelemetryFlush,
  Step.CloudRegistrationStop,
  Step.StopAgentCapture,
  Step.StopAgentCaptureSettled,
  Step.ServerStop,
  Step.DesktopWindowDispose,
  Step.TrayDispose,
];

type HarnessOptions = {
  laneOutcome?: QuiesceOutcome;
  withoutTranscriptSync?: boolean;
  stopAgentCapture?: (invocation: number) => Promise<void>;
  onStep?: (step: Step) => void;
  dropRuntimeAfterCapture?: boolean;
  withoutRuntime?: boolean;
  applyingUpdate?: { value: boolean };
  packagedUpdateVersion?: { value: string | undefined };
  otelShutdownGate?: (calls: readonly Step[]) => Promise<void>;
  releaseSignInGate?: () => Promise<void>;
};

type Harness = {
  deps: DesktopApplicationShutdownDeps;
  calls: Step[];
  shutdownDiagnostics: DesktopShutdownDiagnostics[];
  restartInitiatedVersions: (string | undefined)[];
  installStartedVersions: (string | undefined)[];
  appOtelRuntime: DesktopOtelRuntime;
  otelExceptions: unknown[];
};

function createHarness(options: HarnessOptions = {}): Harness {
  const calls: Step[] = [];
  const shutdownDiagnostics: DesktopShutdownDiagnostics[] = [];
  const applyingUpdate = options.applyingUpdate ?? { value: false };
  const packagedUpdateVersion = options.packagedUpdateVersion ?? {
    value: undefined as string | undefined,
  };
  const restartInitiatedVersions: (string | undefined)[] = [];
  const installStartedVersions: (string | undefined)[] = [];
  let captureInvocations = 0;
  let runtimeDropped = options.withoutRuntime === true;

  const record = (step: Step): void => {
    calls.push(step);
    options.onStep?.(step);
  };

  Observability.init({
    telemetrySend: (event) => {
      const diagnostics = event.diagnostics?.desktopShutdown;
      if (diagnostics) {
        shutdownDiagnostics.push(diagnostics);
      }
    },
    telemetryFlush: () => {
      record(Step.TelemetryFlush);
      return Promise.resolve();
    },
  });

  const runtime = {
    beginClosing: () => record(Step.RuntimeBeginClosing),
    close: async () => {
      record(Step.RuntimeClose);
      await settleLater();
      record(Step.RuntimeCloseSettled);
    },
  } as AgentDashboardDesignSystemRuntime;

  const otelExceptions: unknown[] = [];
  const appOtelRuntime = {
    emitAppExceptionEvent: (input: DesktopAppExceptionEventInput) => {
      otelExceptions.push(input.error);
    },
    flush: () => Promise.resolve(),
    shutdown: async () => {
      record(Step.OtelRuntimeShutdown);
      await (options.otelShutdownGate?.(calls) ?? settleLater());
      record(Step.OtelRuntimeShutdownSettled);
    },
  } as DesktopOtelRuntime;

  const deps: DesktopApplicationShutdownDeps = {
    getAgentDashboardRuntime: () => (runtimeDropped ? null : runtime),
    releaseSignIn: async () => {
      record(Step.ReleaseSignIn);
      await (options.releaseSignInGate?.() ?? settleLater());
      record(Step.ReleaseSignInSettled);
    },
    disposeAuthSessionLaneRecovery: () =>
      record(Step.DisposeAuthSessionLaneRecovery),
    stopAgentCapture: async () => {
      const invocation = captureInvocations;
      captureInvocations += 1;
      record(Step.StopAgentCapture);
      if (options.dropRuntimeAfterCapture) {
        runtimeDropped = true;
      }
      await settleLater();
      await options.stopAgentCapture?.(invocation);
      record(Step.StopAgentCaptureSettled);
    },
    costReconciliation: {
      stop: () => record(Step.CostReconciliationStop),
    } as CostReconciliationService,
    transcriptSync: options.withoutTranscriptSync
      ? null
      : {
          quiesce: async () => {
            record(Step.TranscriptSyncQuiesce);
            await settleLater();
            record(Step.TranscriptSyncQuiesceSettled);
            return options.laneOutcome ?? QuiesceOutcome.Drained;
          },
        },
    updateTelemetry: {
      checked: () => undefined,
      checkFailed: () => undefined,
      available: () => undefined,
      downloadStarted: () => undefined,
      downloadSucceeded: () => undefined,
      downloadFailed: () => undefined,
      installBlocked: () => undefined,
      installStarted: (toVersion) => {
        installStartedVersions.push(toVersion);
        record(Step.UpdateTelemetryInstallStarted);
      },
      restartInitiated: (toVersion) => {
        restartInitiatedVersions.push(toVersion);
        record(Step.UpdateTelemetryRestartInitiated);
      },
      onBoot: () => {
        throw new Error("update telemetry must not reconcile a boot on quit");
      },
      flushPendingTerminalRecord: () => record(Step.UpdateTelemetryFlush),
    },
    getUpdateRestartTargetVersion: () => packagedUpdateVersion.value,
    appLifecycleTelemetry: {
      start: () => {
        throw new Error("lifecycle telemetry must not be started on quit");
      },
      stop: () => record(Step.LifecycleTelemetryStop),
      emitShutdown: () => record(Step.LifecycleTelemetryEmitShutdown),
    },
    appOtelRuntime,
    unregisterDisabledAgentDashboardDbIpcHandlers: () =>
      record(Step.UnregisterDisabledDbIpc),
    getUpdateCheckTimer: () => {
      record(Step.GetUpdateCheckTimer);
      return null;
    },
    clearUpdateCheckTimer: () => record(Step.ClearUpdateCheckTimer),
    cloudRegistration: {
      stop: () => record(Step.CloudRegistrationStop),
    },
    realtimeHost: { dispose: () => record(Step.RealtimeHostDispose) },
    server: {
      stop: () => {
        record(Step.ServerStop);
        return Promise.resolve();
      },
    } as DesktopGatewayServer,
    desktopWindow: {
      dispose: () => record(Step.DesktopWindowDispose),
    } as DesktopWindow,
    tray: { dispose: () => record(Step.TrayDispose) } as DesktopTray,
    isApplyingUpdate: () => applyingUpdate.value,
    log: () => undefined,
    logWarning: () => undefined,
  };

  return {
    deps,
    calls,
    shutdownDiagnostics,
    restartInitiatedVersions,
    installStartedVersions,
    appOtelRuntime,
    otelExceptions,
  };
}

function settleLater(): Promise<void> {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

type OrderRequirement = readonly [earlier: Step, later: Step, reason: string];

function orderViolations(
  calls: readonly Step[],
  requirements: readonly OrderRequirement[]
): string[] {
  const recorded = `recorded: ${calls.join(" -> ")}`;
  const violations: string[] = [];
  for (const [earlier, later, reason] of requirements) {
    const earlierIndex = calls.indexOf(earlier);
    const laterIndex = calls.indexOf(later);
    if (earlierIndex === -1) {
      violations.push(`${earlier} never ran (${recorded})`);
    } else if (laterIndex === -1) {
      violations.push(`${later} never ran (${recorded})`);
    } else if (earlierIndex > laterIndex) {
      violations.push(
        `${earlier} must run before ${later} — ${reason} (${recorded})`
      );
    }
  }
  return violations;
}

afterEach(() => {
  vi.useRealTimers();
  Observability.reset();
  processExceptionTelemetryBridge.clearRuntime();
});

describe("runDesktopApplicationShutdown ordering", () => {
  test("drives the whole teardown in one fixed order", async () => {
    const harness = createHarness();

    const result: ShutdownResult = await runDesktopApplicationShutdown(
      harness.deps
    );

    assert.equal(result, "clean");
    assert.deepEqual(harness.calls, EXPECTED_HAPPY_PATH);
  });

  test("ISS-4713: opens the db-host shutdown window before any teardown", async () => {
    const harness = createHarness();

    await runDesktopApplicationShutdown(harness.deps);

    assert.equal(
      harness.calls[0],
      Step.RuntimeBeginClosing,
      "beginClosing must be the first thing shutdown does; behind any teardown step, a db-host exit is relabelled as an unexpected exit"
    );
    assert.deepEqual(
      orderViolations(harness.calls, [
        [
          Step.RuntimeBeginClosing,
          Step.StopAgentCapture,
          "the capture teardown still drives db-host writes",
        ],
        [
          Step.RuntimeBeginClosing,
          Step.RuntimeClose,
          "close() runs the bounded db-host drain inside the intentional-shutdown window",
        ],
      ]),
      []
    );
  });

  test("ISS-4623: drops the auth-session lane-recovery seam before the lanes stop", async () => {
    const harness = createHarness();

    await runDesktopApplicationShutdown(harness.deps);

    assert.deepEqual(
      orderViolations(harness.calls, [
        [
          Step.DisposeAuthSessionLaneRecovery,
          Step.StopAgentCapture,
          "an auth-state notification arriving after lane stop re-arms a given-up lane during teardown",
        ],
        [
          Step.DisposeAuthSessionLaneRecovery,
          Step.TranscriptSyncQuiesce,
          "a re-arm during the drain would put new work back in the air",
        ],
      ]),
      []
    );
  });

  test("ISS-4903: drains the sync lanes before the db-host proxy is closed", async () => {
    const harness = createHarness();

    await runDesktopApplicationShutdown(harness.deps);

    assert.deepEqual(
      orderViolations(harness.calls, [
        [
          Step.TranscriptSyncQuiesceSettled,
          Step.RuntimeClose,
          "a tick already in the air lands its write on an already-disposed db-host proxy",
        ],
        [
          Step.StopAgentCaptureSettled,
          Step.TranscriptSyncQuiesce,
          "the drain is only bounded once the lane timers have stopped issuing new work",
        ],
        [
          Step.RuntimeCloseSettled,
          Step.LifecycleTelemetryStop,
          "close() runs the bounded db-host drain itself, so the teardown behind it must not start while that drain is still in the air",
        ],
      ]),
      []
    );
  });

  test("a lane that drained leaves the verdict clean and reports nothing", async () => {
    const harness = createHarness({ laneOutcome: QuiesceOutcome.Drained });

    const result = await runDesktopApplicationShutdown(harness.deps);

    assert.equal(result, "clean");
    assert.deepEqual(harness.shutdownDiagnostics, []);
  });

  test("an un-quiesced lane is seeded into the phase sequence, not swallowed", async () => {
    const harness = createHarness({ laneOutcome: QuiesceOutcome.TimedOut });

    const result = await runDesktopApplicationShutdown(harness.deps);

    assert.equal(result, "timed_out");
    assert.equal(harness.shutdownDiagnostics.length, 1);
    const [diagnostics] = harness.shutdownDiagnostics;
    assert.equal(
      diagnostics?.phase,
      TRANSCRIPT_SYNC_LANE_NAME,
      "the lane that did not drain is the earliest incomplete phase and must be the one reported"
    );
    assert.equal(diagnostics?.result, "timed_out");
    assert.equal(diagnostics?.trigger, SHUTDOWN_SEQUENCE_TRIGGER);
    assert.equal(harness.calls.at(-1), Step.TrayDispose);
  });

  test("no dashboard runtime at all is not an error", async () => {
    const harness = createHarness({ withoutRuntime: true });

    const result = await runDesktopApplicationShutdown(harness.deps);

    assert.equal(result, "clean");
    assert.ok(!harness.calls.includes(Step.RuntimeBeginClosing));
    assert.ok(!harness.calls.includes(Step.RuntimeClose));
    assert.equal(harness.calls[0], Step.ReleaseSignIn);
    assert.equal(harness.calls.at(-1), Step.TrayDispose);
  });

  test("no lane wired at all drains vacuously", async () => {
    const harness = createHarness({ withoutTranscriptSync: true });

    const result = await runDesktopApplicationShutdown(harness.deps);

    assert.equal(result, "clean");
    assert.ok(!harness.calls.includes(Step.TranscriptSyncQuiesce));
    assert.deepEqual(harness.shutdownDiagnostics, []);
  });

  test("ISS-11345: a sign-in release that never settles cannot hold the quit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reached = deferred();
    const harness = createHarness({
      releaseSignInGate: () => {
        reached.resolve();
        return new Promise(() => undefined);
      },
    });

    const shutdown = runDesktopApplicationShutdown(harness.deps);
    await reached.promise;
    await vi.advanceTimersByTimeAsync(SIGN_IN_RELEASE_BUDGET_MS);

    assert.equal(await shutdown, "clean");
    assert.ok(!harness.calls.includes(Step.ReleaseSignInSettled));
    assert.equal(harness.calls.at(-1), Step.TrayDispose);
  }, 10_000);
});

describe("runDesktopApplicationShutdown failure reporting", () => {
  const rejectOnPhaseInvocation = (message: string) => (invocation: number) =>
    invocation === 0 ? Promise.resolve() : Promise.reject(new Error(message));

  test("stamps duringUpdate from the update flag as it stands when the failure is reported", async () => {
    const errorMessage = "agent capture stop failed";
    const applyingUpdate = { value: false };
    const harness = createHarness({
      applyingUpdate,
      stopAgentCapture: rejectOnPhaseInvocation(errorMessage),
      onStep: (step) => {
        if (step === Step.CloudRegistrationStop) {
          applyingUpdate.value = true;
        }
      },
    });

    assert.equal(applyingUpdate.value, false, "flag starts down");
    const result = await runDesktopApplicationShutdown(harness.deps);

    assert.equal(result, "failed");
    assert.equal(harness.shutdownDiagnostics.length, 1);
    const [diagnostics] = harness.shutdownDiagnostics;
    assert.equal(diagnostics?.duringUpdate, true);
    assert.equal(diagnostics?.phase, AGENT_MONITOR_PHASE);
    assert.equal(diagnostics?.result, "failed");
    assert.equal(diagnostics?.trigger, SHUTDOWN_SEQUENCE_TRIGGER);
    assert.equal(diagnostics?.error, errorMessage);
  });

  test("an update-triggered quit persists the restart expectation before the OTel flush", async () => {
    const harness = createHarness({
      applyingUpdate: { value: true },
      packagedUpdateVersion: { value: "0.16.1451" },
    });

    await runDesktopApplicationShutdown(harness.deps);

    assert.deepEqual(harness.restartInitiatedVersions, ["0.16.1451"]);
    assert.deepEqual(harness.installStartedVersions, ["0.16.1451"]);
    const flushIndex = harness.calls.indexOf(Step.UpdateTelemetryFlush);
    const restartIndex = harness.calls.indexOf(
      Step.UpdateTelemetryRestartInitiated
    );
    const otelShutdownIndex = harness.calls.indexOf(Step.OtelRuntimeShutdown);
    assert.notEqual(restartIndex, -1, "the restart record was never emitted");
    assert.equal(
      restartIndex < otelShutdownIndex,
      true,
      "restart_initiated was emitted after the OTel runtime shut down"
    );
    assert.equal(
      flushIndex < restartIndex,
      true,
      "the pending attempt was settled AFTER this quit armed a new one"
    );
  });

  test("a quit that is not applying an update emits no restart expectation", async () => {
    const harness = createHarness();

    await runDesktopApplicationShutdown(harness.deps);

    assert.deepEqual(harness.restartInitiatedVersions, []);
    assert.deepEqual(harness.installStartedVersions, []);
    assert.equal(
      harness.calls.includes(Step.UpdateTelemetryRestartInitiated),
      false
    );
  });

  test("stamps duringUpdate false for the same failure outside an update", async () => {
    const harness = createHarness({
      stopAgentCapture: rejectOnPhaseInvocation("agent capture stop failed"),
    });

    const result = await runDesktopApplicationShutdown(harness.deps);

    assert.equal(result, "failed");
    assert.equal(harness.shutdownDiagnostics[0]?.duringUpdate, false);
  });

  test("a rejecting pre-sequence step is escalated, never reported as clean", async () => {
    const errorMessage = "capture teardown exploded";
    const harness = createHarness({
      stopAgentCapture: () => Promise.reject(new Error(errorMessage)),
    });

    await assert.rejects(runDesktopApplicationShutdown(harness.deps), {
      message: errorMessage,
    });
    assert.deepEqual(harness.shutdownDiagnostics, []);
    assert.ok(!harness.calls.includes(Step.TrayDispose));
  });
});

describe("runDesktopApplicationShutdown crash-telemetry bridge", () => {
  test("unbinds the exception bridge from the runtime it just shut down", async () => {
    const harness = createHarness();
    processExceptionTelemetryBridge.bindRuntime(harness.appOtelRuntime);
    processExceptionTelemetryBridge.markRuntimeStarted();
    processExceptionTelemetryBridge.emitProcessException(
      new Error("crash before shutdown")
    );
    assert.equal(harness.otelExceptions.length, 1);

    await runDesktopApplicationShutdown(harness.deps);
    processExceptionTelemetryBridge.emitProcessException(
      new Error("crash after shutdown")
    );

    assert.equal(
      harness.otelExceptions.length,
      1,
      "a crash after teardown must not be emitted through the OTel runtime shutdown already tore down"
    );
  });

  test("keeps the bridge bound until the OTel drain it is tearing down has settled", async () => {
    const crashDuringOtelShutdown = new Error("crash during otel shutdown");
    let callsDuringDrain: readonly Step[] = [];
    const harness = createHarness({
      otelShutdownGate: async (calls) => {
        await settleLater();
        await settleLater();
        callsDuringDrain = [...calls];
        processExceptionTelemetryBridge.emitProcessException(
          crashDuringOtelShutdown
        );
      },
    });
    processExceptionTelemetryBridge.bindRuntime(harness.appOtelRuntime);
    processExceptionTelemetryBridge.markRuntimeStarted();

    await runDesktopApplicationShutdown(harness.deps);

    assert.deepEqual(harness.otelExceptions, [crashDuringOtelShutdown]);
    assert.equal(
      callsDuringDrain.at(-1),
      Step.OtelRuntimeShutdown,
      "no phase behind the OTel drain may run while that drain is still in flight"
    );
  });
});

describe("runDesktopApplicationShutdown runtime handle", () => {
  test("re-reads the runtime after capture teardown instead of holding a stale handle", async () => {
    const harness = createHarness({ dropRuntimeAfterCapture: true });

    const result = await runDesktopApplicationShutdown(harness.deps);

    assert.equal(result, "clean");
    assert.ok(harness.calls.includes(Step.RuntimeBeginClosing));
    assert.ok(
      !harness.calls.includes(Step.RuntimeClose),
      "close() must not be driven through a handle the application already dropped"
    );
  });
});
