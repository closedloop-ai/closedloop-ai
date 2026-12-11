import {
  type StorageExhaustionReason,
  storageReasonOf,
} from "../../../shared/storage-exhaustion.js";
import {
  DesktopMigrationError,
  type MigrationRefusalKind,
} from "../../lifecycle/migration-refusal.js";
import type { DurableLogLevel } from "../../logging/durable-log-sink.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import { isTelemetryEventPayload } from "../../telemetry/telemetry-event-payload.js";
import type { TelemetryEventPayload } from "../../telemetry/telemetry-protocol.js";
import {
  isMemoryPressureLevel,
  type MemoryPressureLevel,
} from "./db-host-memory-watchdog.js";

export const DbHostRequestKind = {
  Init: "init",
  Invoke: "invoke",
  SetUserIdentity: "set-user-identity",
  Close: "close",
  CancelRead: "cancel-read",
  ResultPagePull: "result-page-pull",
} as const;
export type DbHostRequestKind =
  (typeof DbHostRequestKind)[keyof typeof DbHostRequestKind];

export const DbHostResponseKind = {
  Ready: "ready",
  Result: "result",
  Emit: "emit",
  SessionTerminal: "session-terminal",
  Log: "log",
  MemoryPressure: "memory-pressure",
  Telemetry: "telemetry",
  DurableLog: "durable-log",
  ResultPage: "result-page",
} as const;
export type DbHostResponseKind =
  (typeof DbHostResponseKind)[keyof typeof DbHostResponseKind];

export type DbHostUserIdentity = {
  userId: string | null;
  organizationId: string | null;
} | null;

export type DbHostInitOptions = {
  dataDir: string;
  staleMinutes?: number;
  identity?: DbHostUserIdentity;
  parsePolicy?: ParsePolicy;
};

export type DbHostInitRequest = {
  kind: typeof DbHostRequestKind.Init;
  id: number;
  options: DbHostInitOptions;
};

export type DbHostInvokeRequest = {
  kind: typeof DbHostRequestKind.Invoke;
  id: number;
  op: string;
  args: unknown[];
  background?: boolean;
  cancellationToken?: string;
};

export type DbHostCancelReadRequest = {
  kind: typeof DbHostRequestKind.CancelRead;
  token: string;
};

export type DbHostSetUserIdentityRequest = {
  kind: typeof DbHostRequestKind.SetUserIdentity;
  identity: DbHostUserIdentity;
};

export type DbHostCloseRequest = {
  kind: typeof DbHostRequestKind.Close;
  id: number;
};

export type DbHostResultPagePullRequest = {
  kind: typeof DbHostRequestKind.ResultPagePull;
  id: number;
  offset: number;
};

export type DbHostRequest =
  | DbHostInitRequest
  | DbHostInvokeRequest
  | DbHostSetUserIdentityRequest
  | DbHostCloseRequest
  | DbHostCancelReadRequest
  | DbHostResultPagePullRequest;

export type DbHostError = {
  message: string;
  stack?: string;
  name?: string;
  refusalKind?: MigrationRefusalKind;
  storageExhaustionReason?: StorageExhaustionReason;
};

export type DbHostReadyResponse = {
  kind: typeof DbHostResponseKind.Ready;
  id: number;
  error?: DbHostError;
};

export type DbHostResultResponse = {
  kind: typeof DbHostResponseKind.Result;
  id: number;
  ok: boolean;
  value?: unknown;
  encoded?: ArrayBuffer;
  encodedByteLength?: number;
  error?: DbHostError;
};

export type DbHostResultPageResponse = {
  kind: typeof DbHostResponseKind.ResultPage;
  id: number;
  offset: number;
  encoded: ArrayBuffer;
};

export type DbHostEmitResponse = {
  kind: typeof DbHostResponseKind.Emit;
  sessionId: string;
};

export type DbHostSessionTerminalResponse = {
  kind: typeof DbHostResponseKind.SessionTerminal;
  sessionId: string;
  status: string;
};

