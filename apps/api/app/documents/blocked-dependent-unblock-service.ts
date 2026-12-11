import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { isTerminalStatusForSubtype } from "@repo/api/src/types/document";
import { type TransactionClient, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { captureAutomatedUnblock } from "@/lib/artifact-activity-capture";
import {
  BLOCKED_STATUS,
  type BlockedCandidateRow,
  type InboundBlockerRow,
  liveBlockerEdgeFilter,
  selectUnblockableIds,
  UNBLOCKED_STATUS,
} from "./blocked-dependent-resolution";

type UnblockOutcome = {
  resolvedIds: string[];
  unblockedIds: string[];
};

const RECONCILE_BLOCKED_PAGE_SIZE = 200;

/**
 * Upper bound on candidate ids in any one `IN (…)` predicate. Bounds both the
 * bind-parameter count and the work inside a single transaction. A 200-row
 * guarded write expired the 5s interactive transaction this path ran under
 * before {@link UNBLOCK_CHUNK_TX_TIMEOUT_MS} — Prisma's default, still 5s
 * everywhere that does not override it. Smaller chunks preserve coverage while
 * each completed chunk is reported and audited independently. This is the real
 * bound on per-transaction work — {@link UNBLOCK_CHUNK_TX_TIMEOUT_MS} is only
 * the backstop for a chunk that runs slow, never a licence to widen this one.
 */
export const UNBLOCK_CANDIDATE_CHUNK_SIZE = 32;

export type ReconcileOutcome = {
  organizationId: string;
  scanned: number;
  resolvedIds: string[];
  unblockedIds: string[];
};

function emptyOutcome(): UnblockOutcome {
  return { resolvedIds: [], unblockedIds: [] };
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function resolveUnblockableIds(
  tx: TransactionClient,
  organizationId: string,
  candidateIds: readonly string[]
): Promise<string[]> {
  if (candidateIds.length === 0) {
    return [];
  }

  const candidates: BlockedCandidateRow[] = await tx.artifact.findMany({
    where: {
      organizationId,
      id: { in: [...candidateIds] },
      status: BLOCKED_STATUS,
    },
    select: { id: true, subtype: true },
  });
  if (candidates.length === 0) {
    return [];
  }

  const edges = await tx.artifactLink.findMany({
    where: {
      organizationId,
      linkType: LinkType.Blocks,
      targetId: { in: candidates.map((candidate) => candidate.id) },
    },
    select: { targetId: true, sourceId: true },
  });
  if (edges.length === 0) {
    return [];
  }

  const sources = await tx.artifact.findMany({
    where: {
      organizationId,
      id: { in: [...new Set(edges.map((edge) => edge.sourceId))] },
    },
    select: { id: true, subtype: true, status: true },
  });
  const sourceById = new Map(sources.map((source) => [source.id, source]));

  const inboundBlockers: InboundBlockerRow[] = edges.map((edge) => ({
    targetId: edge.targetId,
    source: sourceById.get(edge.sourceId) ?? null,
  }));

  return selectUnblockableIds({ candidates, inboundBlockers });
}

async function unblockCandidateChunk(
  organizationId: string,
  candidateIds: readonly string[]
): Promise<UnblockOutcome> {
  const resolvedIds = await withDb((db) =>
    resolveUnblockableIds(db, organizationId, candidateIds)
  );
  if (resolvedIds.length === 0) {
    return emptyOutcome();
  }

  const written = await withDb((db) =>
    db.artifact.updateManyAndReturn({
      where: {
        organizationId,
        id: { in: resolvedIds },
        status: BLOCKED_STATUS,
        targetLinks: { none: liveBlockerEdgeFilter(organizationId) },
      },
      data: { status: UNBLOCKED_STATUS },
      select: { id: true },
    })
  );
  return { resolvedIds, unblockedIds: written.map((row) => row.id) };
}

async function resolveCandidatesInChunks(
  organizationId: string,
  candidateIds: readonly string[]
): Promise<string[]> {
  const resolved: string[] = [];
  for (const ids of chunk(candidateIds, UNBLOCK_CANDIDATE_CHUNK_SIZE)) {
    resolved.push(
      ...(await withDb((db) => resolveUnblockableIds(db, organizationId, ids)))
    );
  }
  return resolved;
}

async function forEachUnblockedChunk(
  organizationId: string,
  candidateIds: readonly string[],
  onCommitted: (chunkOutcome: UnblockOutcome) => void,
  captureInTx?: (
    tx: TransactionClient,
    chunkOutcome: UnblockOutcome
  ) => Promise<void>
): Promise<void> {
  for (const ids of chunk(candidateIds, UNBLOCK_CANDIDATE_CHUNK_SIZE)) {
    onCommitted(
      await withDb.tx(
        async (tx) => {
          const chunkOutcome = await unblockCandidateChunk(organizationId, ids);
          await captureInTx?.(tx, chunkOutcome);
          return chunkOutcome;
        },
        { timeout: UNBLOCK_CHUNK_TX_TIMEOUT_MS }
      )
    );
  }
}

function accumulate(into: UnblockOutcome, chunkOutcome: UnblockOutcome): void {
  into.resolvedIds.push(...chunkOutcome.resolvedIds);
  into.unblockedIds.push(...chunkOutcome.unblockedIds);
}

async function findUnblockCandidates(params: {
  organizationId: string;
  changedArtifactIds: readonly string[];
}): Promise<string[]> {
  const changedIds = [...new Set(params.changedArtifactIds)];
  if (changedIds.length === 0) {
    return [];
  }

  return await withDb(async (db) => {
    const changed = await db.artifact.findMany({
      where: { organizationId: params.organizationId, id: { in: changedIds } },
      select: { id: true, subtype: true, status: true },
    });

    const terminalIds = changed
      .filter((artifact) =>
        isTerminalStatusForSubtype(artifact.subtype, artifact.status)
      )
      .map((artifact) => artifact.id);
    if (terminalIds.length === 0) {
      return [];
    }

    const edges = await db.artifactLink.findMany({
      where: {
        organizationId: params.organizationId,
        linkType: LinkType.Blocks,
        sourceId: { in: terminalIds },
      },
      select: { targetId: true },
    });
    return [...new Set(edges.map((edge) => edge.targetId))];
  });
}

async function unblockDependentsOfChanged(params: {
  organizationId: string;
  changedArtifactIds: readonly string[];
}): Promise<UnblockOutcome> {
  const outcome = emptyOutcome();
  const candidateIds = await findUnblockCandidates(params);
  await forEachUnblockedChunk(
    params.organizationId,
    candidateIds,
    (chunkOutcome) => accumulate(outcome, chunkOutcome)
  );
  return outcome;
}

async function resolveBlocksForChangedArtifacts(params: {
  organizationId: string;
  changedArtifactIds: readonly string[];
}): Promise<UnblockOutcome> {
  const outcome = emptyOutcome();
  try {
    const candidateIds = await findUnblockCandidates(params);
    await forEachUnblockedChunk(
      params.organizationId,
      candidateIds,
      (chunkOutcome) => accumulate(outcome, chunkOutcome),
      (tx, chunkOutcome) =>
        auditUnblockedChunk(tx, params.organizationId, chunkOutcome)
    );
  } catch (error) {
    log.error("Failed to auto-clear blocked dependents", {
      organizationId: params.organizationId,
      changedCount: params.changedArtifactIds.length,
      unblockedBeforeFailure: outcome.unblockedIds.length,
      error: parseError(error),
    });
  }
  return outcome;
}

async function resolveBlocksForRemovedEdges(params: {
  organizationId: string;
  dependentIds: readonly string[];
}): Promise<UnblockOutcome> {
  const outcome = emptyOutcome();
  try {
    await forEachUnblockedChunk(
      params.organizationId,
      [...new Set(params.dependentIds)],
      (chunkOutcome) => accumulate(outcome, chunkOutcome),
      (tx, chunkOutcome) =>
        auditUnblockedChunk(tx, params.organizationId, chunkOutcome)
    );
  } catch (error) {
    log.error("Failed to auto-clear dependents of a removed BLOCKS edge", {
      organizationId: params.organizationId,
      dependentCount: params.dependentIds.length,
      unblockedBeforeFailure: outcome.unblockedIds.length,
      error: parseError(error),
    });
  }
  return outcome;
}

async function sweepBlockedArtifacts(params: {
  organizationId: string;
  pageSize?: number;
  handlePage: (candidateIds: string[]) => Promise<UnblockOutcome>;
}): Promise<ReconcileOutcome> {
  const pageSize = Math.max(1, params.pageSize ?? RECONCILE_BLOCKED_PAGE_SIZE);
  const resolvedIds: string[] = [];
  const unblockedIds: string[] = [];
  let scanned = 0;
  let cursor: string | undefined;

  for (;;) {
    const page = await withDb((db) =>
      db.artifact.findMany({
        where: {
          organizationId: params.organizationId,
          type: ArtifactType.Document,
          status: BLOCKED_STATUS,
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        select: { id: true },
        orderBy: { id: "asc" },
        take: pageSize,
      })
    );
    if (page.length === 0) {
      break;
    }

    scanned += page.length;
    cursor = page.at(-1)?.id;
    const outcome = await params.handlePage(page.map((row) => row.id));
    resolvedIds.push(...outcome.resolvedIds);
    unblockedIds.push(...outcome.unblockedIds);

    if (page.length < pageSize) {
      break;
    }
  }

  return {
    organizationId: params.organizationId,
    scanned,
    resolvedIds,
    unblockedIds,
  };
}

function reconcileStaleBlockedArtifacts(params: {
  organizationId: string;
  pageSize?: number;
}): Promise<ReconcileOutcome> {
  return sweepBlockedArtifacts({
    ...params,
    handlePage: async (candidateIds) => {
      const outcome = emptyOutcome();
      await forEachUnblockedChunk(
        params.organizationId,
        candidateIds,
        (chunkOutcome) => accumulate(outcome, chunkOutcome),
        (tx, chunkOutcome) =>
          auditUnblockedChunk(tx, params.organizationId, chunkOutcome)
      );
      return outcome;
    },
  });
}

function previewStaleBlockedArtifacts(params: {
  organizationId: string;
  pageSize?: number;
}): Promise<ReconcileOutcome> {
  return sweepBlockedArtifacts({
    ...params,
    handlePage: async (candidateIds) => ({
      resolvedIds: await resolveCandidatesInChunks(
        params.organizationId,
        candidateIds
      ),
      unblockedIds: [],
    }),
  });
}

function toUnblockChanges(
  artifactIds: readonly string[]
): Array<{ artifactId: string; before: string; after: string }> {
  return artifactIds.map((artifactId) => ({
    artifactId,
    before: BLOCKED_STATUS,
    after: UNBLOCKED_STATUS,
  }));
}

function auditUnblockedChunk(
  tx: TransactionClient,
  organizationId: string,
  chunkOutcome: UnblockOutcome
): Promise<void> {
  if (chunkOutcome.unblockedIds.length === 0) {
    return Promise.resolve();
  }
  return captureAutomatedUnblock({
    tx,
    organizationId,
    changes: toUnblockChanges(chunkOutcome.unblockedIds),
  });
}

export const blockedDependentUnblockService = {
  unblockDependentsOfChanged,
  resolveBlocksForChangedArtifacts,
  resolveBlocksForRemovedEdges,
  reconcileStaleBlockedArtifacts,
  previewStaleBlockedArtifacts,
};

const UNBLOCK_CHUNK_TX_TIMEOUT_MS = 30_000;
