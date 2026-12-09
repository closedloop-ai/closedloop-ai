import type { DurableLogLevel } from "../../logging/durable-log-sink.js";
import type { TelemetryEventPayload } from "../../telemetry/telemetry-protocol.js";
import type {
  WriteQueueTaskPhase,
  WriteQueueTaskToken,
} from "../write-queue.js";
import type {
  DbHostError,
  DbHostInitOptions,
  DbHostUserIdentity,
} from "./db-host-protocol.js";

export const DbStoreRequestKind = {
  Open: "store-open",
  Execute: "store-execute",
  SetIdentity: "store-set-identity",
  Close: "store-close",
  CancelRead: "store-cancel-read",
} as const;
export type DbStoreRequestKind =
  (typeof DbStoreRequestKind)[keyof typeof DbStoreRequestKind];

export const DbStoreResponseKind = {
  Opened: "store-opened",
  Result: "store-result",
  Emit: "store-emit",
  SessionTerminal: "store-session-terminal",
  CommittedWrite: "store-committed-write",
  WriteTask: "store-write-task",
  Log: "store-log",
  DurableLog: "store-durable-log",
  Telemetry: "store-telemetry",
  Heap: "store-heap",
  Closed: "store-closed",
} as const;
export type DbStoreResponseKind =
  (typeof DbStoreResponseKind)[keyof typeof DbStoreResponseKind];

export type DbStoreOpenRequest = {
  kind: typeof DbStoreRequestKind.Open;
  options: DbHostInitOptions;
};

export type DbStoreExecuteRequest = {
  kind: typeof DbStoreRequestKind.Execute;
  id: number;
  op: string;
  args: unknown[];
  cancellationToken?: string;
};

export type DbStoreCancelReadRequest = {
  kind: typeof DbStoreRequestKind.CancelRead;
  token: string;
};

export type DbStoreSetIdentityRequest = {
  kind: typeof DbStoreRequestKind.SetIdentity;
  identity: DbHostUserIdentity;
};

export type DbStoreCloseRequest = {
  kind: typeof DbStoreRequestKind.Close;
};

export type DbStoreRequest =
  | DbStoreOpenRequest
  | DbStoreExecuteRequest
  | DbStoreSetIdentityRequest
  | DbStoreCloseRequest
  | DbStoreCancelReadRequest;

export type DbStoreOpenedResponse = {
  kind: typeof DbStoreResponseKind.Opened;
  error?: DbHostError;
};

export type DbStoreResultResponse = {
  kind: typeof DbStoreResponseKind.Result;
  id: number;
  ok: boolean;
  value?: unknown;
  encoded?: ArrayBuffer;
  error?: DbHostError;
};

export type DbStoreEmitResponse = {
  kind: typeof DbStoreResponseKind.Emit;
  sessionId: string;
};

export type DbStoreSessionTerminalResponse = {
  kind: typeof DbStoreResponseKind.SessionTerminal;
  sessionId: string;
  status: string;
};

export type DbStoreCommittedWriteResponse = {
  kind: typeof DbStoreResponseKind.CommittedWrite;
};

export type DbStoreWriteTaskResponse = {
  kind: typeof DbStoreResponseKind.WriteTask;
  token: WriteQueueTaskToken;
  phase: WriteQueueTaskPhase;
  taskSeq: number;
};

export type DbStoreLogResponse = {
  kind: typeof DbStoreResponseKind.Log;
  message: string;
};

export type DbStoreDurableLogResponse = {
  kind: typeof DbStoreResponseKind.DurableLog;
  level: DurableLogLevel;
  line: string;
};

export type DbStoreTelemetryResponse = {
  kind: typeof DbStoreResponseKind.Telemetry;
  event: TelemetryEventPayload;
};

export type DbStoreHeapResponse = {
  kind: typeof DbStoreResponseKind.Heap;
  heapUsed: number;
  rss: number;
};

export type DbStoreClosedResponse = {
  kind: typeof DbStoreResponseKind.Closed;
};

export type DbStoreResponse =
  | DbStoreOpenedResponse
  | DbStoreResultResponse
  | DbStoreEmitResponse
  | DbStoreSessionTerminalResponse
  | DbStoreCommittedWriteResponse
  | DbStoreWriteTaskResponse
  | DbStoreLogResponse
  | DbStoreDurableLogResponse
  | DbStoreTelemetryResponse
  | DbStoreHeapResponse
  | DbStoreClosedResponse;

export function isDbStoreMemorySample(value: {
  heapUsed: unknown;
  rss: unknown;
}): value is { heapUsed: number; rss: number } {
  return (
    isNonNegativeByteCount(value.heapUsed) && isNonNegativeByteCount(value.rss)
  );
}

const RESPONSE_PAYLOAD_CHECKS: ReadonlyMap<
  string,
  (value: Record<string, unknown>) => boolean
> = new Map([
  [
    DbStoreResponseKind.Heap,
    (value) =>
      isDbStoreMemorySample(value as { heapUsed: unknown; rss: unknown }),
  ],
  [
    DbStoreResponseKind.Result,
    (value) =>
      isCorrelationId(value.id) &&
      typeof value.ok === "boolean" &&
      (value.encoded === undefined || value.encoded instanceof ArrayBuffer),
  ],
  [DbStoreResponseKind.Emit, (value) => isNonEmptyString(value.sessionId)],
  [
    DbStoreResponseKind.WriteTask,
    (value) =>
      isNonEmptyString(value.token) &&
      typeof value.phase === "string" &&
      isCorrelationId(value.taskSeq),
  ],
  [
    DbStoreResponseKind.SessionTerminal,
    (value) =>
      isNonEmptyString(value.sessionId) && typeof value.status === "string",
  ],
  [DbStoreResponseKind.Log, (value) => typeof value.message === "string"],
  [DbStoreResponseKind.DurableLog, (value) => typeof value.line === "string"],
  [DbStoreResponseKind.Telemetry, (value) => isObject(value.event)],
]);

const PAYLOAD_FREE_RESPONSE_KINDS: ReadonlySet<string> = new Set([
  DbStoreResponseKind.Opened,
  DbStoreResponseKind.Closed,
  DbStoreResponseKind.CommittedWrite,
]);

export function isDbStoreResponse(value: unknown): value is DbStoreResponse {
  if (!isObject(value)) {
    return false;
  }
  const kind = value.kind;
  if (typeof kind !== "string") {
    return false;
  }
  const check = RESPONSE_PAYLOAD_CHECKS.get(kind);
  if (check) {
    return check(value);
  }
  return PAYLOAD_FREE_RESPONSE_KINDS.has(kind);
}

export function isDbStoreRequest(value: unknown): value is DbStoreRequest {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const kind = (value as { kind?: unknown }).kind;
  return (
    kind === DbStoreRequestKind.Open ||
    kind === DbStoreRequestKind.Execute ||
    kind === DbStoreRequestKind.SetIdentity ||
    kind === DbStoreRequestKind.Close ||
    kind === DbStoreRequestKind.CancelRead
  );
}

function isNonNegativeByteCount(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isCorrelationId(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): boolean {
  return typeof value === "string" && value.length > 0;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
