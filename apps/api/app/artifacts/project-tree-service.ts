import type {
  ArtifactViewDetails,
  DetailedTreeNode,
  ExternalParentLink,
  ProjectTreeDetailsResponse,
  ProjectTreeQueryFilters,
  ProjectTreeResponse,
  TreeNode,
} from "@repo/api/src/types/project-tree";
import {
  type ProjectTreeCategory,
  TreeTruncationReason,
} from "@repo/api/src/types/project-tree";
import {
  ArtifactType,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import {
  assembleViewDetails,
  buildArtifactViewDetails,
  readBestEffortViewDetails,
  readRequiredViewDetails,
} from "@/app/artifacts/project-tree-service/view-details";
import { branchContributorExistsSql } from "@/app/branches/branch-contribution-sql";
import { branchProductEligibilityService } from "@/app/branches/branch-product-eligibility-service";
import { branchProviderFallbackService } from "@/app/branches/branch-provider-fallback-service";
import { buildDocumentStatusMutation } from "@/app/documents/document-status-mutation-capability";
import { readProjectPlacementVersion } from "@/app/documents/project-artifact-placement-state";
import { basicUserSelect } from "@/lib/db-utils";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import {
  type ArtifactWithAssignee,
  applyBranchProductEligibility,
  applyBranchProviderFallbackAvailability,
  applySessionDisplayedStatus,
  compareByStackRank,
  compareParentRankedArtifacts,
  flattenCanonicalSubtree,
  groupChildIdsByParent,
  normalizeArtifactRowSubtype,
  type ParentEdge,
} from "./artifact-tree-shared";
import {
  type CanonicalParentLinkRow,
  resolveCanonicalParents,
} from "./project-tree-service/canonical-parents";
import {
  buildHierarchyResponse,
  flattenHierarchyWindow,
  hierarchyWindowTruncationReasons,
  type ProjectHierarchyReadError,
  projectHierarchyReadError,
} from "./project-tree-service/hierarchy-projection";
import { readProjectTreeIncomingLinks } from "./project-tree-service/incoming-links";
import {
  isFirstProjectTreeRead,
  readProjectArtifactTotals,
} from "./project-tree-service/project-artifact-totals";
import { readBoundedProjectHierarchy } from "./project-tree-service/project-hierarchy-read";
import { readProjectHierarchySnapshot } from "./project-tree-service/project-hierarchy-sort-fallback";
import { foldProjectTreeSortMarks } from "./project-tree-service/project-tree-sort-revision";
import type { TagRelationRow } from "./project-tree-service/tag-relations-read";
import {
  buildFlatParents,
  filterTreeToCategory,
  withFlatParents,
} from "./project-tree-service/tree-category-filter";
import { sessionDisplayedStatusService } from "./session-displayed-status-service";

export const projectTreeService = {
  getProjectTree(
    projectId: string,
    organizationId: string,
    options: ProjectTreeQueryFilters = {}
  ): Promise<ProjectTreeResponse> {
    return readProjectHierarchySnapshot(
      options,
      async (tx, useStoredOrder) =>
        (
          await buildBoundedHierarchySnapshot(
            tx,
            projectId,
            organizationId,
            options,
            useStoredOrder
          )
        ).tree
    );
  },

  async getManuallyOrderedProjectTree(
    projectId: string,
    organizationId: string,
    options: ProjectTreeQueryFilters = {}
  ): Promise<ProjectTreeResponse> {
    const contributorBranchIds = await fetchContributorBranchIds(
      projectId,
      organizationId,
      options.contributorUserId
    );
    const cohort = await loadProjectTreeCohort(
      projectId,
      organizationId,
      contributorBranchIds
    );
    return buildManuallyOrderedProjectTree(
      projectId,
      organizationId,
      cohort.artifacts,
      options.contributorUserId,
      options.limit,
      options.category
    );
  },

  async getProjectTreeWithDetails(
    projectId: string,
    organizationId: string,
    options: ProjectTreeQueryFilters = {}
  ): Promise<ProjectTreeDetailsResponse> {
    const snapshot = await readProjectHierarchySnapshot(
      options,
      async (tx, useStoredOrder) => {
        const built = await buildBoundedHierarchySnapshot(
          tx,
          projectId,
          organizationId,
          options,
          useStoredOrder
        );
        return {
          ...built,
          required: await readRequiredViewDetails(
            built.artifacts,
            organizationId
          ),
        };
      }
    );

    const bestEffort = await readBestEffortViewDetails(
      snapshot.artifacts,
      organizationId
    );
    return attachProjectTreeDetails(
      snapshot.tree,
      assembleViewDetails(snapshot.artifacts, snapshot.required, bestEffort)
    );
  },

  async getManuallyOrderedProjectTreeWithDetails(
    projectId: string,
    organizationId: string,
    options: ProjectTreeQueryFilters = {},
    readOptions: ProjectTreeDetailsReadOptions = {}
  ): Promise<ProjectTreeDetailsResponse> {
    const contributorBranchIds = await fetchContributorBranchIds(
      projectId,
      organizationId,
      options.contributorUserId
    );
    const cohort = await loadProjectTreeCohort(
      projectId,
      organizationId,
      contributorBranchIds
    );
    const [tree, detailsById] = await Promise.all([
      buildManuallyOrderedProjectTree(
        projectId,
        organizationId,
        cohort.artifacts,
        options.contributorUserId,
        options.limit,
        options.category
      ),
      buildArtifactViewDetails(
        cohort.artifacts,
        organizationId,
        cohort.tagRelations,
        readOptions.deferBestEffort
      ),
    ]);

    return attachProjectTreeDetails(tree, detailsById);
  },

  async addBestEffortViewDetails(
    tree: ProjectTreeDetailsResponse,
    organizationId: string
  ): Promise<ProjectTreeDetailsResponse> {
    const rows = tree.nodes.flatMap((node) => [node.root, ...node.children]);
    const bestEffort = await readBestEffortViewDetails(rows, organizationId);
    const detailsById = new Map<string, ArtifactViewDetails>();
    for (const { id } of rows) {
      const commentCount = bestEffort.commentCounts.get(id);
      const branchStatus = bestEffort.branchStatuses.get(id);
      if (commentCount !== undefined || branchStatus !== undefined) {
        detailsById.set(id, {
          ...(commentCount !== undefined && { commentCount }),
          ...(branchStatus !== undefined && { branchStatus }),
        });
      }
    }
    return {
      ...tree,
      nodes: tree.nodes.map((node) => ({
        ...node,
        root: attachViewDetails(node.root, detailsById),
        children: node.children.map((child) =>
          attachViewDetails(child, detailsById)
        ),
      })),
    };
  },

  getProjectTreeResult(
    projectId: string,
    organizationId: string,
    options: ProjectTreeQueryFilters = {}
  ): Promise<ProjectTreeReadResult<ProjectTreeResponse>> {
    return projectTreeReadResult(() =>
      projectTreeService.getProjectTree(projectId, organizationId, options)
    );
  },

  getProjectTreeWithDetailsResult(
    projectId: string,
    organizationId: string,
    options: ProjectTreeQueryFilters = {}
  ): Promise<ProjectTreeReadResult<ProjectTreeDetailsResponse>> {
    return projectTreeReadResult(() =>
      projectTreeService.getProjectTreeWithDetails(
        projectId,
        organizationId,
        options
      )
    );
  },

  foldSortMarks: foldProjectTreeSortMarks,
};

export type ProjectTreeReadResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: ProjectHierarchyReadError };

