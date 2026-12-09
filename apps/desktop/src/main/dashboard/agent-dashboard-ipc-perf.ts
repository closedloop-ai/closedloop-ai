import { CollectorTailSamplingPolicy } from "@closedloop-ai/telemetry-contract/collector-tail-sampling-policy";
import { ListQueryExecution } from "@repo/api/src/types/list-query-observability";
import { ReadInitiator } from "@repo/api/src/types/read-initiator";
import { isRecoverableDbHostExitError } from "../../shared/db-host-exit-error.js";
import { isDbHostShutdownError } from "../../shared/db-host-shutdown-error.js";
import { isReadCancelledError } from "../../shared/read-cancellation-contract.js";
import { requestReadInitiator } from "../../shared/read-initiator-contract.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { SessionListQueryRefusedError } from "../session/session-list-query-compiler.js";
import {
  currentSessionListQueryObservation,
  recordSessionListQueryExecution,
  runWithSessionListQueryObservation,
} from "../session/session-list-query-observability.js";
import {
  DesktopIpcOperation,
  type DesktopIpcOperation as DesktopIpcOperationValue,
  type DesktopIpcPerfEventInput,
} from "../telemetry/app-otel-runtime-ipc.js";
import { recordIpcCall } from "../telemetry/dead-end-rate-record.js";

const IPC_PERF_SLOW_THRESHOLD_MS = 2000;
const IPC_PERF_BASELINE_SAMPLING_PERCENTAGE =
  CollectorTailSamplingPolicy.baselineSamplingPercentage;

function countResultRows(result: unknown): number {
  if (Array.isArray(result)) {
    return result.length;
  }
  if (result === null || result === undefined) {
    return 0;
  }
  if (typeof result === "object") {
    const { items, list, page, refused } = result as {
      items?: unknown;
      list?: unknown;
      page?: unknown;
      refused?: unknown;
    };
    if (Array.isArray(items)) {
      return items.length;
    }
    if (refused !== undefined) {
      return 0;
    }
    const nested = list ?? page;
    return nested ? countResultRows(nested) : 1;
  }
  return 0;
}

export function measureIpcResult(result: unknown): {
  payloadBytes: number;
  resultCount: number;
} {
  try {
    const serialized = JSON.stringify(result);
    const payloadBytes = serialized ? Buffer.byteLength(serialized, "utf8") : 0;
    return { payloadBytes, resultCount: countResultRows(result) };
  } catch {
    return { payloadBytes: 0, resultCount: 0 };
  }
}

export function ipcErrorTypeName(error: unknown): string {
  return error instanceof Error && error.name ? error.name : "Error";
}

export async function ipcSessionCount(
  agentDatabase: DbHostAgentDatabase,
  onError?: (error: unknown) => void
): Promise<number | null> {
  try {
    return await agentDatabase.sessions.count();
  } catch (error) {
    if (isDbHostShutdownError(error)) {
      return null;
    }
    try {
      onError?.(error);
    } catch {}
    return null;
  }
}

type InstrumentIpcPerfOptions = {
  random?: () => number;
  onSessionCountError?: (error: unknown) => void;
};

