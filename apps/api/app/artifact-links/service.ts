import type { AgentSessionFieldMutationError } from "@repo/api/src/types/agent-session-field-mutation";
import type {
  ArtifactLink,
  ArtifactLinkBranchMeasurements,
  ArtifactLinkPage,
  ArtifactParentProjection,
  BatchMoveArtifactsInput,
  CreateArtifactLinkInput,
} from "@repo/api/src/types/artifact";
import { LinkDirection, LinkType } from "@repo/api/src/types/artifact";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import {
  createDbAcquisitionBudget,
  withDbAcquisitionBudget,
} from "@repo/database/acquisition-budget";
import { log } from "@repo/observability/log";
import type { LimitFunction } from "p-limit";
import {
  type BranchMeasurementEndpoint,
  readBranchEndpointMeasurements,
} from "@/app/branches/branch-endpoint-measurements";
import { branchProductEligibilityService } from "@/app/branches/branch-product-eligibility-service";
import { lockProjectRank } from "@/app/documents/document-sort-order";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { getPrismaErrorCode, matchesPrismaP2002Target } from "@/lib/db-utils";
import {
  sourceVisibleArtifactLinkWhere,
  sourceVisibleArtifactWhere,
} from "@/lib/github/source-access";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";
import {
  type BatchMoveArtifactsServiceResult,
  moveArtifactSelection,
  normalizedMoveInput,
} from "./batch-move-selection";
import {
  deletedLinkImplementationBranchId,
  derivedImplementationBranchId,
  linkWriteRecord,
  refreshBranchImplementationEvidence,
} from "./link-implementation-evidence";
import {
  ARTIFACT_LINK_SELECT,
  artifactLinkInclude,
  collectBranchEndpointIds,
  collectBranchEndpoints,
  hydrateLinksWithEndpoints,
  toArtifactLink,
  toArtifactLinkEndpoint,
  toArtifactLinkWithEndpoints,
} from "./link-projections";
import { reportOversizeLinkTree } from "./link-tree-oversize-log";
import {
  readLinkTreePage,
  saveLinkTreePages,
  sweepExpiredLinkTreePages,
} from "./link-tree-pages";
import { type AnnotatedLink, traverseLinkTree } from "./link-tree-traversal";
import {
  type ProducesLinkRefusal,
  refuseProducesLinkCycle,
  refuseProducesLinkDepth,
} from "./produces-link-admission";
import { nextProducesLinkSortOrder } from "./produces-link-sort-order";
import { attachSessionLinkEvidence } from "./resolved-link-evidence";
import { type ResolvedLinkWindow, splitPeekedPage } from "./resolved-page";