async function projectTreeReadResult<T>(
  read: () => Promise<T>
): Promise<ProjectTreeReadResult<T>> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    const expected = projectHierarchyReadError(error);
    if (expected) {
      return { error: expected, ok: false };
    }
    throw error;
  }
}

function attachProjectTreeDetails(
  tree: ProjectTreeResponse,
  detailsById: Map<string, ArtifactViewDetails>
): ProjectTreeDetailsResponse {
  const nodes: DetailedTreeNode[] = tree.nodes.map((node) => ({
    root: attachViewDetails(node.root, detailsById),
    children: node.children.map((child) =>
      attachViewDetails(child, detailsById)
    ),
    ...(node.hierarchy && { hierarchy: node.hierarchy }),
  }));

  return {
    nodes,
    externalParents: tree.externalParents,
    ...(tree.projectVersion && { projectVersion: tree.projectVersion }),
    ...(tree.hierarchyRevision && {
      hierarchyRevision: tree.hierarchyRevision,
    }),
    ...(tree.flatParents && { flatParents: tree.flatParents }),
    ...(tree.truncation && { truncation: tree.truncation }),
    ...(tree.hierarchy && { hierarchy: tree.hierarchy }),
    ...(tree.artifactTotals && { artifactTotals: tree.artifactTotals }),
  };
}

type BoundedHierarchySnapshot = {
  artifacts: ArtifactRow[];
  tree: ProjectTreeResponse;
};

