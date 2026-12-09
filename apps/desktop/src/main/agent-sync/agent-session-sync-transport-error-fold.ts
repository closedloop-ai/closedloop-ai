import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import type { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import type { LaneEnvironmentalDeferState } from "../sync/lane-environmental-defer.js";
import { describeLaneDefer } from "./agent-session-sync-rejection-dispatch.js";
import {
  AgentSessionSyncTransportError,
  formatBytes,
  isLocalSerializationError,
} from "./agent-session-sync-service-helpers.js";

export type TransportErrorFoldConfig = {
  syncMode: AgentSessionSyncMode;
  ids: string[];
  payloadBytes: number;
  error: unknown;
  maxConsecutive: number;
};

export type TransportErrorFoldDeps = {
  transportErrorCountById: Map<string, number>;
  clearRetryStateForId: (id: string) => void;
  markDeadLettered: (id: string, recoverable: boolean, reason: string) => void;
  discardPendingChunksFor: (deadLetteredIds: string[]) => void;
  dequeue: (syncMode: AgentSessionSyncMode, ids: string[]) => void;
  queueSizes: () => {
    incremental: number;
    backfill: number;
    deadLettered: number;
  };
  persistCursorIfCaughtUp: () => void;
  scheduleImmediateDrainIfReadyWorkRemains: () => void;
  noteTransportLoss: (cause: string) => void;
  deferLaneEnvironmental: (
    ids: readonly string[],
    reason: SyncReason
  ) => LaneEnvironmentalDeferState;
  logInfo: (message: string) => void;
  logWarn: (message: string) => void;
  logError: (message: string) => void;
};

export function applyTransportErrorFold(
  config: TransportErrorFoldConfig,
  deps: TransportErrorFoldDeps
): boolean {
  const { syncMode, ids, payloadBytes, error, maxConsecutive } = config;
  if (error instanceof AgentSessionSyncTransportError) {
    deferLaneOnTransportThrow(config, deps);
    return false;
  }
  const isSerialization = isLocalSerializationError(error);
  const deadLettered: string[] = [];
  for (const id of ids) {
    const count = (deps.transportErrorCountById.get(id) ?? 0) + 1;
    if (isSerialization || count >= maxConsecutive) {
      deadLettered.push(id);
      deps.clearRetryStateForId(id);
      deps.markDeadLettered(
        id,
        !isSerialization,
        isSerialization ? "transport_serialization" : "transport_error"
      );
    } else {
      deps.transportErrorCountById.set(id, count);
    }
  }

  const bytes = formatBytes(payloadBytes);
  if (deadLettered.length === 0) {
    const attempt = deps.transportErrorCountById.get(ids[0]) ?? 0;
    deps.logWarn(
      `agent-session batch (${syncMode}, ~${bytes}) threw a transport error ` +
        `(${errorMessage(error)}); attempt ${attempt}/${maxConsecutive}; batch left queued for retry`
    );
    return false;
  }

  deps.discardPendingChunksFor(deadLettered);
  deps.dequeue(syncMode, deadLettered);
  const sizes = deps.queueSizes();
  const cause = isSerialization
    ? "a local serialization/prep failure (deterministic local bug)"
    : `${maxConsecutive} consecutive transport errors`;
  deps.logError(
    `dead-lettered ${deadLettered.length} agent session(s) after ${cause} ` +
      `on sendBatch (${errorMessage(error)}; payload ~${bytes}); ` +
      `ids: ${deadLettered.join(", ")}; ` +
      `remaining incremental=${sizes.incremental} backfill=${sizes.backfill} deadLettered=${sizes.deadLettered}`
  );
  deps.persistCursorIfCaughtUp();
  deps.scheduleImmediateDrainIfReadyWorkRemains();
  return true;
}

function deferLaneOnTransportThrow(
  config: TransportErrorFoldConfig,
  deps: TransportErrorFoldDeps
): void {
  deps.noteTransportLoss("thrown transport error");
  const deferred = deps.deferLaneEnvironmental(
    config.ids,
    SyncReason.TransportError
  );
  deps.logInfo(
    `agent-session batch (${config.syncMode}, ~${formatBytes(config.payloadBytes)}) threw a transport error ` +
      `(${errorMessage(config.error)}); ${describeLaneDefer(config.ids.length, deferred)}`
  );
}
