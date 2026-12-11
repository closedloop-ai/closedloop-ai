import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import type { AgentSessionOutboxAdoption } from "../agent-sync/agent-session-sync-source.js";
import { splitAgentSessionSyncSourceKey } from "../agent-sync/agent-session-sync-source.js";
import {
  isForeignOwnedSession,
  type SignedInUserIdentity,
} from "../util/user-identity.js";
import { recordComputeTargetEnvironment } from "./compute-target-environment-store.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { WriteQueueClass } from "./write-queue.js";

export const PARKED_OUTBOX_KEY_SEGMENT = "parked" as const;

export function buildParkedOutboxKey(
  lanePrefix: string,
  organizationId: string
): string {
  return `${lanePrefix}:${PARKED_OUTBOX_KEY_SEGMENT}:${organizationId}`;
}

const PARKED_LANE_PREFIX_SUFFIX = `:${PARKED_OUTBOX_KEY_SEGMENT}`;

type OutboxRowRef = {
  sourceKey: string;
  externalSessionId: string;
  syncClass: string;
  attemptCount: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  laneStalledSince: string | null;
  pendingSince: string | null;
  createdAt: string;
};

type SessionOwnerRow = {
  id: string;
  userId: string | null;
  organizationId: string | null;
};

export async function sqliteMaintainOutboxEnvironmentPartition(
  prisma: DesktopPrisma,
  sourceKey: string,
  identity: SignedInUserIdentity,
  environmentKey: string | null
): Promise<AgentSessionOutboxAdoption> {
  const empty: AgentSessionOutboxAdoption = {
    adoptedIds: [],
    declined: 0,
    skippedAlreadyLive: 0,
    retiredSourceKeys: 0,
    parkedRows: 0,
  };
  const lane = splitAgentSessionSyncSourceKey(sourceKey);
  if (!lane) {
    return empty;
  }
  if (environmentKey) {
    await recordComputeTargetEnvironment(
      prisma,
      lane.computeTargetId,
      environmentKey
    );
  }
  const parkedKey = buildParkedOutboxKey(
    lane.lanePrefix,
    identity.organizationId
  );
  const nonLiveKeys = await readNonLivePendingSourceKeys(prisma, sourceKey);
  const retiredKeys = filterRetiredSourceKeys(nonLiveKeys, lane);
  const legacyKeys = filterLegacyRevisionKeys(nonLiveKeys, lane);
  const candidateKeys = [...retiredKeys, ...legacyKeys, parkedKey, sourceKey];
  const candidates = await prisma.client.agentSessionSyncOutbox.findMany({
    where: { sourceKey: { in: candidateKeys }, status: OutboxStatus.Pending },
    select: {
      sourceKey: true,
      externalSessionId: true,
      syncClass: true,
      attemptCount: true,
      nextAttemptAt: true,
      lastError: true,
      laneStalledSince: true,
      pendingSince: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });
  if (candidates.length === 0) {
    return { ...empty, retiredSourceKeys: retiredKeys.length };
  }
  const owners = await readSessionOwners(
    prisma,
    candidates.map((row) => row.externalSessionId)
  );
  const legacyKeySet = new Set(legacyKeys);
  const legacyCandidates = candidates.filter((row) =>
    legacyKeySet.has(row.sourceKey)
  );
  const supersededIds = await readActiveRevisionCoverage(
    prisma,
    lane.lanePrefix,
    legacyCandidates.map((row) => row.externalSessionId)
  );

  const { adoptable, parkable, superseded, declined } = partitionCandidateRows({
    candidates,
    owners,
    identity,
    sourceKey,
    lanePrefix: lane.lanePrefix,
    legacyKeySet,
    supersededIds,
  });

  const adoptedIds = await adoptRows(prisma, sourceKey, adoptable, [
    ...retiredKeys,
    ...legacyKeys,
    parkedKey,
  ]);
  const parkedRows = await parkRows(prisma, parkable);
  await deleteSupersededRows(prisma, superseded);
  return {
    adoptedIds,
    declined,
    skippedAlreadyLive:
      dedupeOldestPerSession(adoptable).size - adoptedIds.length,
    retiredSourceKeys: retiredKeys.length,
    parkedRows,
  };
}

function partitionCandidateRows(input: {
  candidates: OutboxRowRef[];
  owners: Map<string, SessionOwnerRow>;
  identity: SignedInUserIdentity;
  sourceKey: string;
  lanePrefix: string;
  legacyKeySet: Set<string>;
  supersededIds: Set<string>;
}): {
  adoptable: OutboxRowRef[];
  parkable: Map<string, OutboxRowRef[]>;
  superseded: OutboxRowRef[];
  declined: number;
} {
  const adoptable: OutboxRowRef[] = [];
  const parkable = new Map<string, OutboxRowRef[]>();
  const superseded: OutboxRowRef[] = [];
  let declined = 0;
  for (const row of input.candidates) {
    if (
      input.legacyKeySet.has(row.sourceKey) &&
      input.supersededIds.has(row.externalSessionId)
    ) {
      superseded.push(row);
      continue;
    }
    const owner = input.owners.get(row.externalSessionId);
    const ownedBySignedIn =
      owner !== undefined &&
      owner.userId === input.identity.userId &&
      owner.organizationId === input.identity.organizationId;
    if (ownedBySignedIn) {
      if (row.sourceKey !== input.sourceKey) {
        adoptable.push(row);
      }
      continue;
    }
    if (isForeignOwnedSession(owner, input.identity)) {
      const destination = buildParkedOutboxKey(
        input.lanePrefix,
        owner.organizationId
      );
      if (row.sourceKey !== destination) {
        const group = parkable.get(destination) ?? [];
        group.push(row);
        parkable.set(destination, group);
      }
      continue;
    }
    if (row.sourceKey !== input.sourceKey) {
      declined += 1;
    }
  }
  return { adoptable, parkable, superseded, declined };
}

function filterRetiredSourceKeys(
  keys: readonly string[],
  lane: { lanePrefix: string; computeTargetId: string }
): string[] {
  return keys.filter((candidate) => {
    const parsed = splitAgentSessionSyncSourceKey(candidate);
    return (
      parsed !== null &&
      parsed.lanePrefix === lane.lanePrefix &&
      parsed.computeTargetId !== lane.computeTargetId
    );
  });
}

async function readNonLivePendingSourceKeys(
  prisma: DesktopPrisma,
  sourceKey: string
): Promise<string[]> {
  const rows = await prisma.client.agentSessionSyncOutbox.findMany({
    where: { status: OutboxStatus.Pending, sourceKey: { not: sourceKey } },
    select: { sourceKey: true },
    distinct: ["sourceKey"],
  });
  return rows.map((row) => row.sourceKey);
}

function filterLegacyRevisionKeys(
  keys: readonly string[],
  lane: { lanePrefix: string; computeTargetId: string }
): string[] {
  return keys.filter((candidate) => {
    const parsed = splitAgentSessionSyncSourceKey(candidate);
    if (parsed === null) {
      return false;
    }
    const revisionPrefix = parsed.lanePrefix.endsWith(PARKED_LANE_PREFIX_SUFFIX)
      ? parsed.lanePrefix.slice(0, -PARKED_LANE_PREFIX_SUFFIX.length)
      : parsed.lanePrefix;
    return (
      revisionPrefix !== lane.lanePrefix &&
      lane.lanePrefix.startsWith(`${revisionPrefix}:`)
    );
  });
}

async function readActiveRevisionCoverage(
  prisma: DesktopPrisma,
  activeLanePrefix: string,
  sessionIds: string[]
): Promise<Set<string>> {
  const covered = new Set<string>();
  for (const chunk of chunkForBind(sessionIds)) {
    const rows = await prisma.client.agentSessionSyncOutbox.findMany({
      where: { externalSessionId: { in: chunk } },
      select: { sourceKey: true, externalSessionId: true },
    });
    for (const row of rows) {
      if (row.sourceKey.startsWith(`${activeLanePrefix}:`)) {
        covered.add(row.externalSessionId);
      }
    }
  }
  return covered;
}

async function deleteSupersededRows(
  prisma: DesktopPrisma,
  superseded: OutboxRowRef[]
): Promise<void> {
  if (superseded.length === 0) {
    return;
  }
  const idsByKey = new Map<string, string[]>();
  for (const row of superseded) {
    const ids = idsByKey.get(row.sourceKey) ?? [];
    ids.push(row.externalSessionId);
    idsByKey.set(row.sourceKey, ids);
  }
  await prisma.write(
    async (client) => {
      for (const [key, ids] of idsByKey) {
        for (const chunk of chunkForBind(ids)) {
          await client.agentSessionSyncOutbox.deleteMany({
            where: {
              sourceKey: key,
              externalSessionId: { in: chunk },
              status: OutboxStatus.Pending,
            },
          });
        }
      }
    },
    undefined,
    { class: WriteQueueClass.Bulk }
  );
}

const ID_CHUNK_SIZE = 400;

type OutboxWriteClient = Parameters<Parameters<DesktopPrisma["write"]>[0]>[0];

async function deletePendingSourceCopies(
  client: OutboxWriteClient,
  rows: OutboxRowRef[]
): Promise<void> {
  const idsByOriginKey = new Map<string, string[]>();
  for (const row of rows) {
    const originIds = idsByOriginKey.get(row.sourceKey) ?? [];
    originIds.push(row.externalSessionId);
    idsByOriginKey.set(row.sourceKey, originIds);
  }
  for (const [originKey, originIds] of idsByOriginKey) {
    for (const chunk of chunkForBind(originIds)) {
      await client.agentSessionSyncOutbox.deleteMany({
        where: {
          sourceKey: originKey,
          externalSessionId: { in: chunk },
          status: OutboxStatus.Pending,
        },
      });
    }
  }
}

function chunkForBind<T>(items: readonly T[]): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += ID_CHUNK_SIZE) {
    chunks.push(items.slice(index, index + ID_CHUNK_SIZE));
  }
  return chunks;
}