async function buildBoundedHierarchySnapshot(
  tx: TransactionClient,
  projectId: string,
  organizationId: string,
  options: ProjectTreeQueryFilters,
  useStoredOrder: boolean
): Promise<BoundedHierarchySnapshot> {
  const { childCountsByParent, state, window } =
    await readBoundedProjectHierarchy(
      tx,
      projectId,
      organizationId,
      options,
      useStoredOrder
    );
  const flatCategoryRead =
    options.parentArtifactId === undefined && options.category !== undefined;
  const flatParentIds = flatCategoryRead
    ? [...window.includedArtifactIds].flatMap((artifactId) => {
        const parentId = state.canonicalParents.get(artifactId)?.parentId;
        return parentId ? [parentId] : [];
      })
    : [];
  const artifactIds = [
    ...new Set([...window.includedArtifactIds, ...flatParentIds]),
  ];
  const artifacts =
    artifactIds.length === 0
      ? []
      : await tx.artifact.findMany({
          where: { id: { in: artifactIds }, organizationId, projectId },
          include: { assignee: basicUserSelect },
        });
  const artifactsById = new Map<string, ArtifactWithAssignee>(
    artifacts.map((artifact) => [
      artifact.id,
      normalizeArtifactRowSubtype(artifact),
    ])
  );
  await enrichArtifactRows(organizationId, artifacts, artifactsById);

  const incomingExternalLinks = await readProjectTreeIncomingLinks(
    tx,
    organizationId,
    [...window.includedArtifactIds],
    artifactIds
  );
  const externalParents = await buildExternalParents(
    projectId,
    organizationId,
    incomingExternalLinks,
    undefined
  );
  const nodes = window.rootIds.flatMap((rootId): TreeNode[] => {
    const root = artifactsById.get(rootId);
    if (!root) {
      return [];
    }
    return [
      {
        root,
        children: flattenHierarchyWindow(rootId, artifactsById, state),
      },
    ];
  });
  const reasons = hierarchyWindowTruncationReasons(window);
  const legacyResponse: ProjectTreeResponse = {
    ...(isFirstProjectTreeRead(options) && {
      artifactTotals: await readProjectArtifactTotals(
        projectId,
        organizationId
      ),
    }),
    nodes,
    externalParents,
    projectVersion: window.mutationVersion ?? window.version,
    ...(reasons.length > 0 && {
      truncation: {
        anchorsIncluded: nodes.length,
        anchorsMatchedAtLeast: nodes.length + (window.rootNextCursor ? 1 : 0),
        reasons,
      },
    }),
  };
  const flatParents = flatCategoryRead
    ? buildFlatParents(nodes, state.canonicalParents, artifactsById)
    : [];
  return {
    artifacts,
    tree: buildHierarchyResponse({
      canonicalParents: flatCategoryRead
        ? new Map<string, ParentEdge>()
        : state.canonicalParents,
      childCountsByParent,
      childIdsByParent: state.childrenByParent,
      legacyResponse: withFlatParents(legacyResponse, flatParents),
      window,
    }),
  };
}

async function buildManuallyOrderedProjectTree(
  projectId: string,
  organizationId: string,
  artifacts: ArtifactRow[],
  contributorUserId: string | undefined,
  limit?: number,
  category?: ProjectTreeCategory
): Promise<ProjectTreeResponse> {
  const projectVersion = await readProjectPlacementVersion(
    projectId,
    organizationId
  );
  if (artifacts.length === 0) {
    return { nodes: [], externalParents: [], projectVersion };
  }

  const prepared = await prepareProjectTree(
    projectId,
    organizationId,
    artifacts,
    contributorUserId
  );
  const childIdsByParent = groupChildIdsByParent(prepared.canonicalParents);
  for (const [parentId, childIds] of childIdsByParent) {
    const children = childIds
      .map((id) => prepared.artifactsById.get(id))
      .filter((artifact): artifact is ArtifactWithAssignee =>
        Boolean(artifact)
      );
    children.sort((left, right) =>
      compareParentRankedArtifacts(left, right, prepared.canonicalParents)
    );
    childIdsByParent.set(
      parentId,
      children.map((artifact) => artifact.id)
    );
  }
  return {
    ...assembleProjectTree(prepared, childIdsByParent, limit, category),
    projectVersion,
  };
}

