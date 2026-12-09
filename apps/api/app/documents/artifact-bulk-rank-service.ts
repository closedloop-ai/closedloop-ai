import { createHash } from "node:crypto";
import { LinkType } from "@repo/api/src/types/artifact";
import type {
  BulkRankArtifactsRequest,
  BulkRankConflictDetail,
} from "@repo/api/src/types/project-artifact-bulk-rank";
import { BulkRankConflictReason } from "@repo/api/src/types/project-artifact-bulk-rank";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import {
  type ArtifactLink,
  ArtifactType,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import {
  compareStackRankKeys,
  type StackRankKeys,
} from "@/app/artifacts/artifact-tree-shared";
import { resolveCanonicalParents } from "@/app/artifacts/project-tree-service/canonical-parents";
import { documentService } from "@/app/documents/document-service";
import {
  lockProjectRank,
  STACK_RANK_GAP,
} from "@/app/documents/document-sort-order";
import { notFrozenTemplateWhere } from "@/app/documents/frozen-template";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

const RANK_EPOCH_HEX_LENGTH = 32;

type RankRootRow = StackRankKeys;

export type ProjectRankState = {
  rankEpoch: string;
  orderedRootIds: string[];
};

export type BulkRankWrite = {
  rankedArtifacts: { artifactId: string; sortOrderChanged: boolean }[];
};

export type BulkRankSuccess = {
  rankEpoch: string;
  orderedArtifactIds: string[];
  replayed: boolean;
};

export type BulkRankError = {
  status: StatusCode;
  message: string;
  conflict?: BulkRankConflictDetail;
};

export function computeRankEpoch(roots: readonly RankRootRow[]): string {
  const hash = createHash("sha256");
  for (const root of roots) {
    hash.update(`${root.id}:${root.sortOrder ?? ""}\n`);
  }
  return hash.digest("hex").slice(0, RANK_EPOCH_HEX_LENGTH);
}

async function readRankState(
  tx: TransactionClient,
  projectId: string,
  organizationId: string
): Promise<{
  state: ProjectRankState;
  documentIdsInProject: Set<string>;
  roots: RankRootRow[];
}> {
  const artifacts = await tx.artifact.findMany({
    where: { projectId, organizationId, AND: [notFrozenTemplateWhere()] },
    select: { id: true, type: true, sortOrder: true, createdAt: true },
  });

  const internalLinks = await readInternalProducesLinks(
    tx,
    organizationId,
    projectId
  );
  const canonicalParents = resolveCanonicalParents(internalLinks);

  const documentIdsInProject = new Set<string>();
  const roots: RankRootRow[] = [];
  for (const artifact of artifacts) {
    if (artifact.type !== ArtifactType.DOCUMENT) {
      continue;
    }
    documentIdsInProject.add(artifact.id);
    if (canonicalParents.has(artifact.id)) {
      continue;
    }
    roots.push({
      id: artifact.id,
      sortOrder: artifact.sortOrder,
      createdAt: artifact.createdAt,
    });
  }
  roots.sort(compareStackRankKeys);

  return {
    state: {
      rankEpoch: computeRankEpoch(roots),
      orderedRootIds: roots.map((root) => root.id),
    },
    documentIdsInProject,
    roots,
  };
}

async function readInternalProducesLinks(
  tx: TransactionClient,
  organizationId: string,
  projectId: string
): Promise<ArtifactLink[]> {
  const endInProject = { projectId, organizationId };
  const links = await tx.artifactLink.findMany({
    where: {
      organizationId,
      linkType: LinkType.Produces,
      source: endInProject,
      target: endInProject,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return links;
}

function findRankConflict(args: {
  requestedIds: readonly string[];
  expectedRankEpoch: string;
  state: ProjectRankState;
  documentIdsInProject: ReadonlySet<string>;
}): BulkRankConflictDetail | null {
  const { requestedIds, expectedRankEpoch, state, documentIdsInProject } = args;
  const requested = new Set(requestedIds);
  const currentRoots = new Set(state.orderedRootIds);

  const addedArtifactIds = state.orderedRootIds.filter(
    (id) => !requested.has(id)
  );
  const removedArtifactIds: string[] = [];
  const reparentedArtifactIds: string[] = [];
  for (const id of requestedIds) {
    if (currentRoots.has(id)) {
      continue;
    }
    if (documentIdsInProject.has(id)) {
      reparentedArtifactIds.push(id);
    } else {
      removedArtifactIds.push(id);
    }
  }

  const populationChanged =
    addedArtifactIds.length > 0 ||
    removedArtifactIds.length > 0 ||
    reparentedArtifactIds.length > 0;
  if (!populationChanged && expectedRankEpoch === state.rankEpoch) {
    return null;
  }

  return {
    reason: populationChanged
      ? BulkRankConflictReason.PopulationMismatch
      : BulkRankConflictReason.StaleEpoch,
    expectedRankEpoch,
    actualRankEpoch: state.rankEpoch,
    addedArtifactIds,
    removedArtifactIds,
    reparentedArtifactIds,
  };
}

function projectedRankEpoch(orderedArtifactIds: readonly string[]): string {
  const placeholderCreatedAt = new Date(0);
  return computeRankEpoch(
    orderedArtifactIds.map((id, index) => ({
      id,
      sortOrder: index * STACK_RANK_GAP,
      createdAt: placeholderCreatedAt,
    }))
  );
}

function getRankState(
  projectId: string,
  organizationId: string
): Promise<ProjectRankState> {
  return withDb.tx(
    async (tx) => {
      const { state } = await readRankState(tx, projectId, organizationId);
      return state;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
  );
}

function findCommittedEvent(
  projectId: string,
  organizationId: string,
  idempotencyKey: string
): Promise<CommittedRankEvent | null> {
  return withDb((db) =>
    readCommittedEvent(db, projectId, organizationId, idempotencyKey)
  );
}

type CommittedRankEvent = { rankEpoch: string; orderedArtifactIds: string[] };

function readCommittedEvent(
  client: Pick<TransactionClient, "projectRankEvent">,
  projectId: string,
  organizationId: string,
  idempotencyKey: string
): Promise<CommittedRankEvent | null> {
  return client.projectRankEvent.findUnique({
    where: {
      organizationId_projectId_idempotencyKey: {
        organizationId,
        projectId,
        idempotencyKey,
      },
    },
    select: { rankEpoch: true, orderedArtifactIds: true },
  });
}

const CLAIM_LOST = "claim-lost" as const;

async function bulkRankArtifacts(
  projectId: string,
  organizationId: string,
  input: BulkRankArtifactsRequest,
  actorUserId: string | null,
  recordRanked?: RecordWriteInTransaction<BulkRankWrite>
): Promise<Result<BulkRankSuccess, BulkRankError>> {
  const alreadyCommitted = await findCommittedEvent(
    projectId,
    organizationId,
    input.idempotencyKey
  );
  if (alreadyCommitted) {
    return Result.ok({ ...alreadyCommitted, replayed: true });
  }

  const outcome = await withDb.tx(async (tx) => {
    await lockProjectRank(tx, projectId);

    const committedUnderLock = await readCommittedEvent(
      tx,
      projectId,
      organizationId,
      input.idempotencyKey
    );
    if (committedUnderLock) {
      return Result.ok<BulkRankSuccess, BulkRankError>({
        ...committedUnderLock,
        replayed: true,
      });
    }

    const { state, documentIdsInProject, roots } = await readRankState(
      tx,
      projectId,
      organizationId
    );

    const conflict = findRankConflict({
      requestedIds: input.orderedArtifactIds,
      expectedRankEpoch: input.expectedRankEpoch,
      state,
      documentIdsInProject,
    });
    if (conflict) {
      return Result.err<BulkRankSuccess, BulkRankError>({
        status: Status.Conflict,
        message: `Project ${projectId} rank state changed since it was read`,
        conflict,
      });
    }

    const committedEpoch = projectedRankEpoch(input.orderedArtifactIds);
    const claim = await tx.projectRankEvent.createMany({
      data: [
        {
          organizationId,
          projectId,
          idempotencyKey: input.idempotencyKey,
          source: input.source,
          actorUserId,
          rankEpoch: committedEpoch,
          orderedArtifactIds: [...input.orderedArtifactIds],
        },
      ],
      skipDuplicates: true,
    });
    if (claim.count === 0) {
      return CLAIM_LOST;
    }

    await documentService.reorder(
      projectId,
      [...input.orderedArtifactIds],
      organizationId
    );
    await recordRanked?.(tx, rankedWrite(roots, input.orderedArtifactIds));

    return Result.ok<BulkRankSuccess, BulkRankError>({
      rankEpoch: committedEpoch,
      orderedArtifactIds: [...input.orderedArtifactIds],
      replayed: false,
    });
  });

  if (outcome !== CLAIM_LOST) {
    return outcome;
  }

  const committed = await findCommittedEvent(
    projectId,
    organizationId,
    input.idempotencyKey
  );
  if (!committed) {
    return Result.err({
      status: Status.Conflict,
      message: `Bulk rank operation ${input.idempotencyKey} is already in progress for project ${projectId}`,
    });
  }
  return Result.ok({ ...committed, replayed: true });
}

export const artifactBulkRankService = {
  getRankState,
  bulkRankArtifacts,
};

function rankedWrite(
  roots: readonly RankRootRow[],
  orderedArtifactIds: readonly string[]
): BulkRankWrite {
  const previous = new Map(roots.map((root) => [root.id, root.sortOrder]));
  return {
    rankedArtifacts: orderedArtifactIds.map((artifactId, index) => ({
      artifactId,
      sortOrderChanged: previous.get(artifactId) !== index * STACK_RANK_GAP,
    })),
  };
}
