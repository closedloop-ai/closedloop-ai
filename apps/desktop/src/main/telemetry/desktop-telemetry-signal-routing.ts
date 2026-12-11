import { GenAiOperationName } from "@closedloop-ai/telemetry-contract/gen-ai";
import { DeadEndRateRecordName } from "@closedloop-ai/telemetry-contract/ipc";
import { KeylessTelemetrySignal } from "@repo/shared-platform/keyless-telemetry";
import type { DesktopOtelRuntime } from "./app-otel-runtime.js";
import { ONBOARDING_DISCARD_EVENT_NAME } from "./app-otel-runtime-onboarding-discard.js";

export const DesktopTelemetryRecord = {
  AppLifecycleHeartbeat: "app.lifecycle:heartbeat",
  AppLifecycleTransition: "app.lifecycle:transition",
  AppException: "exception",
  IpcPerf: "ipc.*",
  SyncBatch: "sync.batch",
  SyncBatchCount: "sync.batch.count",
  ImportHealth: "import.*",
  Onboarding: "onboarding.lifecycle",
  OnboardingDiscard: ONBOARDING_DISCARD_EVENT_NAME,
  UpdateLifecycle: "update.lifecycle",
  DeadEnd: "dead_end.treatment",
  DeadEndRate: DeadEndRateRecordName,
  AuthFailure: "auth.failure",
  GenAiRequest: GenAiOperationName.Chat,
} as const;

export type DesktopTelemetryRecord =
  (typeof DesktopTelemetryRecord)[keyof typeof DesktopTelemetryRecord];

export const DesktopTelemetrySignalRouting = {
  [DesktopTelemetryRecord.AppLifecycleHeartbeat]: KeylessTelemetrySignal.Logs,
  [DesktopTelemetryRecord.AppLifecycleTransition]:
    KeylessTelemetrySignal.Traces,
  [DesktopTelemetryRecord.AppException]: KeylessTelemetrySignal.Traces,
  [DesktopTelemetryRecord.IpcPerf]: KeylessTelemetrySignal.Traces,
  [DesktopTelemetryRecord.SyncBatch]: KeylessTelemetrySignal.Traces,
  [DesktopTelemetryRecord.SyncBatchCount]: KeylessTelemetrySignal.Metrics,
  [DesktopTelemetryRecord.ImportHealth]: KeylessTelemetrySignal.Logs,
  [DesktopTelemetryRecord.Onboarding]: KeylessTelemetrySignal.Logs,
  [DesktopTelemetryRecord.OnboardingDiscard]: KeylessTelemetrySignal.Logs,
  [DesktopTelemetryRecord.UpdateLifecycle]: KeylessTelemetrySignal.Logs,
  [DesktopTelemetryRecord.DeadEnd]: KeylessTelemetrySignal.Logs,
  [DesktopTelemetryRecord.DeadEndRate]: KeylessTelemetrySignal.Logs,
  [DesktopTelemetryRecord.AuthFailure]: KeylessTelemetrySignal.Logs,
  [DesktopTelemetryRecord.GenAiRequest]: KeylessTelemetrySignal.Traces,
} as const satisfies Record<DesktopTelemetryRecord, KeylessTelemetrySignal>;

export type DesktopTelemetryEmitMethod = Extract<
  keyof DesktopOtelRuntime,
  `emit${string}`
>;

export const DesktopTelemetryRecordByEmitter = {
  emitAppLifecycleEvent: [
    DesktopTelemetryRecord.AppLifecycleHeartbeat,
    DesktopTelemetryRecord.AppLifecycleTransition,
  ],
  emitAppExceptionEvent: [DesktopTelemetryRecord.AppException],
  emitSanitizedAppExceptionEvent: [DesktopTelemetryRecord.AppException],
  emitIpcPerfEvent: [DesktopTelemetryRecord.IpcPerf],
  emitSyncBatchEvent: [
    DesktopTelemetryRecord.SyncBatch,
    DesktopTelemetryRecord.SyncBatchCount,
  ],
  emitImportHealthEvent: [DesktopTelemetryRecord.ImportHealth],
  emitOnboardingEvent: [DesktopTelemetryRecord.Onboarding],
  emitOnboardingDiscardEvent: [DesktopTelemetryRecord.OnboardingDiscard],
  emitUpdateEvent: [DesktopTelemetryRecord.UpdateLifecycle],
  emitDeadEndEvent: [DesktopTelemetryRecord.DeadEnd],
  emitAuthFailureEvent: [DesktopTelemetryRecord.AuthFailure],
  emitGenAiRequestEvent: [DesktopTelemetryRecord.GenAiRequest],
} as const satisfies Record<
  DesktopTelemetryEmitMethod,
  readonly [DesktopTelemetryRecord, ...DesktopTelemetryRecord[]]
>;
