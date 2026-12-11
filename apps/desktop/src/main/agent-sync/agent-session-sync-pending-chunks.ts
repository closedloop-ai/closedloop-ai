import { randomUUID } from "node:crypto";
import type { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { sendsOperationEvidencePages } from "./agent-session-sync-capabilities.js";
import {
  type SyncPayloadSizer,
  syncPayloadSizerFor,
} from "./agent-session-sync-compression.js";
import {
  type AgentSessionSyncBatch,
  buildAgentSessionSyncBatch,
  type SyncedAgentSession,
} from "./agent-session-sync-contract.js";
import { SESSION_PAYLOAD_BYTE_CAP } from "./agent-session-sync-limits.js";
import {
  estimateAgentSessionSyncBatchBytes,
  type PreparedAgentSessionPayload,
  type UnsendableComponentUnits,
} from "./agent-session-sync-payload.js";
import { formatBytes } from "./agent-session-sync-service-helpers.js";

export type PendingChunks = {
  sessionId: string;
  syncMode: AgentSessionSyncMode;
  chunks: SyncedAgentSession[];
  compress: boolean;
  activityChunked: boolean;
  prRefChunked?: boolean;
  monitoredActivityIncluded?: boolean;
  tokenEventOwnerIncluded?: boolean;
  operationEvidencePaging?: boolean;
  operationEvidenceUnboundedPaging?: boolean;
  dataSyncLevel?: DataSyncLevel;
  unsendableComponentUnits?: UnsendableComponentUnits;
};

export type PendingChunkTransition =
  | { kind: "none" }
  | { kind: "discard-downgrade"; sessionId: string; chunkCount: number }
  | {
      kind: "reject-oversized";
      sessionId: string;
      syncMode: AgentSessionSyncMode;
      chunkBytes: number;
    }
  | {
      kind: "send";
      sessionId: string;
      syncMode: AgentSessionSyncMode;
      batch: AgentSessionSyncBatch;
      accumulatedBytes: number;
      compress: boolean;
      remainingChunks: number;
      isLast: boolean;
      unsendableComponentUnits?: UnsendableComponentUnits;
    };

export function resolvePendingChunkTransition(
  pending: PendingChunks | null,
  compressionSupported: boolean,
  activityChunkingSupported = true,
  monitoredActivitySupported = true,
  currentDataSyncLevel?: DataSyncLevel,
  maxBatchBytes: number = SESSION_PAYLOAD_BYTE_CAP,
  prRefChunkingSupported = true,
  tokenEventOwnerSupported = true,
  operationEvidencePagingSupported = true,
  operationEvidenceUnboundedPagingSupported = false
): PendingChunkTransition {
  if (!pending || pending.chunks.length === 0) {
    return { kind: "none" };
  }
  if (
    (pending.operationEvidenceUnboundedPaging === true) !==
      operationEvidenceUnboundedPagingSupported ||
    (pending.operationEvidencePaging !== undefined &&
      pending.operationEvidencePaging !==
        sendsOperationEvidencePages({
          tokenEventOwner: tokenEventOwnerSupported,
          operationEvidencePaging: operationEvidencePagingSupported,
        })) ||
    (pending.compress && !compressionSupported) ||
    (pending.activityChunked && !activityChunkingSupported) ||
    (pending.prRefChunked === true && !prRefChunkingSupported) ||
    (pending.monitoredActivityIncluded && !monitoredActivitySupported) ||
    (pending.tokenEventOwnerIncluded === true && !tokenEventOwnerSupported) ||
    (currentDataSyncLevel !== undefined &&
      pending.dataSyncLevel !== undefined &&
      pending.dataSyncLevel !== currentDataSyncLevel)
  ) {
    return {
      kind: "discard-downgrade",
      sessionId: pending.sessionId,
      chunkCount: pending.chunks.length,
    };
  }

  const {
    sessionId,
    syncMode,
    chunks,
    compress,
    dataSyncLevel,
    unsendableComponentUnits,
  } = pending;
  const batch = buildAgentSessionSyncBatch({
    batchId: randomUUID(),
    syncMode,
    sessions: [chunks[0]!],
    compress,
    dataSyncLevel,
  });
  const accumulatedBytes = estimateAgentSessionSyncBatchBytes(
    batch,
    syncPayloadSizerFor(compress)
  );
  if (accumulatedBytes > maxBatchBytes) {
    return {
      kind: "reject-oversized",
      sessionId,
      syncMode,
      chunkBytes: accumulatedBytes,
    };
  }
  chunks.shift();
  const isLast = chunks.length === 0;
  return {
    kind: "send",
    sessionId,
    syncMode,
    batch,
    accumulatedBytes,
    compress,
    remainingChunks: chunks.length,
    isLast,
    ...(isLast && unsendableComponentUnits ? { unsendableComponentUnits } : {}),
  };
}

export type PendingChunkDiscard = Exclude<
  PendingChunkTransition,
  { kind: "none" | "send" }
>;

export function isPendingChunkDiscard(
  transition: PendingChunkTransition
): transition is PendingChunkDiscard {
  return transition.kind !== "none" && transition.kind !== "send";
}

export type PendingChunkSendState = {
  sendCompress: boolean;
  batch: AgentSessionSyncBatch;
  accumulatedBytes: number;
  syncMode: AgentSessionSyncMode;
  syncIds: string[];
  logLine: string;
};

export function pendingChunkSendState(
  transition: Extract<PendingChunkTransition, { kind: "send" }>
): PendingChunkSendState {
  return {
    sendCompress: transition.compress,
    batch: transition.batch,
    accumulatedBytes: transition.accumulatedBytes,
    syncMode: transition.syncMode,
    syncIds: [transition.sessionId],
    logLine:
      `sending chunked session ${transition.sessionId} ` +
      `(~${formatBytes(transition.accumulatedBytes)}); ` +
      `${transition.remainingChunks} chunk(s) remaining`,
  };
}

export type PreparedPayloadAccumulator = {
  sessions: SyncedAgentSession[];
  syncIds: string[];
  accumulatedBytes: number;
  pendingChunks: PendingChunks | null;
  unsendableComponentUnits?: UnsendableComponentUnits;
};

export type AccumulatePreparedPayloadsDeps = {
  syncMode: AgentSessionSyncMode;
  sendCompress: boolean;
  activityChunked: boolean;
  prRefChunked?: boolean;
  monitoredActivityIncluded?: boolean;
  tokenEventOwnerIncluded?: boolean;
  operationEvidencePaging?: boolean;
  operationEvidenceUnboundedPaging?: boolean;
  dataSyncLevel?: DataSyncLevel;
  sizer: SyncPayloadSizer;
  byteCap: number;
  buildBatch: (batchSessions: SyncedAgentSession[]) => AgentSessionSyncBatch;
  deadLetter: (sessionId: string, payloadBytes: number) => void;
  logChunking: (
    sessionId: string,
    payloadBytes: number,
    chunkCount: number
  ) => void;
};

export function accumulatePreparedPayloads(
  acc: PreparedPayloadAccumulator,
  prepared: PreparedAgentSessionPayload[],
  deps: AccumulatePreparedPayloadsDeps
): void {
  for (const item of prepared) {
    if (item.kind !== "session" && acc.sessions.length > 0) {
      break;
    }
    if (item.kind === "dead-letter") {
      deps.deadLetter(item.sessionId, item.payloadBytes);
      continue;
    }
    const control =
      item.kind === "chunked"
        ? accumulateChunkedPayload(acc, item, deps)
        : accumulateSessionPayload(acc, item, deps);
    if (control === "break") {
      break;
    }
  }
}

type AccumulateControl = "continue" | "break";

function accumulateChunkedPayload(
  acc: PreparedPayloadAccumulator,
  item: Extract<PreparedAgentSessionPayload, { kind: "chunked" }>,
  deps: AccumulatePreparedPayloadsDeps
): AccumulateControl {
  if (item.remainingChunks.length > 0) {
    acc.pendingChunks = {
      sessionId: item.sessionId,
      syncMode: deps.syncMode,
      chunks: item.remainingChunks,
      compress: deps.sendCompress,
      activityChunked: deps.activityChunked,
      prRefChunked: deps.prRefChunked ?? false,
      monitoredActivityIncluded: deps.monitoredActivityIncluded ?? false,
      tokenEventOwnerIncluded: deps.tokenEventOwnerIncluded ?? false,
      operationEvidenceUnboundedPaging:
        deps.operationEvidenceUnboundedPaging === true,
      operationEvidencePaging:
        deps.operationEvidencePaging === undefined
          ? undefined
          : sendsOperationEvidencePages({
              tokenEventOwner: deps.tokenEventOwnerIncluded ?? false,
              operationEvidencePaging: deps.operationEvidencePaging,
            }),
      ...(deps.dataSyncLevel === undefined
        ? {}
        : { dataSyncLevel: deps.dataSyncLevel }),
      ...(item.unsendableComponentUnits
        ? { unsendableComponentUnits: item.unsendableComponentUnits }
        : {}),
    };
  }
  const chunkBytes = estimateAgentSessionSyncBatchBytes(
    deps.buildBatch([item.firstChunk]),
    deps.sizer
  );
  if (chunkBytes > deps.byteCap) {
    acc.pendingChunks = null;
    deps.deadLetter(item.sessionId, chunkBytes);
    return "continue";
  }
  acc.sessions.push(item.firstChunk);
  acc.syncIds.push(item.sessionId);
  acc.accumulatedBytes = chunkBytes;
  deps.logChunking(item.sessionId, item.payloadBytes, item.chunkCount);
  if (item.remainingChunks.length === 0 && item.unsendableComponentUnits) {
    acc.unsendableComponentUnits = item.unsendableComponentUnits;
  }
  return "continue";
}

function accumulateSessionPayload(
  acc: PreparedPayloadAccumulator,
  item: Extract<PreparedAgentSessionPayload, { kind: "session" }>,
  deps: AccumulatePreparedPayloadsDeps
): AccumulateControl {
  const candidateBytes = estimateAgentSessionSyncBatchBytes(
    deps.buildBatch([...acc.sessions, item.session]),
    deps.sizer
  );
  if (acc.sessions.length > 0 && candidateBytes > deps.byteCap) {
    return "break";
  }
  if (candidateBytes > deps.byteCap) {
    deps.deadLetter(item.session.externalSessionId, candidateBytes);
    return "continue";
  }
  acc.sessions.push(item.session);
  acc.syncIds.push(item.session.externalSessionId);
  acc.accumulatedBytes = candidateBytes;
  return "continue";
}
