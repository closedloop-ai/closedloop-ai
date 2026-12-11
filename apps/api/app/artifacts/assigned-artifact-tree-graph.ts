import { LinkType } from "@repo/api/src/types/artifact";
import { TreeTruncationReason } from "@repo/api/src/types/project-tree";
import { ArtifactType, type Prisma, withDb } from "@repo/database";
import { basicUserSelect } from "@/lib/db-utils";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import {
  type ArtifactWithAssignee,
  normalizeArtifactRowSubtype,
  type ParentEdge,
} from "./artifact-tree-shared";
import { readCanonicalHierarchyMetadata } from "./project-tree-service/canonical-parents";

export const MAX_CHAIN_DEPTH = 20;

export const MAX_TREE_NODES = 2000;

export const ID_CHUNK_SIZE = 500;

export type GraphWalkResult = {
  parentEdges: Map<string, ParentEdge[]>;
  reasons: TreeTruncationReason[];
};

export function chunkIds(ids: string[]): string[][] {
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += ID_CHUNK_SIZE) {
    chunks.push(ids.slice(start, start + ID_CHUNK_SIZE));
  }
  return chunks;
}

export async function loadArtifactsById(
  organizationId: string,
  ids: string[],
  artifactsById: Map<string, ArtifactWithAssignee>
): Promise<{ loadedIds: string[]; hitNodeBudget: boolean }> {
  const loadedIds: string[] = [];
  for (const chunk of chunkIds(ids)) {
    if (artifactsById.size >= MAX_TREE_NODES) {
      return { loadedIds, hitNodeBudget: true };
    }
    const rows = await withDb((db) =>
      db.artifact.findMany({
        where: {
          id: { in: chunk },
          organizationId,
          AND: [sourceVisibleArtifactWhere(organizationId)],
        },
        include: { assignee: basicUserSelect },
      })
    );
    for (const row of rows) {
      if (artifactsById.size >= MAX_TREE_NODES && !artifactsById.has(row.id)) {
        return { loadedIds, hitNodeBudget: true };
      }
      artifactsById.set(row.id, normalizeArtifactRowSubtype(row));
      loadedIds.push(row.id);
    }
  }
  return { loadedIds, hitNodeBudget: false };
}

export async function collectAncestors(
  organizationId: string,
  artifactsById: Map<string, ArtifactWithAssignee>,
  anchorIds: string[]
): Promise<GraphWalkResult> {
  const parentEdges = new Map<string, ParentEdge[]>();
  const reasons: TreeTruncationReason[] = [];
  const attemptedIds = new Set<string>(anchorIds);
  let frontier = anchorIds;

  for (let level = 0; level < MAX_CHAIN_DEPTH && frontier.length > 0; level++) {
    const links = await fetchLinksByTargetIds(organizationId, frontier);
    const candidateIds: string[] = [];
    for (const link of links) {
      addParentEdge(parentEdges, link);
      if (!attemptedIds.has(link.sourceId)) {
        attemptedIds.add(link.sourceId);
        candidateIds.push(link.sourceId);
      }
    }
    if (candidateIds.length === 0) {
      return { parentEdges, reasons };
    }

    const { loadedIds, hitNodeBudget } = await loadArtifactsById(
      organizationId,
      candidateIds,
      artifactsById
    );
    if (hitNodeBudget) {
      reasons.push(TreeTruncationReason.NodeBudget);
      return { parentEdges, reasons };
    }
    if (loadedIds.length === 0) {
      return { parentEdges, reasons };
    }
    frontier = loadedIds;
  }

  if (frontier.length > 0) {
    reasons.push(TreeTruncationReason.DepthCap);
  }
  return { parentEdges, reasons };
}