async function prepareProjectTree(
  projectId: string,
  organizationId: string,
  artifacts: ArtifactRow[],
  contributorUserId: string | undefined
) {
  const artifactsById = new Map<string, ArtifactWithAssignee>(
    artifacts.map((a) => [a.id, normalizeArtifactRowSubtype(a)])
  );
  await enrichArtifactRows(organizationId, artifacts, artifactsById);

  const links = await withDb((db) =>
    readProjectTreeIncomingLinks(
      db,
      organizationId,
      Array.from(artifactsById.keys())
    )
  );

  const internalLinks: CanonicalParentLinkRow[] = [];
  const incomingExternalLinks: CanonicalParentLinkRow[] = [];
  for (const link of links) {
    if (artifactsById.has(link.sourceId)) {
      internalLinks.push(link);
    } else {
      incomingExternalLinks.push(link);
    }
  }

  const externalParents = await buildExternalParents(
    projectId,
    organizationId,
    incomingExternalLinks,
    contributorUserId
  );

  return {
    artifactsById,
    canonicalParents: resolveCanonicalParents(internalLinks),
    externalParents,
  };
}

function assembleProjectTree(
  prepared: Awaited<ReturnType<typeof prepareProjectTree>>,
  childIdsByParent: Map<string, string[]>,
  limit?: number,
  category?: ProjectTreeCategory
): ProjectTreeResponse {
  const { artifactsById, canonicalParents, externalParents } = prepared;

  const nodes: TreeNode[] = [];

  for (const artifact of artifactsById.values()) {
    if (canonicalParents.has(artifact.id)) {
      continue;
    }
    nodes.push({
      root: artifact,
      children: flattenCanonicalSubtree(
        artifact.id,
        artifactsById,
        childIdsByParent,
        canonicalParents
      ),
    });
  }

  nodes.sort(compareByStackRank);

  const filtered = filterTreeToCategory(
    nodes,
    externalParents,
    canonicalParents,
    artifactsById,
    category
  );

  const response = withFlatParents(
    boundRootNodes(filtered.nodes, filtered.externalParents, limit),
    filtered.flatParents
  );
  return response;
}

type ProjectTreeDetailsReadOptions = { deferBestEffort?: boolean };

async function fetchContributorBranchIds(
  projectId: string,
  organizationId: string,
  contributorUserId: string | undefined
): Promise<string[] | null> {
  if (!contributorUserId) {
    return null;
  }
  const rows = await withDb((db) =>
    db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT a.id
      FROM artifacts a
      WHERE a.project_id = ${projectId}::uuid
        AND a.organization_id = ${organizationId}::uuid
        AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
        AND ${branchContributorExistsSql(contributorUserId)}
    `)
  );
  return rows.map((row) => row.id);
}

async function fetchContributorBranchIdsById(
  organizationId: string,
  branchIds: string[],
  contributorUserId: string
): Promise<Set<string>> {
  if (branchIds.length === 0) {
    return new Set();
  }
  const rows = await withDb((db) =>
    db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT a.id
      FROM artifacts a
      WHERE a.id IN (${Prisma.join(branchIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND a.organization_id = ${organizationId}::uuid
        AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
        AND ${branchContributorExistsSql(contributorUserId)}
    `)
  );
  return new Set(rows.map((row) => row.id));
}

function fetchProjectArtifacts(
  projectId: string,
  organizationId: string,
  contributorBranchIds: string[] | null
): Promise<ArtifactRow[]> {
  const contributorFilter =
    contributorBranchIds === null
      ? {}
      : {
          OR: [
            { type: { not: ArtifactType.BRANCH } },
            { id: { in: contributorBranchIds } },
          ],
        };
  return withDb((db) =>
    db.artifact.findMany({
      where: {
        projectId,
        organizationId,
        ...contributorFilter,
        AND: [sourceVisibleArtifactWhere(organizationId)],
      },
      include: { assignee: basicUserSelect },
    })
  );
}

function attachViewDetails<T extends { id: string }>(
  artifact: T,
  detailsById: Map<string, ArtifactViewDetails>
): T & ArtifactViewDetails {
  const details = detailsById.get(artifact.id);
  return details ? { ...artifact, ...details } : artifact;
}

function applyDocumentStatusMutation(
  artifactsById: Map<string, ArtifactWithAssignee>
): void {
  for (const [id, artifact] of artifactsById) {
    if (artifact.type === ArtifactType.DOCUMENT) {
      artifactsById.set(id, {
        ...artifact,
        statusMutation: buildDocumentStatusMutation(artifact.subtype),
      });
    }
  }
}