export function instrumentIpcPerf<TArgs extends unknown[], TResult>(
  operation: DesktopIpcOperationValue,
  emit: ((input: DesktopIpcPerfEventInput) => void) | undefined,
  handler: (
    agentDatabase: DbHostAgentDatabase,
    ...args: TArgs
  ) => TResult | Promise<TResult>,
  options: InstrumentIpcPerfOptions = {}
): (agentDatabase: DbHostAgentDatabase, ...args: TArgs) => Promise<TResult> {
  const random = options.random ?? Math.random;
  return async (agentDatabase, ...args) => {
    if (!emit) {
      return await handler(agentDatabase, ...args);
    }
    const safeEmit = (input: DesktopIpcPerfEventInput): void => {
      try {
        emit(input);
      } catch {}
    };
    const execute = async (): Promise<TResult> => {
      const startTimeUnixMs = Date.now();
      const startedAt = performance.now();
      try {
        const result = await handler(agentDatabase, ...args);
        const durationMs = Math.round(performance.now() - startedAt);
        recordUserInitiatedCall(operation, args);
        if (
          durationMs >= IPC_PERF_SLOW_THRESHOLD_MS ||
          random() * 100 < IPC_PERF_BASELINE_SAMPLING_PERCENTAGE
        ) {
          const { payloadBytes, resultCount } = measureIpcResult(result);
          const sessionCount = await ipcSessionCount(
            agentDatabase,
            options.onSessionCountError
          );
          if (sessionCount !== null) {
            const observation = currentSessionListQueryDimensions();
            safeEmit({
              ...observation,
              operation,
              startTimeUnixMs,
              durationMs,
              payloadBytes,
              resultCount,
              sessionCount,
            });
          }
        }
        return result;
      } catch (error) {
        const refusal = recordRefusedQueryExecution(error);
        const durationMs = Math.round(performance.now() - startedAt);
        if (isAbandonedIpcAttempt(error)) {
          throw error;
        }
        recordUserInitiatedCall(operation, args);
        const sessionCount = await ipcSessionCount(
          agentDatabase,
          options.onSessionCountError
        );
        const observation = currentSessionListQueryDimensions();
        safeEmit(
          failedIpcPerfEvent({
            durationMs,
            error,
            observation,
            operation,
            refusal,
            sessionCount,
            startTimeUnixMs,
          })
        );
        throw error;
      }
    };
    if (operation === DesktopIpcOperation.Detail) {
      return await execute();
    }
    return await runWithSessionListQueryObservation(args.at(0), execute);
  };
}

function recordUserInitiatedCall(
  operation: DesktopIpcOperationValue,
  args: readonly unknown[]
): void {
  if (args.some((arg) => requestReadInitiator(arg) === ReadInitiator.User)) {
    recordIpcCall(operation);
  }
}

function recordRefusedQueryExecution(
  error: unknown
): SessionListQueryRefusedError["refused"]["code"] | undefined {
  if (error instanceof SessionListQueryRefusedError) {
    recordSessionListQueryExecution(ListQueryExecution.Refused);
    return error.refused.code;
  }
  return undefined;
}

function currentSessionListQueryDimensions(): Pick<
  DesktopIpcPerfEventInput,
  "execution" | "matchedCount" | "scannedCount" | "source"
> {
  const { execution, matchedCount, scannedCount, source } =
    currentSessionListQueryObservation();
  return {
    ...(source === undefined ? {} : { source }),
    ...(execution === undefined ? {} : { execution }),
    ...(matchedCount === undefined ? {} : { matchedCount }),
    ...(scannedCount === undefined ? {} : { scannedCount }),
  };
}

function failedIpcPerfEvent(input: {
  durationMs: number;
  error: unknown;
  observation: ReturnType<typeof currentSessionListQueryDimensions>;
  operation: DesktopIpcOperationValue;
  refusal?: DesktopIpcPerfEventInput["refusal"];
  sessionCount: number | null;
  startTimeUnixMs: number;
}): DesktopIpcPerfEventInput {
  return {
    ...input.observation,
    operation: input.operation,
    startTimeUnixMs: input.startTimeUnixMs,
    durationMs: input.durationMs,
    payloadBytes: 0,
    resultCount: 0,
    ...(input.sessionCount === null
      ? {}
      : { sessionCount: input.sessionCount }),
    errorType: ipcErrorTypeName(input.error),
    ...(input.refusal === undefined ? {} : { refusal: input.refusal }),
  };
}

function isAbandonedIpcAttempt(error: unknown): boolean {
  return (
    isDbHostShutdownError(error) ||
    isRecoverableDbHostExitError(error) ||
    isReadCancelledError(error)
  );
}