export async function collectDescendants(
  organizationId: string,
  artifactsById: Map<string, ArtifactWithAssignee>,
  anchorIds: string[]
): Promise<GraphWalkResult> {
  const parentEdges = new Map<string, ParentEdge[]>();
  const reasons: TreeTruncationReason[] = [];
  const attemptedIds = new Set<string>(anchorIds);
  let frontier = anchorIds;

  for (let level = 0; level < MAX_CHAIN_DEPTH && frontier.length > 0; level++) {
    const links = await fetchLinksBySourceIds(organizationId, frontier);
    const candidateIds: string[] = [];
    for (const link of links) {
      addParentEdge(parentEdges, link);
      if (!attemptedIds.has(link.targetId)) {
        attemptedIds.add(link.targetId);
        candidateIds.push(link.targetId);
      }
    }
    if (candidateIds.length === 0) {
      return { parentEdges, reasons };
    }

    const { loadedIds, hitNodeBudget } = await loadArtifactsById(
      organizationId,
      candidateIds,
      artifactsById
    );
    if (hitNodeBudget) {
      reasons.push(TreeTruncationReason.NodeBudget);
      return { parentEdges, reasons };
    }
    if (loadedIds.length === 0) {
      return { parentEdges, reasons };
    }
    frontier = loadedIds;
  }

  if (frontier.length > 0) {
    reasons.push(TreeTruncationReason.DepthCap);
  }
  return { parentEdges, reasons };
}

export function mergeParentEdges(
  into: Map<string, ParentEdge[]>,
  from: Map<string, ParentEdge[]>
): void {
  for (const [childId, edges] of from) {
    const existing = into.get(childId);
    if (!existing) {
      into.set(childId, [...edges]);
      continue;
    }
    for (const edge of edges) {
      if (!existing.some((known) => known.parentId === edge.parentId)) {
        existing.push(edge);
      }
    }
  }
}

function addParentEdge(
  parentEdges: Map<string, ParentEdge[]>,
  link: ParentEdgeLinkRow
): void {
  const hierarchy = readCanonicalHierarchyMetadata(link.metadata);
  const edge: ParentEdge = {
    parentId: link.sourceId,
    linkType: link.linkType,
    sortOrder: link.sortOrder,
    canonical: hierarchy?.canonical,
    suppressed: hierarchy?.suppressed,
  };
  const existing = parentEdges.get(link.targetId);
  if (!existing) {
    parentEdges.set(link.targetId, [edge]);
    return;
  }
  if (existing.some((known) => known.parentId === edge.parentId)) {
    return;
  }
  existing.push(edge);
}

async function fetchLinksByTargetIds(
  organizationId: string,
  childIds: string[]
): Promise<ParentEdgeLinkRow[]> {
  const results: ParentEdgeLinkRow[] = [];
  for (const chunk of chunkIds(childIds)) {
    const links = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          linkType: LinkType.Produces,
          targetId: { in: chunk },
          source: {
            type: { notIn: [...NON_TASK_ARTIFACT_TYPES] },
            AND: [sourceVisibleArtifactWhere(organizationId)],
          },
          target: { is: sourceVisibleArtifactWhere(organizationId) },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: PARENT_EDGE_LINK_SELECT,
      })
    );
    results.push(...links);
  }
  return results;
}

async function fetchLinksBySourceIds(
  organizationId: string,
  parentIds: string[]
): Promise<ParentEdgeLinkRow[]> {
  const results: ParentEdgeLinkRow[] = [];
  for (const chunk of chunkIds(parentIds)) {
    const links = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          linkType: LinkType.Produces,
          sourceId: { in: chunk },
          target: {
            type: { notIn: [...NON_TASK_ARTIFACT_TYPES] },
            AND: [sourceVisibleArtifactWhere(organizationId)],
          },
          source: { is: sourceVisibleArtifactWhere(organizationId) },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: PARENT_EDGE_LINK_SELECT,
      })
    );
    results.push(...links);
  }
  return results;
}

type ParentEdgeLinkRow = {
  sourceId: string;
  targetId: string;
  linkType: LinkType;
  sortOrder: number | null;
  metadata: Prisma.JsonValue | null;
};

const PARENT_EDGE_LINK_SELECT = {
  sourceId: true,
  targetId: true,
  linkType: true,
  sortOrder: true,
  metadata: true,
} as const satisfies Record<keyof ParentEdgeLinkRow, true>;

const NON_TASK_ARTIFACT_TYPES = [
  ArtifactType.BRANCH,
  ArtifactType.SESSION,
] as const;
