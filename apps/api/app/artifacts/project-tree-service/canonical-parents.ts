import type { LinkType } from "@repo/api/src/types/artifact";
import type { Prisma } from "@repo/database";
import { z } from "zod";
import { jsonObjectSchema } from "@/lib/json-schema";
import {
  compareByCreatedAtThenId,
  type ParentEdge,
} from "../artifact-tree-shared";

export function resolveCanonicalParents(
  internalLinks: CanonicalParentLinkRow[]
): Map<string, ParentEdge> {
  const canonicalParents = new Map<string, ParentEdge>();
  const treeRoot = new Map<string, string>();
  const sortedLinks = orderCanonicalParentCandidates(internalLinks);

  for (const link of sortedLinks) {
    const hierarchy = readCanonicalHierarchyMetadata(link.metadata);
    if (hierarchy?.suppressed === true) {
      continue;
    }
    if (canonicalParents.has(link.targetId)) {
      continue;
    }
    const parentTreeRoot = findTreeRoot(treeRoot, link.sourceId);
    if (parentTreeRoot === link.targetId) {
      continue;
    }
    canonicalParents.set(link.targetId, {
      linkType: link.linkType,
      parentId: link.sourceId,
      sortOrder: link.sortOrder,
    });
    treeRoot.set(link.targetId, parentTreeRoot);
  }

  return canonicalParents;
}

function findTreeRoot(treeRoot: Map<string, string>, id: string): string {
  const walked: string[] = [];
  let current = id;
  let parent = treeRoot.get(current);
  while (parent !== undefined && parent !== current) {
    walked.push(current);
    current = parent;
    parent = treeRoot.get(current);
  }
  for (const node of walked) {
    treeRoot.set(node, current);
  }
  return current;
}

export type CanonicalParentLinkRow = {
  id: string;
  sourceId: string;
  targetId: string;
  linkType: LinkType;
  sortOrder: number | null;
  createdAt: Date;
  metadata?: Prisma.JsonValue | null;
};

export type CanonicalHierarchyMetadata = {
  canonical?: boolean;
  managed?: boolean;
  suppressed?: boolean;
  version?: number;
};

export function readCanonicalHierarchyMetadata(
  metadata: Prisma.JsonValue | null | undefined
): CanonicalHierarchyMetadata | undefined {
  const envelope = jsonObjectSchema.safeParse(metadata);
  if (!(envelope.success && "hierarchy" in envelope.data)) {
    return undefined;
  }
  const parsed = canonicalHierarchyMetadataSchema.safeParse(
    envelope.data.hierarchy
  );
  return parsed.success ? parsed.data : undefined;
}

function orderCanonicalParentCandidates(
  links: readonly CanonicalParentLinkRow[]
): CanonicalParentLinkRow[] {
  const legacyOrder = [...links].sort(compareByCreatedAtThenId);
  const firstCandidateTime = new Map<string, number>();
  for (const link of legacyOrder) {
    if (!firstCandidateTime.has(link.targetId)) {
      firstCandidateTime.set(link.targetId, link.createdAt.getTime());
    }
  }
  return legacyOrder.sort((left, right) => {
    const leftPreferred =
      readCanonicalHierarchyMetadata(left.metadata)?.canonical === true;
    const rightPreferred =
      readCanonicalHierarchyMetadata(right.metadata)?.canonical === true;
    const leftTime = leftPreferred
      ? (firstCandidateTime.get(left.targetId) ?? left.createdAt.getTime())
      : left.createdAt.getTime();
    const rightTime = rightPreferred
      ? (firstCandidateTime.get(right.targetId) ?? right.createdAt.getTime())
      : right.createdAt.getTime();
    if (leftTime !== rightTime) {
      return leftTime - rightTime;
    }
    const targetOrder = left.targetId.localeCompare(right.targetId);
    if (targetOrder !== 0) {
      return targetOrder;
    }
    if (leftPreferred !== rightPreferred) {
      return leftPreferred ? -1 : 1;
    }
    return compareByCreatedAtThenId(left, right);
  });
}

const canonicalHierarchyMetadataSchema = z.looseObject({
  canonical: z.boolean().optional(),
  managed: z.boolean().optional(),
  suppressed: z.boolean().optional(),
  version: z.number().int().nonnegative().optional(),
});