export const artifactLinksService = {
  sweepExpiredTreePages: sweepExpiredLinkTreePages,
  async createLink(
    organizationId: string,
    input: CreateArtifactLinkInput,
    recordCreated?: RecordWriteInTransaction<ArtifactLink>
  ): Promise<Result<ArtifactLink, CreateArtifactLinkFailure>> {
    if (input.sourceId === input.targetId) {
      return Result.err(Status.BadRequest);
    }

    const recordLink = linkWriteRecord(
      organizationId,
      await derivedImplementationBranchId(organizationId, input),
      recordCreated
    );
    try {
      return await writeInShape(recordLink, {
        unrecorded: async () => {
          const link =
            input.linkType === LinkType.Produces
              ? await createProducesLinkUnderPlacementLocks(
                  organizationId,
                  input
                )
              : await createOrdinaryLink(organizationId, input);
          if ("refusal" in link) {
            return Result.err(link.refusal);
          }
          return Result.ok(toArtifactLink(link));
        },
        recorded: async (record) => {
          const outcome = await withDb.tx(async (tx) => {
            const created =
              input.linkType === LinkType.Produces
                ? await createProducesLinkUnderPlacementLocks(
                    organizationId,
                    input
                  )
                : await createOrdinaryLink(organizationId, input);
            if ("refusal" in created) {
              return created;
            }
            const link = toArtifactLink(created);
            await record(tx, link);
            return { link };
          });
          if ("refusal" in outcome) {
            return Result.err(outcome.refusal);
          }
          return Result.ok(outcome.link);
        },
      });
    } catch (error) {
      if (isDuplicateArtifactLinkViolation(error)) {
        return Result.err(Status.Conflict);
      }
      throw error;
    }
  },

  findLinks(
    organizationId: string,
    artifactId: string,
    linkType?: LinkType
  ): Promise<ArtifactLink[]> {
    return withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          ...sourceVisibleArtifactLinkWhere(organizationId),
          OR: [
            { sourceId: artifactId, ...(linkType ? { linkType } : {}) },
            { targetId: artifactId, ...(linkType ? { linkType } : {}) },
          ],
        },
        orderBy: { createdAt: "desc" },
        select: ARTIFACT_LINK_SELECT,
      })
    ).then((links) => links.map(toArtifactLink));
  },

  findSourceLinks(
    organizationId: string,
    artifactId: string,
    linkType?: LinkType
  ): Promise<ArtifactLink[]> {
    return withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          ...sourceVisibleArtifactLinkWhere(organizationId),
          targetId: artifactId,
          ...(linkType ? { linkType } : {}),
        },
        orderBy: { createdAt: "desc" },
        select: ARTIFACT_LINK_SELECT,
      })
    ).then((links) => links.map(toArtifactLink));
  },

  findTargetLinks(
    organizationId: string,
    artifactId: string,
    linkType?: LinkType
  ): Promise<ArtifactLink[]> {
    return withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          ...sourceVisibleArtifactLinkWhere(organizationId),
          sourceId: artifactId,
          ...(linkType ? { linkType } : {}),
        },
        orderBy: { createdAt: "desc" },
        select: ARTIFACT_LINK_SELECT,
      })
    ).then((links) => links.map(toArtifactLink));
  },

  findLinksByDirection(
    organizationId: string,
    artifactId: string,
    direction: LinkDirection,
    linkType?: LinkType
  ): Promise<ArtifactLink[]> {
    if (direction === LinkDirection.Source) {
      return artifactLinksService.findSourceLinks(
        organizationId,
        artifactId,
        linkType
      );
    }
    if (direction === LinkDirection.Target) {
      return artifactLinksService.findTargetLinks(
        organizationId,
        artifactId,
        linkType
      );
    }
    return artifactLinksService.findLinks(organizationId, artifactId, linkType);
  },

  async findResolvedLinksPage(
    organizationId: string,
    artifactId: string,
    direction: LinkDirection,
    window: ResolvedLinkWindow,
    linkType?: LinkType,
    options: { branchMeasurements?: boolean } = {}
  ): Promise<ArtifactLinkPage> {
    const peeked = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          ...sourceVisibleArtifactLinkWhere(organizationId),
          ...buildDirectionFilter(artifactId, direction),
          ...(linkType ? { linkType } : {}),
        },
        include: artifactLinkInclude,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: window.skip,
        take: window.take,
      })
    );
    const { pageLinks, nextCursor } = splitPeekedPage(peeked, window);

    const branchEndpoints = collectBranchEndpoints(pageLinks);
    const branchIds = branchEndpoints.map((endpoint) => endpoint.id);
    const limiter = createDbFanoutLimiter();
    const [eligibilityById, measurementsById] = await withDbAcquisitionBudget(
      async () =>
        await Promise.all([
          limiter(() =>
            branchProductEligibilityService.findByIds(organizationId, branchIds)
          ),
          options.branchMeasurements
            ? readBranchMeasurementsFailOpen(
                organizationId,
                branchEndpoints,
                limiter
              )
            : undefined,
        ]),
      createDbAcquisitionBudget()
    );
    const links = pageLinks.map((link) =>
      toArtifactLinkWithEndpoints(link, eligibilityById, measurementsById)
    );
    const items = (await isAttributionEvidenceEnabledForOrganization(
      organizationId
    ))
      ? await attachSessionLinkEvidence(organizationId, links)
      : links;
    return nextCursor === undefined ? { items } : { items, nextCursor };
  },

  async findSelectedParentProjections(
    organizationId: string,
    targetIds: string[],
    options: { linkType?: LinkType } = {}
  ): Promise<ArtifactParentProjection[]> {
    if (targetIds.length === 0) {
      return [];
    }

    const projectionsByTargetId = new Map<string, ArtifactParentProjection>();
    for (const targetId of targetIds) {
      projectionsByTargetId.set(targetId, {
        targetId,
        linkId: null,
        linkType: null,
        linkCreatedAt: null,
        parentArtifact: null,
      });
    }

    const rows = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          targetId: { in: targetIds },
          ...sourceVisibleArtifactLinkWhere(organizationId),
          linkType: options.linkType ?? LinkType.Produces,
        },
        include: artifactLinkInclude,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })
    );
    const eligibilityById = await branchProductEligibilityService.findByIds(
      organizationId,
      collectBranchEndpointIds(rows)
    );

    for (const row of rows) {
      const projection = projectionsByTargetId.get(row.targetId);
      if (!projection || projection.parentArtifact !== null) {
        continue;
      }
      projection.linkId = row.id;
      projection.linkType = row.linkType;
      projection.linkCreatedAt = row.createdAt;
      projection.parentArtifact = toArtifactLinkEndpoint(
        row.source,
        eligibilityById
      );
    }

    return targetIds.map((targetId) => ({
      ...(projectionsByTargetId.get(targetId) ?? {
        targetId,
        linkId: null,
        linkType: null,
        linkCreatedAt: null,
        parentArtifact: null,
      }),
    }));
  },

  async findResolvedLinkTreePage(
    organizationId: string,
    artifactId: string,
    direction: LinkDirection,
    maxDepth: number,
    window: ResolvedLinkWindow,
    linkType?: LinkType
  ): Promise<ArtifactLinkPage> {
    const sessionEvidenceEnabled =
      await isAttributionEvidenceEnabledForOrganization(organizationId);
    const scope = { organizationId, artifactId, direction, maxDepth, linkType };
    const cached = await readLinkTreePage(scope, window);
    if (cached) {
      const { pageLinks, ...continuation } = cached;
      const hydrated = await hydrateLinksWithEndpoints(
        organizationId,
        pageLinks
      );
      const items = sessionEvidenceEnabled
        ? await attachSessionLinkEvidence(organizationId, hydrated)
        : hydrated;
      return { items, ...continuation };
    }
    const annotated = await artifactLinksService.findLinkTree(
      organizationId,
      artifactId,
      direction,
      maxDepth,
      linkType
    );
    if (annotated.length === 0) {
      return { items: [] };
    }

    const links = annotated.map((entry) => entry.link);
    reportOversizeLinkTree({
      organizationId,
      artifactId,
      direction,
      maxDepth,
      linkType,
      links,
    });

    const { pageLinks, nextCursor } = splitPeekedPage(
      links.slice(window.skip, window.skip + window.take),
      window
    );
    const snapshotId = await saveLinkTreePages(scope, links, window);
    const hydrated = await hydrateLinksWithEndpoints(organizationId, pageLinks);
    const items = sessionEvidenceEnabled
      ? await attachSessionLinkEvidence(organizationId, hydrated)
      : hydrated;
    return nextCursor === undefined
      ? { items }
      : { items, nextCursor, ...(snapshotId ? { snapshotId } : {}) };
  },

  findLinkTree(
    organizationId: string,
    artifactId: string,
    direction: LinkDirection,
    maxDepth: number,
    linkType?: LinkType
  ): Promise<AnnotatedLink[]> {
    return traverseLinkTree(
      organizationId,
      artifactId,
      direction,
      maxDepth,
      linkType
    );
  },

  async batchMoveArtifacts(
    organizationId: string,
    input: BatchMoveArtifactsInput
  ): Promise<
    Result<
      BatchMoveArtifactsServiceResult,
      StatusCode | AgentSessionFieldMutationError
    >
  > {
    const request = normalizedMoveInput(input);
    const result = await withDb.tx((tx) =>
      moveArtifactSelection(tx, organizationId, request)
    );

    if (result.ok) {
      log.info("[artifact-links-service] Batch moved artifacts", {
        organizationId,
        targetProjectId: request.targetProjectId,
        actualCount: result.value.movedArtifacts.length,
      });
    }

    return result;
  },

  async deleteLink(
    id: string,
    organizationId: string,
    recordDeleted?: RecordWriteInTransaction<{ deleted: boolean }>
  ): Promise<{ unblockCandidateIds: string[]; deleted: boolean }> {
    const derivedBranchId = await deletedLinkImplementationBranchId(
      id,
      organizationId
    );
    return await withDb.tx(async (tx) => {
      const link = await tx.artifactLink.findFirst({
        where: { id, organizationId },
        select: { targetId: true, linkType: true },
      });
      const { count } = await tx.artifactLink.deleteMany({
        where: { id, organizationId },
      });
      const deleted = count > 0;
      if (deleted && derivedBranchId) {
        await refreshBranchImplementationEvidence(
          tx,
          organizationId,
          derivedBranchId
        );
      }
      await recordDeleted?.(tx, { deleted });
      if (!deleted || link?.linkType !== LinkType.Blocks) {
        return { unblockCandidateIds: [], deleted };
      }
      return { unblockCandidateIds: [link.targetId], deleted };
    });
  },
};

