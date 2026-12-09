import {
  type AgentMonitorRuntimeStatusKind,
  AppTelemetrySchema,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { createEmit } from "@closedloop-ai/telemetry-contract/emit";
import { TelemetrySchemaName } from "@closedloop-ai/telemetry-contract/schema-name";
import {
  type SyncLane,
  SyncOutcome,
  type SyncPayloadShaping,
  type SyncReason,
  SyncTelemetrySchema,
} from "@closedloop-ai/telemetry-contract/sync";
import {
  type Attributes,
  type Context,
  context,
  SpanStatusCode as OTelSpanStatusCode,
  ROOT_CONTEXT,
  type Span,
  type SpanContext,
  trace,
} from "@opentelemetry/api";
import type { NodeSDK } from "@opentelemetry/sdk-node";
import {
  type DesktopExceptionTelemetryInput,
  type SanitizedDesktopExceptionAttributes,
  sanitizeDesktopException,
} from "../../shared/exception-sanitizer.js";
import {
  type DesktopOtelBufferedRecord,
  type RendererOtelBridgeRecord,
  RendererOtelExportFailureReason,
  type RendererOtelExportResult,
} from "../../shared/renderer-otel-bridge-constants.js";
import {
  hasSpanIdentity,
  normalizeAttributes,
} from "../../shared/renderer-otel-bridge-utils.js";
import {
  AUTH_FAILURE_LOGGER_NAME,
  buildAuthFailureRecord,
  type DesktopAuthFailureEventInput,
} from "../cloud/auth-failure-telemetry.js";
import type { DesktopTelemetryTransport } from "./api-otlp-telemetry-transport.js";
import {
  DEAD_END_LOGGER_NAME,
  type DesktopDeadEndEventInput,
  emitDeadEndRecord,
} from "./app-otel-runtime-dead-end.js";
import {
  type DesktopGenAiRequestEventInput,
  emitGenAiRequestSpan,
} from "./app-otel-runtime-gen-ai.js";
import {
  buildImportHealthRecord,
  type DesktopImportHealthEventInput,
  IMPORT_HEALTH_LOGGER_NAME,
} from "./app-otel-runtime-import-health.js";
import {
  buildDesktopIpcPerfAttributes,
  type DesktopIpcPerfEventInput,
} from "./app-otel-runtime-ipc.js";
import {
  DesktopAppLifecycleEvent,
  DesktopAppOperatingMode,
  type DesktopTelemetryExportCounts,
  telemetryExportCountAttributes,
} from "./app-otel-runtime-lifecycle.js";
import {
  buildOnboardingRecord,
  type DesktopOnboardingEventInput,
  ONBOARDING_LOGGER_NAME,
} from "./app-otel-runtime-onboarding.js";
import {
  buildOnboardingDiscardRecord,
  type DesktopOnboardingDiscardEventInput,
  ONBOARDING_DISCARD_LOGGER_NAME,
} from "./app-otel-runtime-onboarding-discard.js";
import {
  rebaseRendererRecords,
  resolveRendererIdentityContext,
} from "./app-otel-runtime-renderer-bridge.js";
import {
  isOtelSdkDisabled,
  startDesktopOtelSdk,
} from "./app-otel-runtime-sdk.js";
import { buildSyncBatchAttributes } from "./app-otel-runtime-sync-batch.js";
import {
  buildUpdateLifecycleRecord,
  type DesktopUpdateEventInput,
  UPDATE_LIFECYCLE_LOGGER_NAME,
} from "./app-otel-runtime-update.js";
import { createDesktopOtelLogEmitChannel } from "./desktop-otel-log-emit-channel.js";
import { exportRendererBridgeTraceRecords } from "./keyless-otlp-exporters.js";
import { DesktopOtelLocalBuffer } from "./local-buffer-otel-exporters.js";
import { recordSyncBatchOutcome } from "./sync-batch-counter.js";

export const DesktopOtelRuntimeState = {
  Idle: "idle",
  Disabled: "disabled",
  Starting: "starting",
  Started: "started",
  Failed: "failed",
  Shutdown: "shutdown",
} as const;

export type DesktopOtelRuntimeState =
  (typeof DesktopOtelRuntimeState)[keyof typeof DesktopOtelRuntimeState];

export type DesktopOtelRuntime = {
  start: () => Promise<void>;
  emitAppLifecycleEvent: (input: DesktopAppLifecycleEventInput) => void;
  emitAppExceptionEvent: (input: DesktopAppExceptionEventInput) => void;
  emitSanitizedAppExceptionEvent: (
    attributes: SanitizedDesktopExceptionAttributes,
    capturedAtUnixMs?: number
  ) => void;
  emitIpcPerfEvent: (input: DesktopIpcPerfEventInput) => void;
  emitSyncBatchEvent: (input: DesktopSyncBatchEventInput) => void;
  emitImportHealthEvent: (input: DesktopImportHealthEventInput) => void;
  emitOnboardingEvent: (input: DesktopOnboardingEventInput) => void;
  emitOnboardingDiscardEvent: (
    input: DesktopOnboardingDiscardEventInput
  ) => void;
  emitAuthFailureEvent: (input: DesktopAuthFailureEventInput) => boolean;
  emitDeadEndEvent: (input: DesktopDeadEndEventInput) => boolean;
  emitUpdateEvent: (input: DesktopUpdateEventInput) => boolean;
  emitGenAiRequestEvent: (input: DesktopGenAiRequestEventInput) => void;
  flush: () => Promise<void>;
  shutdown: () => Promise<void>;
  getBufferedRecords: () => DesktopOtelBufferedRecord[];
  resetBuffer: () => void;
  exportExternalRecords: (
    records: RendererOtelBridgeRecord[]
  ) => RendererOtelExportResult;
};

export type DesktopAppLifecycleEventInput = {
  event: DesktopAppLifecycleEvent;
  operatingMode: DesktopAppOperatingMode;
  organizationId?: string;
  agentMonitorRuntimeStatus?: AgentMonitorRuntimeStatusKind;
  telemetryExportCounts?: DesktopTelemetryExportCounts;
};

export type DesktopAppExceptionEventInput = DesktopExceptionTelemetryInput;

export const DesktopSyncBatchOutcome = SyncOutcome;

export type DesktopSyncBatchOutcome = SyncOutcome;

export type DesktopSyncBatchEventInput = {
  outcome: DesktopSyncBatchOutcome;
  payloadBytes?: number;
  latencyMs?: number;
  reason?: SyncReason;
  lane?: SyncLane;
  deadLetteredCount?: number;
  batchId?: string;
  sessionCount?: number;
  attempt?: number;
  payloadShaping?: SyncPayloadShaping;
  tilingStrippedSessionCount?: number;
  freshestSessionLagMs?: number;
};

export type SessionSyncBatchEvent = DesktopSyncBatchEventInput & {
  payloadBytes: number;
  durablyClearedRows?: number;
};

export type CreateDesktopOtelRuntimeOptions = {
  appVersion: string;
  env: NodeJS.ProcessEnv;
  getAppInstallationId: () => string | Promise<string>;
  getDeviceId?: () => string | Promise<string>;
  getOperatingMode?: () => DesktopAppOperatingMode;
  getOrganizationId?: () => string | undefined;
  isPackaged: boolean;
  bufferLimit?: number;
  metricExportIntervalMs?: number;
  setActivityRootTimeout?: (
    callback: () => void,
    delayMs: number
  ) => DesktopActivityRootTimerHandle;
  clearActivityRootTimeout?: (handle: DesktopActivityRootTimerHandle) => void;
  telemetryTransport?: DesktopTelemetryTransport;
};

const DEFAULT_BUFFER_LIMIT = 1000;
export const APP_LIFECYCLE_EVENT_NAME = "app.lifecycle";
export const APP_EXCEPTION_EVENT_NAME = "exception";
const SYNC_BATCH_EVENT_NAME = "sync.batch";
const APP_LIFECYCLE_LOGGER_NAME = "closedloop-desktop-app-lifecycle";
const APP_LIFECYCLE_TRACER_NAME = "closedloop-desktop-app-lifecycle";
const IPC_PERF_TRACER_NAME = "closedloop-desktop-ipc";
const IPC_PERF_SPAN_NAME_PREFIX = "ipc.";
export const DESKTOP_ACTIVITY_ROOT_MAX_AGE_MS = 5 * 60_000;
export const DESKTOP_ACTIVITY_ROOT_IDLE_TIMEOUT_MS = 30_000;
const DESKTOP_ACTIVITY_ROOT_TRACER_NAME = "closedloop-desktop-activity";
export const DESKTOP_ACTIVITY_ROOT_SPAN_NAME = "cl-desktop";
const SYNC_TRACER_NAME = "closedloop-desktop-sync";

export type DesktopActivityRootTimerHandle =
  | ReturnType<typeof setTimeout>
  | { unref?: () => void };

export function createDesktopOtelRuntime(
  options: CreateDesktopOtelRuntimeOptions
): DesktopOtelRuntime {
  const buffer = new DesktopOtelLocalBuffer(
    options.bufferLimit ?? DEFAULT_BUFFER_LIMIT
  );
  let state: DesktopOtelRuntimeState = DesktopOtelRuntimeState.Idle;
  let startPromise: Promise<void> | null = null;
  let sdk: NodeSDK | null = null;
  let resourceAttributesSnapshot: Attributes | null = null;
  const rendererTraceContexts = new Map<string, SpanContext>();
  let deviceIdSnapshot: string | undefined;
  let activityRoot: DesktopActivityRoot | null = null;
  let flushPendingSignals: (() => Promise<void>) | null = null;

  return {
    start() {
      if (
        state === DesktopOtelRuntimeState.Disabled ||
        state === DesktopOtelRuntimeState.Started ||
        state === DesktopOtelRuntimeState.Shutdown
      ) {
        return Promise.resolve();
      }
      if (startPromise) {
        return startPromise;
      }

      startPromise = startRuntime()
        .catch((error) => {
          sdk = null;
          deviceIdSnapshot = undefined;
          resourceAttributesSnapshot = null;
          flushPendingSignals = null;
          state = DesktopOtelRuntimeState.Failed;
          throw error;
        })
        .finally(() => {
          startPromise = null;
        });
      return startPromise;
    },
    emitAppLifecycleEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }

      try {
        const attributes = AppTelemetrySchema.parse({
          [TelemetryAttribute.AppLifecycleEvent]: input.event,
          [TelemetryAttribute.AppOperatingMode]: input.operatingMode,
          ...(input.organizationId
            ? { [TelemetryAttribute.AppOrganizationId]: input.organizationId }
            : {}),
          ...(input.agentMonitorRuntimeStatus
            ? {
                [TelemetryAttribute.AppAgentMonitorRuntimeStatus]:
                  input.agentMonitorRuntimeStatus,
              }
            : {}),
          ...(input.telemetryExportCounts
            ? telemetryExportCountAttributes(input.telemetryExportCounts)
            : {}),
        });
        if (input.event === DesktopAppLifecycleEvent.Heartbeat) {
          createEmit(
            createDesktopOtelLogEmitChannel(APP_LIFECYCLE_LOGGER_NAME)
          )(TelemetrySchemaName.App, {
            name: APP_LIFECYCLE_EVENT_NAME,
            attributes,
          });
          return;
        }
        emitChildSpan({
          attributes,
          name: APP_LIFECYCLE_EVENT_NAME,
          tracerName: APP_LIFECYCLE_TRACER_NAME,
        });
      } catch {}
    },
    emitAppExceptionEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }

      try {
        emitExceptionSpan(sanitizeDesktopException(input));
      } catch {}
    },
    emitSanitizedAppExceptionEvent(attributes, capturedAtUnixMs) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }

      try {
        emitExceptionSpan(attributes, capturedAtUnixMs);
      } catch {}
    },
    emitIpcPerfEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }

      try {
        const attributes = buildDesktopIpcPerfAttributes(input);
        emitChildSpan({
          attributes,
          durationMs: input.durationMs,
          name: `${IPC_PERF_SPAN_NAME_PREFIX}${input.operation}`,
          startTimeUnixMs: input.startTimeUnixMs,
          status: input.errorType
            ? {
                code: OTelSpanStatusCode.ERROR,
                message: input.errorType,
              }
            : undefined,
          tracerName: IPC_PERF_TRACER_NAME,
        });
      } catch {}
    },
    emitSyncBatchEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }

      recordSyncBatchOutcome({ outcome: input.outcome, lane: input.lane });

      try {
        const operatingMode = getActivityOperatingMode();
        const attributes = SyncTelemetrySchema.parse({
          ...buildSyncBatchAttributes(input),
          [TelemetryAttribute.AppOperatingMode]: operatingMode,
          ...getActivityOrganizationAttribute(operatingMode),
        });
        emitChildSpan({
          attributes,
          durationMs: input.latencyMs,
          name: SYNC_BATCH_EVENT_NAME,
          startTimeUnixMs:
            input.latencyMs === undefined
              ? undefined
              : Date.now() - input.latencyMs,
          status:
            input.outcome === DesktopSyncBatchOutcome.Success
              ? undefined
              : syncBatchErrorStatus(input.reason),
          tracerName: SYNC_TRACER_NAME,
        });
      } catch {}
    },
    emitImportHealthEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }

      try {
        createEmit(createDesktopOtelLogEmitChannel(IMPORT_HEALTH_LOGGER_NAME))(
          TelemetrySchemaName.App,
          buildImportHealthRecord(input)
        );
      } catch {}
    },
    emitAuthFailureEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return false;
      }

      try {
        createEmit(createDesktopOtelLogEmitChannel(AUTH_FAILURE_LOGGER_NAME))(
          TelemetrySchemaName.App,
          buildAuthFailureRecord(input)
        );
        return true;
      } catch {
        return false;
      }
    },
    emitOnboardingDiscardEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }

      try {
        createEmit(
          createDesktopOtelLogEmitChannel(ONBOARDING_DISCARD_LOGGER_NAME)
        )(TelemetrySchemaName.App, buildOnboardingDiscardRecord(input));
      } catch {}
    },
    emitOnboardingEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }

      try {
        createEmit(createDesktopOtelLogEmitChannel(ONBOARDING_LOGGER_NAME))(
          TelemetrySchemaName.App,
          buildOnboardingRecord(input)
        );
      } catch {}
    },
    emitUpdateEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return false;
      }

      try {
        createEmit(
          createDesktopOtelLogEmitChannel(UPDATE_LIFECYCLE_LOGGER_NAME)
        )(TelemetrySchemaName.App, buildUpdateLifecycleRecord(input));
        return true;
      } catch {
        return false;
      }
    },
    emitDeadEndEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return false;
      }

      try {
        emitDeadEndRecord(
          input,
          (record) =>
            createEmit(createDesktopOtelLogEmitChannel(DEAD_END_LOGGER_NAME))(
              TelemetrySchemaName.App,
              record
            ),
          getActivityOrganizationAttribute(getActivityOperatingMode())
        );
        return true;
      } catch {
        return false;
      }
    },
    emitGenAiRequestEvent(input) {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }
      try {
        emitGenAiRequestSpan(input);
      } catch {}
    },
    async flush() {
      if (state !== DesktopOtelRuntimeState.Started) {
        return;
      }
      try {
        await flushPendingSignals?.();
      } catch {}
    },
    async shutdown() {
      if (state === DesktopOtelRuntimeState.Shutdown) {
        return;
      }
      if (startPromise) {
        try {
          await startPromise;
        } catch {}
      }
      state = DesktopOtelRuntimeState.Shutdown;
      closeActivityRoot(Date.now());
      await sdk?.shutdown();
      await options.telemetryTransport?.stop();
      sdk = null;
      flushPendingSignals = null;
      startPromise = null;
      resourceAttributesSnapshot = null;
      rendererTraceContexts.clear();
      deviceIdSnapshot = undefined;
    },
    getBufferedRecords() {
      return buffer.snapshot();
    },
    resetBuffer() {
      buffer.reset();
      rendererTraceContexts.clear();
    },
    exportExternalRecords(records) {
      if (state === DesktopOtelRuntimeState.Disabled) {
        return {
          ok: false,
          reason: RendererOtelExportFailureReason.Disabled,
        };
      }
      if (
        state === DesktopOtelRuntimeState.Idle ||
        state === DesktopOtelRuntimeState.Starting
      ) {
        return {
          ok: false,
          reason: RendererOtelExportFailureReason.NotStarted,
        };
      }
      if (
        state !== DesktopOtelRuntimeState.Started ||
        !resourceAttributesSnapshot
      ) {
        return {
          ok: false,
          reason: RendererOtelExportFailureReason.Unavailable,
        };
      }

      const droppedBefore = buffer.droppedCount();
      const identityContext = records.some(hasSpanIdentity)
        ? context.with(getActivityRootContext(Date.now()), () =>
            resolveRendererIdentityContext(
              records,
              rendererTraceContexts,
              Math.max(1, options.bufferLimit ?? DEFAULT_BUFFER_LIMIT)
            )
          )
        : null;
      const rebasedRecords = rebaseRendererRecords(records, identityContext);
      if (options.telemetryTransport) {
        exportRendererBridgeTraceRecords({
          records: rebasedRecords,
          resourceAttributes: resourceAttributesSnapshot,
          sink: options.telemetryTransport,
        });
      }
      for (const record of rebasedRecords) {
        buffer.append({
          ...record,
          resourceAttributes: resourceAttributesSnapshot,
        });
      }
      return {
        ok: true,
        acceptedRecords: records.length,
        droppedRecordsCount: buffer.droppedCount() - droppedBefore,
      };
    },
  };

  async function startRuntime(): Promise<void> {
    if (isOtelSdkDisabled(options.env)) {
      state = DesktopOtelRuntimeState.Disabled;
      resourceAttributesSnapshot = null;
      return;
    }

    state = DesktopOtelRuntimeState.Starting;
    const started = await startDesktopOtelSdk({ buffer, options });
    sdk = started.sdk;
    deviceIdSnapshot = started.deviceId;
    resourceAttributesSnapshot = started.resourceAttributes;
    flushPendingSignals = started.flushPendingSignals;
    state = DesktopOtelRuntimeState.Started;
  }

  function getActivityRootContext(activityTimeUnixMs: number): Context {
    if (
      activityRoot &&
      activityTimeUnixMs - activityRoot.startedAtUnixMs >=
        DESKTOP_ACTIVITY_ROOT_MAX_AGE_MS
    ) {
      closeActivityRoot(activityTimeUnixMs);
    }
    if (!activityRoot) {
      activityRoot = openActivityRoot(activityTimeUnixMs);
    }
    scheduleActivityRootIdleClose();
    return trace.setSpan(context.active(), activityRoot.span);
  }

  function openActivityRoot(startTimeUnixMs: number): DesktopActivityRoot {
    const serviceVersion =
      resourceAttributesSnapshot?.[TelemetryAttribute.ServiceVersion];
    const operatingMode = getActivityOperatingMode();
    const attributes = normalizeAttributes({
      ...(typeof serviceVersion === "string"
        ? { [TelemetryAttribute.ServiceVersion]: serviceVersion }
        : {}),
      [TelemetryAttribute.AppOperatingMode]: operatingMode,
      ...(deviceIdSnapshot
        ? { [TelemetryAttribute.DeviceId]: deviceIdSnapshot }
        : {}),
      ...getActivityOrganizationAttribute(operatingMode),
    });
    const span = trace
      .getTracer(DESKTOP_ACTIVITY_ROOT_TRACER_NAME)
      .startSpan(
        DESKTOP_ACTIVITY_ROOT_SPAN_NAME,
        { startTime: startTimeUnixMs, attributes },
        ROOT_CONTEXT
      );
    return { span, startedAtUnixMs: startTimeUnixMs, idleTimer: null };
  }

  function getActivityOperatingMode(): DesktopAppOperatingMode {
    try {
      return (
        options.getOperatingMode?.() ?? DesktopAppOperatingMode.SinglePlayer
      );
    } catch {
      return DesktopAppOperatingMode.SinglePlayer;
    }
  }

  function getActivityOrganizationAttribute(
    operatingMode: DesktopAppOperatingMode
  ): Attributes {
    try {
      const organizationId = options.getOrganizationId?.();
      return organizationId &&
        operatingMode === DesktopAppOperatingMode.Multiplayer
        ? { [TelemetryAttribute.AppOrganizationId]: organizationId }
        : {};
    } catch {
      return {};
    }
  }

  function emitChildSpan({
    attributes,
    durationMs = 0,
    name,
    startTimeUnixMs = Date.now(),
    status,
    tracerName,
  }: {
    attributes: Attributes;
    durationMs?: number;
    name: string;
    startTimeUnixMs?: number;
    status?: { code: OTelSpanStatusCode; message?: string };
    tracerName: string;
  }): void {
    const span = context.with(getActivityRootContext(startTimeUnixMs), () =>
      trace.getTracer(tracerName).startSpan(
        name,
        {
          startTime: startTimeUnixMs,
          attributes: normalizeAttributes(attributes),
        },
        context.active()
      )
    );
    if (status) {
      span.setStatus(status);
    }
    span.end(startTimeUnixMs + durationMs);
  }

  function syncBatchErrorStatus(reason: SyncReason | undefined): {
    code: OTelSpanStatusCode;
    message?: string;
  } {
    return reason
      ? { code: OTelSpanStatusCode.ERROR, message: reason }
      : { code: OTelSpanStatusCode.ERROR };
  }

  function scheduleActivityRootIdleClose(): void {
    if (!activityRoot) {
      return;
    }
    clearActivityRootIdleTimer();
    activityRoot.idleTimer = (options.setActivityRootTimeout ?? setTimeout)(
      () => closeActivityRoot(Date.now()),
      DESKTOP_ACTIVITY_ROOT_IDLE_TIMEOUT_MS
    );
    activityRoot.idleTimer?.unref?.();
  }

  function clearActivityRootIdleTimer(): void {
    if (!activityRoot?.idleTimer) {
      return;
    }
    if (options.clearActivityRootTimeout) {
      options.clearActivityRootTimeout(activityRoot.idleTimer);
    } else {
      clearTimeout(activityRoot.idleTimer as ReturnType<typeof setTimeout>);
    }
    activityRoot.idleTimer = null;
  }

  function emitExceptionSpan(
    attributes: SanitizedDesktopExceptionAttributes,
    startTimeUnixMs?: number
  ): void {
    emitChildSpan({
      attributes: AppTelemetrySchema.parse({
        ...attributes,
        ...getActivityOrganizationAttribute(getActivityOperatingMode()),
      }),
      name: APP_EXCEPTION_EVENT_NAME,
      status: { code: OTelSpanStatusCode.ERROR },
      ...(startTimeUnixMs === undefined ? {} : { startTimeUnixMs }),
      tracerName: APP_LIFECYCLE_TRACER_NAME,
    });
  }

  function closeActivityRoot(endTimeUnixMs: number): void {
    if (!activityRoot) {
      return;
    }
    const span = activityRoot.span;
    clearActivityRootIdleTimer();
    activityRoot = null;
    span.end(endTimeUnixMs);
  }
}

type DesktopActivityRoot = {
  span: Span;
  startedAtUnixMs: number;
  idleTimer: DesktopActivityRootTimerHandle | null;
};
