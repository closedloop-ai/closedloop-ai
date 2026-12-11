import {
  ComponentSyncSendOutcome,
  type ComponentSyncSendResult,
} from "../src/main/agent-sync/agent-component-sync-dead-letter.js";

export function syncedFor(id: string, lastSeenAt: string | null) {
  return {
    externalId: id,
    componentKind: "mcp",
    componentKey: id,
    harness: null,
    name: null,
    version: null,
    description: null,
    sourceUrl: null,
    installPath: null,
    packId: null,
    scope: null,
    projectPath: null,
    metadata: null,
    firstSeenAt: lastSeenAt,
    lastSeenAt,
    uninstalledAt: null,
  };
}

export async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));
}

export function acceptedResult(): ComponentSyncSendResult {
  return {
    outcome: ComponentSyncSendOutcome.Accepted,
    firstUnsentChunkIndex: null,
    chunkCount: 1,
  };
}

export function batchRejectedResult(): ComponentSyncSendResult {
  return {
    outcome: ComponentSyncSendOutcome.BatchRejected,
    firstUnsentChunkIndex: 0,
    chunkCount: 1,
  };
}

export function laneFailureResult(): ComponentSyncSendResult {
  return {
    outcome: ComponentSyncSendOutcome.LaneFailure,
    firstUnsentChunkIndex: 0,
    chunkCount: 1,
  };
}

export function sendResultFor(accepted: boolean): ComponentSyncSendResult {
  return accepted ? acceptedResult() : batchRejectedResult();
}