async function readSessionOwners(
  prisma: DesktopPrisma,
  ids: string[]
): Promise<Map<string, SessionOwnerRow>> {
  const owners = new Map<string, SessionOwnerRow>();
  for (const chunk of chunkForBind(ids)) {
    const rows = await prisma.client.session.findMany({
      where: { id: { in: chunk } },
      select: { id: true, userId: true, organizationId: true },
    });
    for (const row of rows) {
      owners.set(row.id, row);
    }
  }
  return owners;
}

function dedupeOldestPerSession(
  rows: OutboxRowRef[]
): Map<string, OutboxRowRef> {
  const byId = new Map<string, OutboxRowRef>();
  for (const row of rows) {
    if (!byId.has(row.externalSessionId)) {
      byId.set(row.externalSessionId, row);
    }
  }
  return byId;
}

async function adoptRows(
  prisma: DesktopPrisma,
  sourceKey: string,
  adoptable: OutboxRowRef[],
  deletableKeys: string[]
): Promise<string[]> {
  if (adoptable.length === 0) {
    return [];
  }
  const byId = dedupeOldestPerSession(adoptable);
  const adoptableIds = [...byId.keys()];
  const now = new Date().toISOString();
  let adoptedIds: string[] = [];
  await prisma.write(
    async (client) => {
      const alreadyLive = new Set<string>();
      for (const chunk of chunkForBind(adoptableIds)) {
        const existing = await client.agentSessionSyncOutbox.findMany({
          where: { sourceKey, externalSessionId: { in: chunk } },
          select: { externalSessionId: true },
        });
        for (const row of existing) {
          alreadyLive.add(row.externalSessionId);
        }
      }
      const inserts = [...byId.values()].filter(
        (row) => !alreadyLive.has(row.externalSessionId)
      );
      for (const insertChunk of chunkForBind(inserts)) {
        await client.agentSessionSyncOutbox.createMany({
          data: insertChunk.map((row) => ({
            sourceKey,
            externalSessionId: row.externalSessionId,
            status: OutboxStatus.Pending,
            syncClass: row.syncClass,
            attemptCount: 0,
            nextAttemptAt: null,
            lastError: null,
            pendingSince: now,
            createdAt: now,
            updatedAt: now,
          })),
        });
      }
      for (const chunk of chunkForBind(adoptableIds)) {
        await client.agentSessionSyncOutbox.deleteMany({
          where: {
            sourceKey: { in: deletableKeys },
            externalSessionId: { in: chunk },
            status: OutboxStatus.Pending,
          },
        });
      }
      adoptedIds = inserts.map((row) => row.externalSessionId);
    },
    undefined,
    { class: WriteQueueClass.Bulk }
  );
  return adoptedIds;
}

