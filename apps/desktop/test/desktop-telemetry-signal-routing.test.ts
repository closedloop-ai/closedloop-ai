import assert from "node:assert/strict";
import {
  AuthOutcome,
  AuthReason,
  DeadEndPhase,
  DeadEndReason,
  DeadEndRetryOutcome,
  DeadEndState,
  DeadEndTreatment,
  ImportGroupLabel,
  ImportHealthEvent,
  ImportIngestFailure,
  ImportOutcome,
  OnboardingAnalyticsDropReason,
  OnboardingConsentLevel,
  OnboardingEvent,
  OnboardingStep,
  UpdateEvent,
  UpdateFailureReason,
} from "@closedloop-ai/telemetry-contract/app";
import {
  AppBootFailureKind,
  AppBootFailureOutcome,
} from "@closedloop-ai/telemetry-contract/app-boot-failure-kind";
import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { GenAiOperationName } from "@closedloop-ai/telemetry-contract/gen-ai";
import { DeadEndRateRecordName } from "@closedloop-ai/telemetry-contract/ipc";
import { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import {
  SyncLane,
  SyncOutcome,
  SyncPayloadShaping,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { OnboardingAnalyticsEvent } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  type KeylessTelemetrySignal,
  KeylessTelemetrySignal as Signal,
} from "@repo/shared-platform/keyless-telemetry";
import { afterEach, test } from "vitest";
import type { DesktopOtelRuntime } from "../src/main/telemetry/app-otel-runtime.js";
import type { DesktopImportHealthEventInput } from "../src/main/telemetry/app-otel-runtime-import-health.js";
import { DesktopIpcOperation } from "../src/main/telemetry/app-otel-runtime-ipc.js";
import {
  DesktopAppLifecycleEvent,
  DesktopAppOperatingMode,
} from "../src/main/telemetry/app-otel-runtime-lifecycle.js";
import { ONBOARDING_DISCARD_EVENT_NAME } from "../src/main/telemetry/app-otel-runtime-onboarding-discard.js";
import {
  recordIpcCall,
  recordRenderedDeadEnd,
} from "../src/main/telemetry/dead-end-rate-record.js";
import { createDeadEndTelemetryRecorder } from "../src/main/telemetry/dead-end-telemetry-recorder.js";
import {
  DesktopTelemetryRecord,
  DesktopTelemetryRecordByEmitter,
  DesktopTelemetrySignalRouting,
} from "../src/main/telemetry/desktop-telemetry-signal-routing.js";
import { SourceTimeoutStage } from "../src/shared/ingest-quarantine-contract.js";
import { createTrackedRuntimeFactory } from "./app-otel-runtime-test-helpers.js";

const BATCH_ID = "0189d4c4-1b2a-4c3d-8e4f-5a6b7c8d9e0f";

const IMPORT_HEALTH_EMITTER = "emitImportHealthEvent";

type CapturedExport = { signal: KeylessTelemetrySignal; body: Uint8Array };

type WireCase = {
  record: DesktopTelemetryRecord;
  label?: string;
  wireName: string;
  emit: (runtime: DesktopOtelRuntime) => void;
  attributes: readonly string[];
};

const CASES: readonly WireCase[] = [
  {
    record: DesktopTelemetryRecord.AppLifecycleHeartbeat,
    wireName: "app.lifecycle",
    emit: (runtime) =>
      runtime.emitAppLifecycleEvent({
        event: DesktopAppLifecycleEvent.Heartbeat,
        operatingMode: DesktopAppOperatingMode.SinglePlayer,
      }),
    attributes: [
      TelemetryAttribute.AppLifecycleEvent,
      TelemetryAttribute.AppOperatingMode,
    ],
  },
  {
    record: DesktopTelemetryRecord.AppLifecycleTransition,
    wireName: "app.lifecycle",
    emit: (runtime) =>
      runtime.emitAppLifecycleEvent({
        event: DesktopAppLifecycleEvent.Start,
        operatingMode: DesktopAppOperatingMode.Multiplayer,
        organizationId: "org_0123456789abcdef",
      }),
    attributes: [
      TelemetryAttribute.AppLifecycleEvent,
      TelemetryAttribute.AppOperatingMode,
      TelemetryAttribute.AppOrganizationId,
    ],
  },
  {
    record: DesktopTelemetryRecord.AppException,
    label: "app.exception (sanitized at emit)",
    wireName: "exception",
    emit: (runtime) =>
      runtime.emitAppExceptionEvent({
        error: new TypeError("probe"),
        origin: AppExceptionOrigin.Main,
        bootFailureKind: AppBootFailureKind.ModuleResolution,
        bootFailureOutcome: AppBootFailureOutcome.Failed,
      }),
    attributes: [
      TelemetryAttribute.ExceptionType,
      TelemetryAttribute.AppExceptionOrigin,
      TelemetryAttribute.AppBootFailureKind,
      TelemetryAttribute.AppBootFailureOutcome,
    ],
  },
  {
    record: DesktopTelemetryRecord.AppException,
    label: "app.exception (sanitized at capture)",
    wireName: "exception",
    emit: (runtime) =>
      runtime.emitSanitizedAppExceptionEvent({
        [TelemetryAttribute.ExceptionType]: "TypeError",
        [TelemetryAttribute.AppExceptionOrigin]: AppExceptionOrigin.Main,
      }),
    attributes: [
      TelemetryAttribute.ExceptionType,
      TelemetryAttribute.AppExceptionOrigin,
    ],
  },
  {
    record: DesktopTelemetryRecord.IpcPerf,
    wireName: "ipc.list",
    emit: (runtime) =>
      runtime.emitIpcPerfEvent({
        operation: "list",
        startTimeUnixMs: Date.now() - 10,
        durationMs: 10,
        payloadBytes: 1,
        resultCount: 1,
        sessionCount: 1,
      }),
    attributes: [
      TelemetryAttribute.IpcOperation,
      TelemetryAttribute.IpcResultCount,
      TelemetryAttribute.IpcPayloadBytes,
      TelemetryAttribute.IpcSessionCount,
    ],
  },
  {
    record: DesktopTelemetryRecord.DeadEndRate,
    label: "dead_end.rate (IPC call)",
    wireName: DeadEndRateRecordName,
    emit: () => recordIpcCall(DesktopIpcOperation.List),
    attributes: [TelemetryAttribute.IpcOperation],
  },
  {
    record: DesktopTelemetryRecord.DeadEndRate,
    label: "dead_end.rate (dead end)",
    wireName: DeadEndRateRecordName,
    emit: () => recordRenderedDeadEnd(),
    attributes: [TelemetryAttribute.DeadEndPhase],
  },
  {
    record: DesktopTelemetryRecord.DeadEndRate,
    label: "dead_end.rate (from the dead-end recorder)",
    wireName: DeadEndRateRecordName,
    emit: () =>
      createDeadEndTelemetryRecorder({ emit: () => false }).record({
        treatment: DeadEndTreatment.SessionDetailNotFound,
        phase: DeadEndPhase.Rendered,
        state: DeadEndState.TrueZero,
        reason: DeadEndReason.Absent,
        retryOffered: false,
        retryAttempt: 0,
      }),
    attributes: [],
  },
  {
    record: DesktopTelemetryRecord.SyncBatch,
    wireName: "sync.batch",
    emit: (runtime) =>
      runtime.emitSyncBatchEvent({
        outcome: SyncOutcome.Failure,
        lane: SyncLane.InvocationParts,
        reason: SyncReason.TransportError,
        attempt: 2,
        payloadShaping: SyncPayloadShaping.ChunkedHead,
        deadLetteredCount: 3,
        batchId: BATCH_ID,
        sessionCount: 4,
        payloadBytes: 100,
        latencyMs: 50,
      }),
    attributes: [
      TelemetryAttribute.SyncOutcome,
      TelemetryAttribute.SyncLane,
      TelemetryAttribute.SyncReason,
      TelemetryAttribute.SyncAttempt,
      TelemetryAttribute.SyncPayloadShaping,
      TelemetryAttribute.SyncDeadLetteredCount,
    ],
  },
  {
    record: DesktopTelemetryRecord.ImportHealth,
    label: "import.health (pass)",
    wireName: "import.health",
    emit: (runtime) =>
      runtime.emitImportHealthEvent({
        kind: ImportHealthEvent.Pass,
        outcome: ImportOutcome.Imported,
        sessionsIncomplete: 0,
        sessionsPendingRevision: 0,
        quarantinedByStage: {
          [SourceTimeoutStage.Parse]: 0,
          [SourceTimeoutStage.Import]: 0,
        },
      }),
    attributes: [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportOutcome,
      TelemetryAttribute.ImportSessionsIncomplete,
      TelemetryAttribute.ImportSessionsPendingRevision,
      TelemetryAttribute.ImportSourcesQuarantinedParse,
      TelemetryAttribute.ImportSourcesQuarantinedImport,
    ],
  },
  {
    record: DesktopTelemetryRecord.ImportHealth,
    label: "import.group_failed",
    wireName: "import.group_failed",
    emit: (runtime) =>
      runtime.emitImportHealthEvent({
        kind: ImportHealthEvent.GroupFailed,
        groupLabel: ImportGroupLabel.Events,
        count: 2,
      }),
    attributes: [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportGroupLabel,
      TelemetryAttribute.ImportGroupFailedCount,
    ],
  },
  {
    record: DesktopTelemetryRecord.ImportHealth,
    label: "import.ingest_failed",
    wireName: "import.ingest_failed",
    emit: (runtime) =>
      runtime.emitImportHealthEvent({
        kind: ImportHealthEvent.IngestFailed,
        reason: ImportIngestFailure.SourceParseThrew,
        count: 3,
      }),
    attributes: [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportIngestFailure,
      TelemetryAttribute.ImportIngestFailedCount,
    ],
  },
  {
    record: DesktopTelemetryRecord.ImportHealth,
    label: "import.sources_remaining",
    wireName: "import.sources_remaining",
    emit: (runtime) =>
      runtime.emitImportHealthEvent({
        kind: ImportHealthEvent.SourcesRemaining,
        harness: TelemetryHarnessName.Claude,
        sourcesRemaining: 5,
      }),
    attributes: [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.HarnessName,
      TelemetryAttribute.ImportSourcesRemaining,
    ],
  },
  {
    record: DesktopTelemetryRecord.ImportHealth,
    label: "import.harness_not_advancing",
    wireName: "import.harness_not_advancing",
    emit: (runtime) =>
      runtime.emitImportHealthEvent({
        kind: ImportHealthEvent.HarnessNotAdvancing,
        harness: TelemetryHarnessName.Codex,
        sourcesRemaining: 1,
      }),
    attributes: [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.HarnessName,
      TelemetryAttribute.ImportSourcesRemaining,
    ],
  },
  {
    record: DesktopTelemetryRecord.ImportHealth,
    label: "import.watch_lost",
    wireName: "import.watch_lost",
    emit: (runtime) =>
      runtime.emitImportHealthEvent({
        kind: ImportHealthEvent.WatchLost,
        harness: TelemetryHarnessName.Copilot,
      }),
    attributes: [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.HarnessName,
    ],
  },
  {
    record: DesktopTelemetryRecord.ImportHealth,
    label: "import.materialize_failed",
    wireName: "import.materialize_failed",
    emit: (runtime) =>
      runtime.emitImportHealthEvent({
        kind: ImportHealthEvent.MaterializeFailed,
        harness: TelemetryHarnessName.OpenCode,
      }),
    attributes: [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.HarnessName,
    ],
  },
  {
    record: DesktopTelemetryRecord.ImportHealth,
    label: "import.materialize_timed_out",
    wireName: "import.materialize_timed_out",
    emit: (runtime) =>
      runtime.emitImportHealthEvent({
        kind: ImportHealthEvent.MaterializeTimedOut,
        harness: TelemetryHarnessName.OpenCode,
      }),
    attributes: [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.HarnessName,
    ],
  },
  {
    record: DesktopTelemetryRecord.Onboarding,
    wireName: "onboarding.lifecycle",
    emit: (runtime) =>
      runtime.emitOnboardingEvent({
        step: OnboardingStep.Auth,
        event: OnboardingEvent.ConsentRecorded,
        consentLevel: OnboardingConsentLevel.Full,
      }),
    attributes: [
      TelemetryAttribute.OnboardingEvent,
      TelemetryAttribute.OnboardingStep,
      TelemetryAttribute.OnboardingConsentLevel,
    ],
  },
  {
    record: DesktopTelemetryRecord.OnboardingDiscard,
    wireName: ONBOARDING_DISCARD_EVENT_NAME,
    emit: (runtime) =>
      runtime.emitOnboardingDiscardEvent({
        reason: OnboardingAnalyticsDropReason.UserSignedOut,
        originalEvent: OnboardingAnalyticsEvent.StepViewed,
        step: OnboardingPhase.SyncPolicy,
        flowId: "90069504-7d38-4678-9e99-88637ed9333a",
        queueAgeMs: 2000,
      }),
    attributes: [
      TelemetryAttribute.OnboardingAnalyticsAction,
      TelemetryAttribute.OnboardingAnalyticsReason,
      TelemetryAttribute.OnboardingAnalyticsOriginalEvent,
      TelemetryAttribute.OnboardingAnalyticsStep,
      TelemetryAttribute.OnboardingAnalyticsFlowId,
      TelemetryAttribute.DurationMs,
    ],
  },
  {
    record: DesktopTelemetryRecord.UpdateLifecycle,
    wireName: "update.lifecycle",
    emit: (runtime) =>
      runtime.emitUpdateEvent({
        event: UpdateEvent.DownloadFailed,
        fromVersion: "1.0.0",
        toVersion: "1.1.0",
        failureReason: UpdateFailureReason.DownloadError,
        bootAttempts: 1,
        currentVersionAgeDays: 4,
      }),
    attributes: [
      TelemetryAttribute.UpdateEvent,
      TelemetryAttribute.UpdateFailureReason,
      TelemetryAttribute.UpdateBootAttempts,
      TelemetryAttribute.UpdateCurrentVersionAgeDays,
      TelemetryAttribute.UpdateFromVersion,
      TelemetryAttribute.UpdateToVersion,
    ],
  },
  {
    record: DesktopTelemetryRecord.DeadEnd,
    wireName: "dead_end.treatment",
    emit: (runtime) =>
      runtime.emitDeadEndEvent({
        treatment: DeadEndTreatment.SessionsListStalled,
        phase: DeadEndPhase.RetrySettled,
        state: DeadEndState.Unavailable,
        reason: DeadEndReason.FetchFailed,
        retryOffered: true,
        retryAttempt: 1,
        retryOutcome: DeadEndRetryOutcome.StillDeadEnd,
      }),
    attributes: [
      TelemetryAttribute.DeadEndTreatment,
      TelemetryAttribute.DeadEndPhase,
      TelemetryAttribute.DeadEndState,
      TelemetryAttribute.DeadEndReason,
      TelemetryAttribute.DeadEndRetryOutcome,
      TelemetryAttribute.DeadEndRetryOffered,
      TelemetryAttribute.DeadEndRetryAttempt,
    ],
  },
  {
    record: DesktopTelemetryRecord.AuthFailure,
    wireName: "auth.failure",
    emit: (runtime) =>
      runtime.emitAuthFailureEvent({
        outcome: AuthOutcome.TokenRejected,
        reason: AuthReason.RelayRejectedCredential,
      }),
    attributes: [TelemetryAttribute.AuthOutcome, TelemetryAttribute.AuthReason],
  },
  {
    record: DesktopTelemetryRecord.GenAiRequest,
    wireName: GenAiOperationName.Chat,
    emit: (runtime) =>
      runtime.emitGenAiRequestEvent({
        model: "claude-sonnet-4-5",
        inputTokens: 10,
        outputTokens: 20,
        cacheReadInputTokens: 30,
        cacheCreationInputTokens: 40,
        costUsd: 0.01,
        atUnixMs: Date.now(),
      }),
    attributes: [
      TelemetryAttribute.GenAiOperationName,
      TelemetryAttribute.GenAiRequestModel,
      TelemetryAttribute.GenAiUsageInputTokens,
      TelemetryAttribute.GenAiUsageOutputTokens,
      TelemetryAttribute.GenAiUsageCacheReadInputTokens,
      TelemetryAttribute.GenAiUsageCacheCreationInputTokens,
      TelemetryAttribute.GenAiCostUsage,
    ],
  },
];

const { createTestRuntime, resetTrackedRuntime } =
  createTrackedRuntimeFactory();

afterEach(resetTrackedRuntime);

async function startCapturingRuntime(
  captured: CapturedExport[]
): Promise<DesktopOtelRuntime> {
  const runtime = createTestRuntime({
    appVersion: "1.2.3",
    isPackaged: true,
    metricExportIntervalMs: 600_000,
    telemetryTransport: {
      start() {},
      stop() {},
      flush: () => Promise.resolve(),
      export: (signal, body) => {
        captured.push({ signal, body });
        return Promise.resolve(true);
      },
    },
  });
  await runtime.start();
  return runtime;
}

for (const wireCase of CASES) {
  test(`${wireCase.label ?? wireCase.record} reaches the OTLP wire on its declared signal`, async () => {
    const captured: CapturedExport[] = [];
    const runtime = await startCapturingRuntime(captured);

    wireCase.emit(runtime);
    await runtime.flush();

    const expectedSignal = DesktopTelemetrySignalRouting[wireCase.record];
    const payloads = captured
      .filter((entry) => entry.signal === expectedSignal)
      .map((entry) => Buffer.from(entry.body));
    assert.ok(
      payloads.length > 0,
      `${wireCase.record} produced no ${expectedSignal} export; signals seen: ${
        captured.map((entry) => entry.signal).join(", ") || "none"
      }`
    );

    const carrier = payloads.find((payload) =>
      payload.includes(wireCase.wireName)
    );
    assert.ok(
      carrier,
      `no ${expectedSignal} export carried "${wireCase.wireName}"`
    );
    for (const attribute of wireCase.attributes) {
      const namesakeOccurrences = attribute === wireCase.wireName ? 1 : 0;
      assert.ok(
        countOccurrences(carrier, attribute) > namesakeOccurrences,
        `"${attribute}" never reached the ${expectedSignal} payload for ${wireCase.record}`
      );
    }
  });
}

function countOccurrences(payload: Buffer, needle: string): number {
  let count = 0;
  let from = 0;
  let at = payload.indexOf(needle, from);
  while (at !== -1) {
    count += 1;
    from = at + needle.length;
    at = payload.indexOf(needle, from);
  }
  return count;
}

test("every declared record kind has a wire case", () => {
  const covered = new Set(CASES.map((wireCase) => wireCase.record));
  covered.add(DesktopTelemetryRecord.SyncBatchCount);
  const uncovered = Object.values(DesktopTelemetryRecord).filter(
    (record) => !covered.has(record)
  );

  assert.deepEqual(uncovered, []);
});

test("every emitter method has a wire case", () => {
  const driven = new Set<string>();
  const recorder = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property === "string") {
          driven.add(property);
        }
        return () => undefined;
      },
    }
  ) as DesktopOtelRuntime;

  for (const wireCase of CASES) {
    wireCase.emit(recorder);
  }

  const uncovered = Object.keys(DesktopTelemetryRecordByEmitter).filter(
    (emitter) => !driven.has(emitter)
  );

  assert.deepEqual(uncovered, []);
});

