import { LinkType } from "@repo/api/src/types/artifact";
import type {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import type { AssignedTreeSort } from "@repo/api/src/types/assigned-tree-sort";
import type {
  AssignedArtifactTreeResponse,
  DetailedTreeChild,
  DetailedTreeNode,
  ExternalParentLink,
  ProjectTreeResponse,
  TreeNode,
  TreeTruncation,
} from "@repo/api/src/types/project-tree";
import {
  orderTreeTruncationReasons,
  TreeTruncationReason,
} from "@repo/api/src/types/project-tree";
import type { TagSummary } from "@repo/api/src/types/tag";
import { log } from "@repo/observability/log";
import { mapTagRelations } from "@/app/tags/tag-projection-select";
import {
  type ArtifactWithAssignee,
  compareByCreatedAtThenId,
  compareByStackRank,
  compareParentRankedArtifacts,
  flattenCanonicalSubtree,
  groupChildIdsByParent,
  type ParentEdge,
} from "./artifact-tree-shared";
import {
  MAX_TREE_ANCHORS,
  resolveTreeAnchors,
  type TreeAnchorFilters,
  type TreeAnchors,
} from "./assigned-artifact-tree-anchors";
import {
  collectAncestors,
  collectDescendants,
  loadArtifactsById,
  MAX_CHAIN_DEPTH,
  mergeParentEdges,
} from "./assigned-artifact-tree-graph";
import {
  type PageDescendant,
  resolveManuallyOrderedPageDescendants,
  resolvePageExternalParents,
  resolveRootPage,
} from "./assigned-artifact-tree-root-page";
import { resolveRootSectionPage } from "./assigned-tree-root-sections";
import {
  fetchTagRelationsByArtifact,
  type TagRelationRow,
} from "./project-tree-service/tag-relations-read";

const TRUNCATED_TREE_READ_EVENT = "assigned_artifact_tree_truncated";

export const assignedArtifactTreeService = {
  async getManuallyOrderedAssignedArtifactTree(
    assigneeId: string,
    organizationId: string,
    viewerUserId: string,
    filters: TreeAnchorFilters = {}
  ): Promise<AssignedArtifactTreeResponse> {
    const graph = await loadAssignedTreeGraph(
      assigneeId,
      organizationId,
      viewerUserId,
      filters
    );
    if (!graph) {
      return { nodes: [], externalParents: [] };
    }
    const tree = buildManuallyOrderedTree(
      graph.artifactsById,
      graph.parentEdges,
      graph.loadedIds
    );
    const tagRelations = await fetchTagRelationsByArtifact(
      tree.nodes.flatMap((node) => [
        node.root.id,
        ...node.children.map((child) => child.id),
      ]),
      organizationId
    );
    return withAssignedTreeTruncation(
      {
        ...tree,
        nodes: tree.nodes.map((node) => ({
          ...node,
          root: withTags(node.root, tagRelations),
          children: node.children.map((child) => withTags(child, tagRelations)),
        })),
      },
      graph,
      assigneeId,
      organizationId
    );
  },

  async getManuallyOrderedAssignedArtifactTreePage(
    assigneeId: string,
    organizationId: string,
    viewerUserId: string,
    paging: {
      limit: number;
      offset: number;
      sort?: AssignedTreeSort;
    },
    filters: TreeAnchorFilters = {}
  ): Promise<AssignedArtifactTreeResponse> {
    const rootPage = await resolveRootPage({
      assigneeId,
      organizationId,
      viewerUserId,
      limit: paging.limit,
      offset: paging.offset,
      filters,
      sort: paging.sort,
    });
    const page = {
      offset: paging.offset,
      limit: paging.limit,
      total: rootPage.total,
    };
    if (rootPage.ids.length === 0) {
      return { nodes: [], externalParents: [], page };
    }
    return await materializeManuallyOrderedPageRoots({
      assigneeId,
      organizationId,
      page,
      rootIds: rootPage.ids,
      rootTotal: rootPage.total,
    });
  },

  async getManuallyOrderedAssignedArtifactTreeSectionPage(
    assigneeId: string,
    organizationId: string,
    viewerUserId: string,
    grouping: {
      groupBy: Exclude<ArtifactGroupByMode, typeof ArtifactGroupByMode.None>;
      ordering: ArtifactSectionOrdering;
      pageIndex: number;
      pageSize: number;
      sort?: AssignedTreeSort;
    },
    filters: TreeAnchorFilters = {}
  ): Promise<AssignedArtifactTreeResponse> {
    const sectionPage = await resolveRootSectionPage({
      assigneeId,
      filters,
      groupBy: grouping.groupBy,
      ordering: grouping.ordering,
      organizationId,
      pageIndex: grouping.pageIndex,
      pageSize: grouping.pageSize,
      sort: grouping.sort,
      viewerUserId,
    });
    return await materializeManuallyOrderedPageRoots({
      assigneeId,
      organizationId,
      page: {
        limit: grouping.pageSize,
        pageIndex: grouping.pageIndex,
        ordering: grouping.ordering,
        rowsBefore: sectionPage.rowsBefore,
        sections: sectionPage.sections.map((section) => ({
          continued: section.continued,
          rootIds: section.ids,
          total: section.total,
        })),
        total: sectionPage.total,
        totalPages: sectionPage.totalPages,
      },
      rootIds: sectionPage.ids,
      rootTotal: sectionPage.total,
    });
  },
};

async function loadAssignedTreeGraph(
  assigneeId: string,
  organizationId: string,
  viewerUserId: string,
  filters: TreeAnchorFilters
) {
  const anchors = await resolveTreeAnchors(
    assigneeId,
    organizationId,
    viewerUserId,
    filters
  );
  if (anchors.ids.length === 0) {
    return null;
  }
  const artifactsById = new Map<string, ArtifactWithAssignee>();
  const { loadedIds } = await loadArtifactsById(
    organizationId,
    anchors.ids,
    artifactsById
  );
  const [up, down] = await Promise.all([
    collectAncestors(organizationId, artifactsById, loadedIds),
    collectDescendants(organizationId, artifactsById, loadedIds),
  ]);
  const parentEdges = new Map<string, ParentEdge[]>();
  mergeParentEdges(parentEdges, up.parentEdges);
  mergeParentEdges(parentEdges, down.parentEdges);
  return {
    anchors,
    artifactsById,
    loadedIds,
    parentEdges,
    walkReasons: [...up.reasons, ...down.reasons],
  };
}

function withAssignedTreeTruncation(
  tree: AssignedArtifactTreeResponse,
  graph: NonNullable<Awaited<ReturnType<typeof loadAssignedTreeGraph>>>,
  assigneeId: string,
  organizationId: string
): AssignedArtifactTreeResponse {
  const truncation = resolveTruncation(graph.anchors, graph.walkReasons);
  if (!truncation) {
    return tree;
  }
  log.warn(TRUNCATED_TREE_READ_EVENT, {
    assigneeId,
    organizationId,
    anchorsIncluded: truncation.anchorsIncluded,
    anchorsMatchedAtLeast: truncation.anchorsMatchedAtLeast,
    reasons: truncation.reasons,
  });
  return { ...tree, truncation };
}

async function materializeManuallyOrderedPageRoots(input: {
  assigneeId: string;
  organizationId: string;
  page: NonNullable<ProjectTreeResponse["page"]>;
  rootIds: string[];
  rootTotal: number;
}): Promise<AssignedArtifactTreeResponse> {
  if (input.rootIds.length === 0) {
    return { externalParents: [], nodes: [], page: input.page };
  }
  const descendants = await resolveManuallyOrderedPageDescendants({
    organizationId: input.organizationId,
    rootIds: input.rootIds,
  });
  return hydratePageRoots(input, descendants);
}

async function hydratePageRoots(
  input: {
    assigneeId: string;
    organizationId: string;
    page: NonNullable<ProjectTreeResponse["page"]>;
    rootIds: string[];
    rootTotal: number;
  },
  descendants: PageDescendant[]
): Promise<AssignedArtifactTreeResponse> {
  const { assigneeId, organizationId, page, rootIds, rootTotal } = input;
  const nodeIds = [...rootIds, ...descendants.map((row) => row.id)];
  const [externalEdges, tagRelations] = await Promise.all([
    resolvePageExternalParents({ organizationId, nodeIds }),
    fetchTagRelationsByArtifact(nodeIds, organizationId),
  ]);

  const artifactsById = new Map<string, ArtifactWithAssignee>();
  const { hitNodeBudget } = await loadArtifactsById(
    organizationId,
    [...nodeIds, ...externalEdges.map((edge) => edge.parentId)],
    artifactsById
  );

  const nodes = assemblePagedNodes(
    rootIds,
    descendants,
    artifactsById,
    tagRelations
  );
  const externalParents = externalEdges.flatMap((edge) => {
    const parent = artifactsById.get(edge.parentId);
    return parent
      ? [{ childId: edge.childId, parent, linkType: edge.linkType }]
      : [];
  });
  if (!hitNodeBudget) {
    return { externalParents, nodes, page };
  }

  const truncation: TreeTruncation = {
    anchorsIncluded: rootIds.length,
    anchorsMatchedAtLeast: rootTotal,
    reasons: [TreeTruncationReason.NodeBudget],
  };
  log.warn(TRUNCATED_TREE_READ_EVENT, {
    anchorsIncluded: truncation.anchorsIncluded,
    anchorsMatchedAtLeast: truncation.anchorsMatchedAtLeast,
    assigneeId,
    organizationId,
    reasons: truncation.reasons,
    status: "degraded",
  });
  return { externalParents, nodes, page, truncation };
}

function assemblePagedNodes(
  rootIds: string[],
  descendants: PageDescendant[],
  artifactsById: Map<string, ArtifactWithAssignee>,
  tagRelations: ReadonlyMap<string, TagRelationRow[]>
): DetailedTreeNode[] {
  const childrenByRoot = new Map<string, DetailedTreeChild[]>();
  for (const row of descendants) {
    const artifact = artifactsById.get(row.id);
    if (!artifact) {
      continue;
    }
    const children = childrenByRoot.get(row.rootId) ?? [];
    children.push({
      ...withTags(artifact, tagRelations),
      depth: row.depth,
      linkType: LinkType.Produces,
      parentId: row.parentId,
    });
    childrenByRoot.set(row.rootId, children);
  }
  return rootIds.flatMap((rootId) => {
    const root = artifactsById.get(rootId);
    return root
      ? [
          {
            root: withTags(root, tagRelations),
            children: childrenByRoot.get(rootId) ?? [],
          },
        ]
      : [];
  });
}

function buildManuallyOrderedTree(
  artifactsById: Map<string, ArtifactWithAssignee>,
  parentEdges: Map<string, ParentEdge[]>,
  anchorIds: string[]
): ProjectTreeResponse {
  const { canonicalParents, externalParents } = classifyParentEdges(
    artifactsById,
    parentEdges
  );
  return assembleUnpagedTree(
    artifactsById,
    canonicalParents,
    externalParents,
    anchorIds,
    groupManuallyOrderedChildren(canonicalParents, artifactsById)
  );
}

function assembleUnpagedTree(
  artifactsById: Map<string, ArtifactWithAssignee>,
  canonicalParents: Map<string, ParentEdge>,
  externalParents: ExternalParentLink[],
  anchorIds: string[],
  childIdsByParent: Map<string, string[]>
): ProjectTreeResponse {
  const inScopeRootIds = resolveInScopeRootIds(anchorIds, canonicalParents);
  const nodes: TreeNode[] = [];
  const sortedArtifacts = Array.from(artifactsById.values()).sort(
    compareByCreatedAtThenId
  );
  for (const artifact of sortedArtifacts) {
    if (canonicalParents.has(artifact.id) || !inScopeRootIds.has(artifact.id)) {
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

  return { nodes, externalParents };
}

function classifyParentEdges(
  artifactsById: Map<string, ArtifactWithAssignee>,
  parentEdges: Map<string, ParentEdge[]>
): {
  canonicalParents: Map<string, ParentEdge>;
  externalParents: ExternalParentLink[];
} {
  const canonicalParents = new Map<string, ParentEdge>();
  const externalParents: ExternalParentLink[] = [];
  const seenExternalKeys = new Set<string>();

  for (const artifact of artifactsById.values()) {
    for (const edge of parentEdges.get(artifact.id) ?? []) {
      const parent = artifactsById.get(edge.parentId);
      if (!parent) {
        continue;
      }
      if (sharesProject(parent.projectId, artifact.projectId)) {
        if (edge.suppressed === true) {
          continue;
        }
        adoptCanonicalParent(canonicalParents, artifact.id, edge);
        continue;
      }
      const key = `${artifact.id}:${parent.id}`;
      if (seenExternalKeys.has(key)) {
        continue;
      }
      seenExternalKeys.add(key);
      externalParents.push({
        childId: artifact.id,
        parent,
        linkType: edge.linkType,
      });
    }
  }
  return { canonicalParents, externalParents };
}

function adoptCanonicalParent(
  canonicalParents: Map<string, ParentEdge>,
  childId: string,
  edge: ParentEdge
): void {
  const current = canonicalParents.get(childId);
  if (current && !(edge.canonical === true && current.canonical !== true)) {
    return;
  }
  if (createsCycle(childId, edge.parentId, canonicalParents)) {
    return;
  }
  canonicalParents.set(childId, edge);
}

function sharesProject(
  parentProjectId: string | null,
  childProjectId: string | null
): boolean {
  return parentProjectId !== null && parentProjectId === childProjectId;
}

function createsCycle(
  childId: string,
  parentId: string,
  canonicalParents: Map<string, ParentEdge>
): boolean {
  let cursor: string | undefined = parentId;
  for (let step = 0; step < MAX_CHAIN_DEPTH && cursor; step++) {
    if (cursor === childId) {
      return true;
    }
    cursor = canonicalParents.get(cursor)?.parentId;
  }
  return false;
}

function resolveInScopeRootIds(
  anchorIds: string[],
  canonicalParents: Map<string, ParentEdge>
): Set<string> {
  const rootIds = new Set<string>();
  for (const anchorId of anchorIds) {
    let cursor = anchorId;
    for (let step = 0; step < MAX_CHAIN_DEPTH; step++) {
      const parentId = canonicalParents.get(cursor)?.parentId;
      if (!parentId) {
        break;
      }
      cursor = parentId;
    }
    rootIds.add(cursor);
  }
  return rootIds;
}

function groupManuallyOrderedChildren(
  canonicalParents: Map<string, ParentEdge>,
  artifactsById: ReadonlyMap<string, ArtifactWithAssignee>
): Map<string, string[]> {
  const childIdsByParent = groupChildIdsByParent(canonicalParents);
  for (const childIds of childIdsByParent.values()) {
    childIds.sort((leftId, rightId) => {
      const left = artifactsById.get(leftId);
      const right = artifactsById.get(rightId);
      return left && right
        ? compareParentRankedArtifacts(left, right, canonicalParents)
        : leftId.localeCompare(rightId);
    });
  }
  return childIdsByParent;
}

function resolveTruncation(
  anchors: TreeAnchors,
  walkReasons: TreeTruncationReason[]
): TreeTruncation | null {
  const reasons = new Set<TreeTruncationReason>(walkReasons);
  if (anchors.matchedAtLeast > MAX_TREE_ANCHORS) {
    reasons.add(TreeTruncationReason.AnchorCap);
  }
  if (reasons.size === 0) {
    return null;
  }
  return {
    anchorsIncluded: anchors.ids.length,
    anchorsMatchedAtLeast: anchors.matchedAtLeast,
    reasons: orderTreeTruncationReasons(reasons),
  };
}

function withTags<T extends { id: string }>(
  artifact: T,
  tagRelations: ReadonlyMap<string, TagRelationRow[]>
): T & { tags: TagSummary[] } {
  return {
    ...artifact,
    tags: mapTagRelations(tagRelations.get(artifact.id) ?? []).map(
      ({ id, name, color }) => ({ id, name, color })
    ),
  };
}