async function enrichArtifactRows(
  organizationId: string,
  artifacts: ArtifactRow[],
  artifactsById: Map<string, ArtifactWithAssignee>
): Promise<void> {
  const branchIds = artifacts
    .filter((artifact) => artifact.type === ArtifactType.BRANCH)
    .map((artifact) => artifact.id);
  const sessionIds = artifacts
    .filter((artifact) => artifact.type === ArtifactType.SESSION)
    .map((artifact) => artifact.id);
  const [eligibilityById, branchIdsWithFallback, displayedSessionStatusById] =
    await Promise.all([
      branchProductEligibilityService.findByIds(organizationId, branchIds),
      branchProviderFallbackService.findByIds(organizationId, branchIds),
      sessionDisplayedStatusService.findByIds(organizationId, sessionIds),
    ]);
  applyBranchProductEligibility(artifactsById, eligibilityById);
  applyBranchProviderFallbackAvailability(artifactsById, branchIdsWithFallback);
  applySessionDisplayedStatus(artifactsById, displayedSessionStatusById);
  applyDocumentStatusMutation(artifactsById);
}

async function buildExternalParents(
  projectId: string,
  organizationId: string,
  incomingExternalLinks: CanonicalParentLinkRow[],
  contributorUserId: string | undefined
): Promise<ExternalParentLink[]> {
  if (incomingExternalLinks.length === 0) {
    return [];
  }

  const externalSourceIds = Array.from(
    new Set(incomingExternalLinks.map((link) => link.sourceId))
  );

  const parents = await withDb((db) =>
    db.artifact.findMany({
      where: { id: { in: externalSourceIds }, organizationId },
      include: { assignee: basicUserSelect },
    })
  );

  const parentsById = new Map<string, ArtifactWithAssignee>(
    parents.map((p) => [p.id, normalizeArtifactRowSubtype(p)])
  );
  const externalBranchParentIds = parents
    .filter(
      (parent) =>
        parent.type === ArtifactType.BRANCH && parent.projectId !== projectId
    )
    .map((parent) => parent.id);
  const [visibleContributorBranchIds, eligibilityById, branchIdsWithFallback] =
    await Promise.all([
      contributorUserId
        ? fetchContributorBranchIdsById(
            organizationId,
            externalBranchParentIds,
            contributorUserId
          )
        : new Set<string>(),
      branchProductEligibilityService.findByIds(
        organizationId,
        externalBranchParentIds
      ),
      branchProviderFallbackService.findByIds(
        organizationId,
        externalBranchParentIds
      ),
    ]);
  applyBranchProductEligibility(parentsById, eligibilityById);
  applyBranchProviderFallbackAvailability(parentsById, branchIdsWithFallback);

  const result: ExternalParentLink[] = [];
  for (const link of incomingExternalLinks) {
    const parent = parentsById.get(link.sourceId);
    if (!parent) {
      continue;
    }
    if (parent.projectId === projectId) {
      continue;
    }
    if (
      contributorUserId &&
      parent.type === ArtifactType.BRANCH &&
      !visibleContributorBranchIds.has(parent.id)
    ) {
      continue;
    }
    result.push({
      childId: link.targetId,
      parent,
      linkType: link.linkType,
    });
  }
  return result;
}

function boundRootNodes(
  nodes: TreeNode[],
  externalParents: ExternalParentLink[],
  limit?: number
): ProjectTreeResponse {
  if (limit === undefined || nodes.length <= limit) {
    return { nodes, externalParents };
  }

  const boundedNodes = nodes.slice(0, limit);
  const keptIds = new Set<string>();
  for (const node of boundedNodes) {
    keptIds.add(node.root.id);
    for (const child of node.children) {
      keptIds.add(child.id);
    }
  }

  return {
    nodes: boundedNodes,
    externalParents: externalParents.filter((entry) =>
      keptIds.has(entry.childId)
    ),
    truncation: {
      anchorsIncluded: boundedNodes.length,

      anchorsMatchedAtLeast: nodes.length,

      reasons: [
        TreeTruncationReason.AnchorCap,
      ] satisfies TreeTruncationReason[],
    },
  };
}

type ArtifactRow = Prisma.ArtifactGetPayload<{
  include: { assignee: typeof basicUserSelect };
}>;

async function loadProjectTreeCohort(
  projectId: string,
  organizationId: string,
  contributorBranchIds: string[] | null
): Promise<{
  artifacts: ArtifactRow[];
  tagRelations?: Map<string, TagRelationRow[]>;
}> {
  return {
    artifacts: await fetchProjectArtifacts(
      projectId,
      organizationId,
      contributorBranchIds
    ),
  };
}