test("every ImportHealthEvent branch has a wire case", () => {
  const driven = new Set<string>();
  const recorder = new Proxy(
    {},
    {
      get: (_target, property) =>
        property === IMPORT_HEALTH_EMITTER
          ? (input: DesktopImportHealthEventInput) => {
              driven.add(input.kind);
            }
          : () => undefined,
    }
  ) as DesktopOtelRuntime;

  for (const wireCase of CASES) {
    wireCase.emit(recorder);
  }

  const uncovered = Object.values(ImportHealthEvent).filter(
    (kind) => !driven.has(kind)
  );

  assert.deepEqual(uncovered, []);
});

test("sync.batch.count reaches the metrics index even when the span does not", async () => {
  const captured: CapturedExport[] = [];
  const runtime = await startCapturingRuntime(captured);

  runtime.emitSyncBatchEvent({
    outcome: SyncOutcome.Failure,
    lane: SyncLane.SessionMetadata,
    batchId: "not-a-uuid",
  });
  await runtime.flush();

  assert.equal(
    captured.some((entry) => entry.signal === Signal.Traces),
    false,
    "a rejected sync.batch must not reach the traces index"
  );
  const metrics = captured
    .filter((entry) => entry.signal === Signal.Metrics)
    .map((entry) => Buffer.from(entry.body));
  assert.ok(
    metrics.some((payload) => payload.includes(TelemetryAttribute.SyncLane)),
    "sync.batch.count lost its lane when the span was rejected"
  );
});