async function assertArtifactInOrg(
  organizationId: string,
  artifactId: string
): Promise<void> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: {
        id: artifactId,
        organizationId,
        AND: [sourceVisibleArtifactWhere(organizationId)],
      },
      select: { id: true },
    })
  );
  if (!artifact) {
    throw new Error(`Artifact ${artifactId} not found in organization`);
  }
}

async function createOrdinaryLink(
  organizationId: string,
  input: CreateArtifactLinkInput
) {
  await Promise.all([
    assertArtifactInOrg(organizationId, input.sourceId),
    assertArtifactInOrg(organizationId, input.targetId),
  ]);
  return withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId: input.sourceId,
        targetId: input.targetId,
        linkType: input.linkType,
        metadata: input.metadata ?? Prisma.DbNull,
      },
    })
  );
}

function createProducesLinkUnderPlacementLocks(
  organizationId: string,
  input: CreateArtifactLinkInput
) {
  return withDb.tx(async (tx) => {
    const endpoints = await readLinkEndpoints(tx, organizationId, input);
    for (const projectId of [
      ...new Set(
        endpoints.flatMap((endpoint) =>
          endpoint.projectId ? [endpoint.projectId] : []
        )
      ),
    ].sort()) {
      await lockProjectRank(tx, projectId);
    }
    const lockedEndpoints = await readLinkEndpoints(tx, organizationId, input);
    assertLinkEndpointsPresent(lockedEndpoints, input);
    const sortOrder = await nextProducesLinkSortOrder(
      tx,
      organizationId,
      input.sourceId
    );
    const refusal =
      (await refuseProducesLinkCycle(
        tx,
        organizationId,
        input.sourceId,
        input.targetId
      )) ??
      (await refuseProducesLinkDepth(
        tx,
        organizationId,
        input,
        lockedEndpoints
      ));
    if (refusal) {
      return { refusal };
    }
    return tx.artifactLink.create({
      data: {
        organizationId,
        sourceId: input.sourceId,
        targetId: input.targetId,
        linkType: input.linkType,
        sortOrder,
        metadata: input.metadata ?? Prisma.DbNull,
      },
    });
  });
}

