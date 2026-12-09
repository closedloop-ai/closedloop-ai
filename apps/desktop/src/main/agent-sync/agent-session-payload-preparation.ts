import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { MetadataContentPolicy } from "@repo/lib/agent-sessions/metadata-preview";
import { dataSyncLevelToMetadataContentPolicy } from "../../shared/data-sync-level.js";
import {
  DesktopSyncBatchOutcome,
  type SessionSyncBatchEvent,
} from "../telemetry/app-otel-runtime.js";
import { reportCollectorRecordsDropped } from "../telemetry/collector-records-dropped-telemetry.js";
import { CollectorRecordsDroppedReason } from "../telemetry/telemetry-protocol.js";
import {
  type AgentSessionSyncCapabilities,
  NO_AGENT_SESSION_SYNC_CAPABILITIES,
} from "./agent-session-sync-capabilities.js";
import { syncPayloadSizerFor } from "./agent-session-sync-compression.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";
import {
  type AgentSessionPayloadPreparer,
  type PreparedAgentSessionPayload,
  prepareAgentSessionPayload,
  type UnsendableComponentUnits,
} from "./agent-session-sync-payload.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";
import { operationEvidencePageZero } from "./operation-evidence-sync-pages.js";
import { readLocallyOversizedSessions } from "./sync-source-reply-boundary.js";

export type IsolatedPreparationResult = {
  prepared: PreparedAgentSessionPayload[];
  failures: PreparedSessionFailure[];
};

export type PreparedSessionFailure = {
  session: SyncedAgentSession;
  error: unknown;
};

export const inProcessAgentSessionPayloadPreparer: AgentSessionPayloadPreparer =
  (
    sessions,
    maxBytes,
    compress,
    activityChunkingSupported,
    policy,
    prRefChunkingSupported,
    operationEvidenceUnboundedPaging
  ) => {
    const sizer = syncPayloadSizerFor(compress === true);
    return Promise.resolve(
      sessions.map((session) =>
        prepareAgentSessionPayload(
          session,
          maxBytes,
          sizer,
          undefined,
          activityChunkingSupported === true,
          policy,
          prRefChunkingSupported === true,
          operationEvidenceUnboundedPaging === true
        )
      )
    );
  };

export async function prepareCandidatePayloadsIsolated(
  preparePayloads: AgentSessionPayloadPreparer,
  candidateSessions: SyncedAgentSession[],
  maxBytes: number,
  compress = false,
  capabilities: PreparationCapabilities = NO_AGENT_SESSION_SYNC_CAPABILITIES,
  dataSyncLevel?: DataSyncLevel
): Promise<IsolatedPreparationResult> {
  return await prepareIsolated(
    preparePayloads,
    withOperationEvidencePagesFor(
      withTokenEventOwnersFor(candidateSessions, capabilities.tokenEventOwner),
      capabilities.operationEvidencePaging
    ),
    maxBytes,
    compress,
    capabilities.activityChunking,
    dataSyncLevel && dataSyncLevelToMetadataContentPolicy(dataSyncLevel),
    capabilities.prRefChunking,
    capabilities.operationEvidenceUnboundedPaging === true
  );
}

async function prepareIsolated(
  preparePayloads: AgentSessionPayloadPreparer,
  candidateSessions: SyncedAgentSession[],
  maxBytes: number,
  compress: boolean,
  activityChunkingSupported: boolean,
  contentPolicy: MetadataContentPolicy | undefined,
  prRefChunkingSupported: boolean,
  operationEvidenceUnboundedPaging: boolean
): Promise<IsolatedPreparationResult> {
  try {
    const prepared = await preparePayloads(
      candidateSessions,
      maxBytes,
      compress,
      activityChunkingSupported,
      contentPolicy,
      prRefChunkingSupported,
      operationEvidenceUnboundedPaging
    );
    return { prepared, failures: [] };
  } catch (batchError) {
    if (candidateSessions.length <= 1) {
      return {
        prepared: [],
        failures: candidateSessions.map((session) => ({
          session,
          error: batchError,
        })),
      };
    }
    return await prepareEachSession(
      preparePayloads,
      candidateSessions,
      maxBytes,
      compress,
      activityChunkingSupported,
      contentPolicy,
      prRefChunkingSupported,
      operationEvidenceUnboundedPaging
    );
  }
}