export type DbHostLogResponse = {
  kind: typeof DbHostResponseKind.Log;
  message: string;
};

export type DbHostMemoryPressureResponse = {
  kind: typeof DbHostResponseKind.MemoryPressure;
  level: MemoryPressureLevel;
};

export type DbHostTelemetryResponse = {
  kind: typeof DbHostResponseKind.Telemetry;
  event: TelemetryEventPayload;
};

export type DbHostDurableLogResponse = {
  kind: typeof DbHostResponseKind.DurableLog;
  level: DurableLogLevel;
  line: string;
};

export type DbHostResponse =
  | DbHostReadyResponse
  | DbHostResultResponse
  | DbHostEmitResponse
  | DbHostSessionTerminalResponse
  | DbHostLogResponse
  | DbHostMemoryPressureResponse
  | DbHostTelemetryResponse
  | DbHostDurableLogResponse
  | DbHostResultPageResponse;

export function serializeDbHostError(error: unknown): DbHostError {
  if (error instanceof DesktopMigrationError) {
    return {
      message: error.message,
      stack: error.stack,
      name: error.name,
      refusalKind: error.kind,
    };
  }
  const storageExhaustionReason = storageReasonOf(error);
  const carried = storageExhaustionReason ? { storageExhaustionReason } : {};
  if (error instanceof Error) {
    return {
      message: error.message,
      stack: error.stack,
      name: error.name,
      ...carried,
    };
  }
  return { message: String(error), ...carried };
}

export function isDbHostResponse(value: unknown): value is DbHostResponse {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const kind = (value as { kind?: unknown }).kind;
  if (kind === DbHostResponseKind.MemoryPressure) {
    return isMemoryPressureLevel((value as { level?: unknown }).level);
  }
  if (kind === DbHostResponseKind.Telemetry) {
    return isTelemetryEventPayload((value as { event?: unknown }).event);
  }
  if (kind === DbHostResponseKind.DurableLog) {
    return typeof (value as { line?: unknown }).line === "string";
  }
  return (
    kind === DbHostResponseKind.Ready ||
    kind === DbHostResponseKind.Result ||
    kind === DbHostResponseKind.ResultPage ||
    kind === DbHostResponseKind.Emit ||
    kind === DbHostResponseKind.SessionTerminal ||
    kind === DbHostResponseKind.Log
  );
}

export function isDbHostRequest(value: unknown): value is DbHostRequest {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const kind = (value as { kind?: unknown }).kind;
  return (
    kind === DbHostRequestKind.Init ||
    kind === DbHostRequestKind.Invoke ||
    kind === DbHostRequestKind.SetUserIdentity ||
    kind === DbHostRequestKind.Close ||
    kind === DbHostRequestKind.CancelRead ||
    kind === DbHostRequestKind.ResultPagePull
  );
}

export const DB_HOST_DATA_CLONE_ERROR_NAME = "DbHostDataCloneError" as const;

export class DbHostDataCloneError extends Error {
  readonly op: string;

  constructor(op: string, cause: unknown) {
    const causeMessage = cause instanceof Error ? cause.message : String(cause);
    super(
      `db-host request "${op}" could not be sent: its payload is not structured-clone-safe (${causeMessage})`
    );
    this.name = DB_HOST_DATA_CLONE_ERROR_NAME;
    this.op = op;
  }
}

export function isDbHostDataCloneError(value: unknown): boolean {
  return value instanceof Error && value.name === DB_HOST_DATA_CLONE_ERROR_NAME;
}

export function isPendingCorrelatedRequest(
  request: DbHostRequest
): request is
  | DbHostInitRequest
  | DbHostInvokeRequest
  | DbHostCloseRequest
  | DbHostResultPagePullRequest {
  return (
    request.kind === DbHostRequestKind.Init ||
    request.kind === DbHostRequestKind.Invoke ||
    request.kind === DbHostRequestKind.Close ||
    request.kind === DbHostRequestKind.ResultPagePull
  );
}