async function parkRows(
  prisma: DesktopPrisma,
  parkable: Map<string, OutboxRowRef[]>
): Promise<number> {
  let parked = 0;
  for (const [destination, rows] of parkable) {
    const byId = dedupeOldestPerSession(rows);
    const ids = [...byId.keys()];
    const now = new Date().toISOString();
    await prisma.write(
      async (client) => {
        const alreadyParked = new Set<string>();
        for (const chunk of chunkForBind(ids)) {
          const existing = await client.agentSessionSyncOutbox.findMany({
            where: {
              sourceKey: destination,
              externalSessionId: { in: chunk },
            },
            select: { externalSessionId: true },
          });
          for (const row of existing) {
            alreadyParked.add(row.externalSessionId);
          }
        }
        const inserts = [...byId.values()].filter(
          (row) => !alreadyParked.has(row.externalSessionId)
        );
        for (const insertChunk of chunkForBind(inserts)) {
          await client.agentSessionSyncOutbox.createMany({
            data: insertChunk.map((row) => ({
              sourceKey: destination,
              externalSessionId: row.externalSessionId,
              status: OutboxStatus.Pending,
              syncClass: row.syncClass,
              attemptCount: row.attemptCount,
              nextAttemptAt: row.nextAttemptAt,
              lastError: row.lastError,
              laneStalledSince: row.laneStalledSince,
              pendingSince: row.pendingSince,
              createdAt: row.createdAt,
              updatedAt: now,
            })),
          });
        }
        await deletePendingSourceCopies(client, rows);
        parked += inserts.length;
      },
      undefined,
      { class: WriteQueueClass.Bulk }
    );
  }
  return parked;
}