async function prepareEachSession(
  preparePayloads: AgentSessionPayloadPreparer,
  candidateSessions: SyncedAgentSession[],
  maxBytes: number,
  compress: boolean,
  activityChunkingSupported: boolean,
  contentPolicy: MetadataContentPolicy | undefined,
  prRefChunkingSupported: boolean,
  operationEvidenceUnboundedPaging: boolean
): Promise<IsolatedPreparationResult> {
  const prepared: PreparedAgentSessionPayload[] = [];
  const failures: PreparedSessionFailure[] = [];
  for (const session of candidateSessions) {
    try {
      const sessionPayloads = await preparePayloads(
        [session],
        maxBytes,
        compress,
        activityChunkingSupported,
        contentPolicy,
        prRefChunkingSupported,
        operationEvidenceUnboundedPaging
      );
      prepared.push(...sessionPayloads);
    } catch (sessionError) {
      failures.push({ session, error: sessionError });
    }
  }
  return { prepared, failures };
}

export type PreparationFailureDeps = {
  chargeTransportError: (sessionId: string, error: unknown) => boolean;
  emitBatchTelemetry: (event: SessionSyncBatchEvent) => void;
};

export function handlePreparationFailures(
  deps: PreparationFailureDeps,
  failures: PreparedSessionFailure[],
  prepStartedMs: number
): void {
  let anyDeadLettered = false;
  for (const failure of failures) {
    const deadLettered = deps.chargeTransportError(
      failure.session.externalSessionId,
      failure.error
    );
    anyDeadLettered ||= deadLettered;
  }
  deps.emitBatchTelemetry({
    outcome: anyDeadLettered
      ? DesktopSyncBatchOutcome.DeadLetter
      : DesktopSyncBatchOutcome.Failure,
    payloadBytes: 0,
    latencyMs: Math.max(0, Date.now() - prepStartedMs),
    reason: SyncReason.TransportError,
  });
}

export async function selectHydratableCandidateIds(
  source: AgentSessionSyncSource,
  candidateIds: string[],
  compress: boolean,
  deps: {
    contentByteCap: number;
    deadLetterOversized: (id: string, payloadBytes: number) => void;
  }
): Promise<string[]> {
  if (compress) {
    return candidateIds;
  }
  if (!source.findLocallyOversizedSessions) {
    return candidateIds;
  }
  const oversizedRows = readLocallyOversizedSessions(
    await source.findLocallyOversizedSessions(
      candidateIds,
      deps.contentByteCap
    ),
    deps.contentByteCap
  );
  if (oversizedRows.length === 0) {
    return candidateIds;
  }

  const oversizedById = new Map(
    oversizedRows.map((row) => [row.id, row.payloadBytes])
  );
  const hydratableIds: string[] = [];
  for (const id of candidateIds) {
    const payloadBytes = oversizedById.get(id);
    if (payloadBytes === undefined) {
      hydratableIds.push(id);
      continue;
    }
    if (hydratableIds.length > 0) {
      break;
    }
    deps.deadLetterOversized(id, payloadBytes);
  }
  return hydratableIds;
}

export function reportUnsendableComponentUsage(
  units: UnsendableComponentUnits | undefined
): void {
  reportCollectorRecordsDropped({
    reason: CollectorRecordsDroppedReason.ComponentUsagePayloadBudget,
    count: units?.rows ?? 0,
  });
}

export type PreparationCapabilities = Pick<
  AgentSessionSyncCapabilities,
  | "activityChunking"
  | "prRefChunking"
  | "tokenEventOwner"
  | "operationEvidencePaging"
  | "operationEvidenceUnboundedPaging"
>;

export function withTokenEventOwnersFor(
  sessions: SyncedAgentSession[],
  ownersAccepted: boolean
): SyncedAgentSession[] {
  if (ownersAccepted) {
    return sessions;
  }
  return sessions.map((session) => {
    const { operationEvidence: _evidence, ...withoutEvidence } = session;
    return session.tokenEvents?.some(
      (event) => event.agentExternalId !== undefined
    )
      ? {
          ...withoutEvidence,
          tokenEvents: session.tokenEvents.map(
            ({ agentExternalId: _owner, ...event }) => event
          ),
        }
      : withoutEvidence;
  });
}

export function withOperationEvidencePagesFor(
  sessions: SyncedAgentSession[],
  pagingAccepted: boolean
): SyncedAgentSession[] {
  if (pagingAccepted) {
    return sessions;
  }
  return sessions.map((session) =>
    session.operationEvidence
      ? {
          ...session,
          operationEvidence: operationEvidencePageZero(
            session.operationEvidence
          ),
        }
      : session
  );
}