function readLinkEndpoints(
  tx: TransactionClient,
  organizationId: string,
  input: CreateArtifactLinkInput
) {
  return tx.artifact.findMany({
    where: {
      organizationId,
      id: { in: [input.sourceId, input.targetId] },
      AND: [sourceVisibleArtifactWhere(organizationId)],
    },
    select: { id: true, projectId: true },
  });
}

function assertLinkEndpointsPresent(
  endpoints: { id: string }[],
  input: CreateArtifactLinkInput
): void {
  const endpointIds = new Set(endpoints.map((endpoint) => endpoint.id));
  for (const artifactId of [input.sourceId, input.targetId]) {
    if (!endpointIds.has(artifactId)) {
      throw new Error(`Artifact ${artifactId} not found in organization`);
    }
  }
}

function buildDirectionFilter(
  artifactId: string,
  direction: LinkDirection
): Prisma.ArtifactLinkWhereInput {
  if (direction === LinkDirection.Source) {
    return { targetId: artifactId };
  }
  if (direction === LinkDirection.Target) {
    return { sourceId: artifactId };
  }
  return { OR: [{ sourceId: artifactId }, { targetId: artifactId }] };
}

export type CreateArtifactLinkFailure =
  | typeof Status.BadRequest
  | typeof Status.Conflict
  | ProducesLinkRefusal;

const ARTIFACT_LINK_UNIQUE_INDEX =
  "artifact_links_source_id_target_id_link_type_key";

const ARTIFACT_LINK_UNIQUE_COLUMNS = ["source_id", "target_id", "link_type"];
const ARTIFACT_LINK_UNIQUE_FIELDS = ["sourceId", "targetId", "linkType"];

function isDuplicateArtifactLinkViolation(error: unknown): boolean {
  if (getPrismaErrorCode(error) !== "P2002") {
    return false;
  }
  return matchesPrismaP2002Target(error, matchesArtifactLinkUniqueTarget);
}

function matchesArtifactLinkUniqueTarget(target: unknown): boolean {
  if (typeof target === "string") {
    return target === ARTIFACT_LINK_UNIQUE_INDEX;
  }
  if (!Array.isArray(target)) {
    return false;
  }
  return (
    target.includes(ARTIFACT_LINK_UNIQUE_INDEX) ||
    coversEveryColumn(target, ARTIFACT_LINK_UNIQUE_COLUMNS) ||
    coversEveryColumn(target, ARTIFACT_LINK_UNIQUE_FIELDS)
  );
}

function coversEveryColumn(target: unknown[], required: string[]): boolean {
  return (
    target.length === required.length &&
    required.every((column) => target.includes(column))
  );
}

async function readBranchMeasurementsFailOpen(
  organizationId: string,
  branchEndpoints: readonly BranchMeasurementEndpoint[],
  limiter: LimitFunction
): Promise<Map<string, ArtifactLinkBranchMeasurements> | undefined> {
  try {
    return await readBranchEndpointMeasurements(
      organizationId,
      branchEndpoints,
      limiter
    );
  } catch (error) {
    log.warn("telemetry.enrichment_failed", {
      enrichmentKind: "branch_endpoint_measurements",
      errorClass:
        error instanceof Error ? error.constructor.name : "UnknownError",
      requestedBranchCount: branchEndpoints.length,
    });
    return undefined;
  }
}
