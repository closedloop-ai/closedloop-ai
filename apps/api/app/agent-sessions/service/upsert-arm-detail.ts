import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import type { JsonObject } from "@repo/api/src/types/common";
import {
  LEGACY_WAITING_WIRE_STATUS,
  type SessionStatus,
  TERMINAL_SESSION_STATUSES,
} from "@repo/api/src/types/session-status";
import { Prisma } from "@repo/database";
import { resolveChunkGating } from "./chunk-revision-gating";
import { mergeJsonArrayByKey, toDate } from "./coercion";
import { sanitizeMetadataForPersist } from "./metadata-sanitizer";
import {
  type PendingChunkAckContract,
  resolvePendingChunkAckContractPatch,
} from "./pending-chunk-ack-contract";
import { toTraceDetailPatch } from "./persist-session-children";

type PersistableAgent = SyncedAgentSession["agents"][number];

type CreateArmChunkColumns = {
  dataRevision: number | null;
  pendingChunkRevision: number | null;
  pendingChunkTotal: number | null;
  pendingChunkReceived: number | null;
  pendingChunkAckContract: PendingChunkAckContract | null;
};

type CreateArmDetail = CreateArmChunkColumns & {
  agentCount: number;
  agents: PersistableAgent[];
  awaitingInputSince: Date | null;
  pullRequests?: ReturnType<typeof toTraceDetailPatch>["pullRequests"];
  metadata: Prisma.InputJsonValue | typeof Prisma.DbNull;
};

export function resolveIngestAwaitingInputSince(
  session: SyncedAgentSession,
  existing: { awaitingInputSince: Date | null } | null
): Date | null {
  const declared = toDate(session.awaitingInputSince);
  if (declared || session.status !== LEGACY_WAITING_WIRE_STATUS) {
    return declared;
  }
  return (
    existing?.awaitingInputSince ??
    toDate(session.lastActivityAt) ??
    toDate(session.startedAt)
  );
}

export function resolvePersistableAgents(
  session: SyncedAgentSession,
  shouldReplace: boolean,
  existingAgents: Prisma.JsonValue | null | undefined
): PersistableAgent[] {
  const merged = shouldReplace
    ? session.agents
    : mergeJsonArrayByKey(existingAgents, session.agents, "externalAgentId");
  return merged.map((agent) => ({
    ...agent,
    metadata: sanitizeMetadataForPersist(agent.metadata),
  }));
}

export function resolveCreateArmAgents(
  persistedAgents: PersistableAgent[],
  session: SyncedAgentSession,
  shouldReplace: boolean
): PersistableAgent[] {
  if (shouldReplace) {
    return persistedAgents;
  }
  const incomingIds = new Set(
    session.agents.map((agent) => agent.externalAgentId)
  );
  return persistedAgents.filter((agent) =>
    incomingIds.has(agent.externalAgentId)
  );
}

export function resolveCreateArmChunkColumns(input: {
  incomingRevision: number | null | undefined;
  rowLevelAck: boolean;
  session: SyncedAgentSession;
}): CreateArmChunkColumns {
  const gate = resolveChunkGating({
    incomingRevision: input.incomingRevision,
    chunk: input.session.chunk,
    existingRevision: null,
    existingPendingRevision: null,
    existingPendingTotal: null,
    existingPendingReceived: null,
  });
  return {
    dataRevision: gate.shouldCommitRevision
      ? (input.incomingRevision ?? null)
      : null,
    pendingChunkRevision: gate.pendingChunkPatch.pendingChunkRevision ?? null,
    pendingChunkTotal: gate.pendingChunkPatch.pendingChunkTotal ?? null,
    pendingChunkReceived: gate.pendingChunkPatch.pendingChunkReceived ?? null,
    pendingChunkAckContract:
      resolvePendingChunkAckContractPatch(
        gate.pendingChunkPatch,
        input.rowLevelAck
      ).pendingChunkAckContract ?? null,
  };
}

export function resolveCreateArmDetail(input: {
  incomingRevision: number | null | undefined;
  incomingStatus: SessionStatus;
  rowLevelAck: boolean;
  incomingMetadata: JsonObject | null;
  persistedAgents: PersistableAgent[];
  session: SyncedAgentSession;
  shouldReplace: boolean;
}): CreateArmDetail {
  const agents = resolveCreateArmAgents(
    input.persistedAgents,
    input.session,
    input.shouldReplace
  );
  const { pullRequests } = toTraceDetailPatch(input.session, {
    includePullRequests: true,
    includeTraceDurations: false,
    storedPullRequests: null,
  });
  return {
    ...resolveCreateArmChunkColumns({
      incomingRevision: input.incomingRevision,
      rowLevelAck: input.rowLevelAck,
      session: input.session,
    }),
    agentCount: agents.length,
    agents,
    awaitingInputSince: TERMINAL_SESSION_STATUSES.has(input.incomingStatus)
      ? null
      : resolveIngestAwaitingInputSince(input.session, null),
    ...(pullRequests === undefined ? {} : { pullRequests }),
    metadata: input.incomingMetadata ?? Prisma.DbNull,
  };
}
