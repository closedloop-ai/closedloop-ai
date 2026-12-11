import {
  type ArtifactSubtype,
  LinkType,
  normalizeArtifactSubtype,
} from "@repo/api/src/types/artifact";
import type { BranchProductEligibility } from "@repo/api/src/types/branch-product-eligibility";
import type { DocumentStatusMutationCapability } from "@repo/api/src/types/document-status-mutation";
import type { TreeChild, TreeNode } from "@repo/api/src/types/project-tree";
import type { SessionStatus } from "@repo/api/src/types/session-status";
import type { BasicUser } from "@repo/api/src/types/user";
import { type Artifact, ArtifactType, Prisma } from "@repo/database";

export type ArtifactWithAssignee = Omit<Artifact, "subtype"> & {
  subtype: ArtifactSubtype | null;
  assignee: BasicUser | null;
  productEligibility?: BranchProductEligibility;
  hasCompatibilityProviderFallback?: boolean;
  displayedSessionStatus?: SessionStatus;
  statusMutation?: DocumentStatusMutationCapability;
};

export function normalizeArtifactRowSubtype(
  row: Omit<Artifact, "subtype"> & {
    subtype: Artifact["subtype"];
    assignee: BasicUser | null;
  }
): ArtifactWithAssignee {
  return row.subtype
    ? { ...row, subtype: normalizeArtifactSubtype(row.subtype) }
    : { ...row, subtype: null };
}

export function applyBranchProductEligibility(
  artifactsById: Map<string, ArtifactWithAssignee>,
  eligibilityById: ReadonlyMap<string, BranchProductEligibility>
): void {
  for (const [id, artifact] of artifactsById) {
    if (artifact.type !== ArtifactType.BRANCH) {
      continue;
    }
    const productEligibility = eligibilityById.get(id);
    if (productEligibility) {
      artifactsById.set(id, { ...artifact, productEligibility });
    }
  }
}

export function applySessionDisplayedStatus(
  artifactsById: Map<string, ArtifactWithAssignee>,
  displayedById: ReadonlyMap<string, SessionStatus>
): void {
  for (const [id, displayedSessionStatus] of displayedById) {
    const artifact = artifactsById.get(id);
    if (artifact?.type === ArtifactType.SESSION) {
      artifactsById.set(id, { ...artifact, displayedSessionStatus });
    }
  }
}

export function applyBranchProviderFallbackAvailability(
  artifactsById: Map<string, ArtifactWithAssignee>,
  branchIdsWithFallback: ReadonlySet<string>
): void {
  for (const id of branchIdsWithFallback) {
    const artifact = artifactsById.get(id);
    if (artifact?.type === ArtifactType.BRANCH) {
      artifactsById.set(id, {
        ...artifact,
        hasCompatibilityProviderFallback: true,
      });
    }
  }
}

export function compareByStackRank(a: TreeNode, b: TreeNode): number {
  return compareStackRankKeys(a.root, b.root);
}

export type StackRankKeys = {
  id: string;
  sortOrder: number | null;
  createdAt: Date;
};

export function compareStackRankKeys(
  a: StackRankKeys,
  b: StackRankKeys
): number {
  const byRank = compareOptionalRanks(a.sortOrder, b.sortOrder);
  if (byRank !== null) {
    return byRank;
  }
  const byCreatedAt = b.createdAt.getTime() - a.createdAt.getTime();
  if (byCreatedAt !== 0) {
    return byCreatedAt;
  }
  return a.id.localeCompare(b.id);
}

export const STACK_RANK_ORDER_BY_SQL = Prisma.sql`a.sort_order ASC NULLS LAST, a.created_at DESC, a.id ASC`;

export type ParentEdge = {
  parentId: string;
  linkType: LinkType;
  sortOrder?: number | null;
  canonical?: boolean;
  suppressed?: boolean;
};

export function flattenCanonicalSubtree(
  rootId: string,
  artifactsById: Map<string, ArtifactWithAssignee>,
  childIdsByParent: Map<string, string[]>,
  canonicalParents: Map<string, ParentEdge>
): TreeChild[] {
  const children: TreeChild[] = [];
  const visited = new Set<string>([rootId]);
  const stack: Array<{ id: string; depth: number }> = [];
  pushCanonicalChildren(stack, childIdsByParent.get(rootId), 1);

  while (stack.length > 0) {
    const next = stack.pop();
    if (!next || visited.has(next.id)) {
      continue;
    }
    visited.add(next.id);
    const artifact = artifactsById.get(next.id);
    const edge = canonicalParents.get(next.id);
    if (!(artifact && edge)) {
      continue;
    }
    children.push({
      ...artifact,
      depth: next.depth,
      linkType: edge.linkType ?? LinkType.Produces,
      parentId: edge.parentId,
    });
    pushCanonicalChildren(stack, childIdsByParent.get(next.id), next.depth + 1);
  }

  return children;
}

function pushCanonicalChildren(
  stack: Array<{ id: string; depth: number }>,
  childIds: string[] | undefined,
  depth: number
): void {
  if (!childIds) {
    return;
  }
  for (let index = childIds.length - 1; index >= 0; index--) {
    const id = childIds[index];
    if (id) {
      stack.push({ id, depth });
    }
  }
}

export function groupChildIdsByParent(
  canonicalParents: Map<string, ParentEdge>
): Map<string, string[]> {
  const childIdsByParent = new Map<string, string[]>();
  for (const [childId, edge] of canonicalParents) {
    const siblings = childIdsByParent.get(edge.parentId);
    if (siblings) {
      siblings.push(childId);
      continue;
    }
    childIdsByParent.set(edge.parentId, [childId]);
  }
  return childIdsByParent;
}

export function compareByCreatedAtThenId(
  a: { id: string; createdAt: Date },
  b: { id: string; createdAt: Date }
): number {
  const byCreatedAt = a.createdAt.getTime() - b.createdAt.getTime();
  if (byCreatedAt !== 0) {
    return byCreatedAt;
  }
  return a.id.localeCompare(b.id);
}

export function compareParentRankedArtifacts(
  left: StackRankKeys,
  right: StackRankKeys,
  canonicalParents: ReadonlyMap<string, ParentEdge>
): number {
  const byRank = compareOptionalRanks(
    canonicalParents.get(left.id)?.sortOrder ?? null,
    canonicalParents.get(right.id)?.sortOrder ?? null
  );
  return byRank ?? compareByCreatedAtThenId(left, right);
}

function compareOptionalRanks(
  left: number | null,
  right: number | null
): number | null {
  if (left !== null && right !== null) {
    return left === right ? null : left - right;
  }
  if (left === null && right !== null) {
    return 1;
  }
  if (left !== null && right === null) {
    return -1;
  }
  return null;
}
