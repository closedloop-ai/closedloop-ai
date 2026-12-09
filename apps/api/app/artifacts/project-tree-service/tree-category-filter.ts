import {
  ArtifactSubtype,
  ArtifactSubtypeAlias,
} from "@repo/api/src/types/artifact";
import {
  type ExternalParentLink,
  ProjectTreeCategory,
  type ProjectTreeResponse,
  type TreeNode,
} from "@repo/api/src/types/project-tree";
import { ArtifactType, Prisma } from "@repo/database";
import {
  type ArtifactWithAssignee,
  compareByStackRank,
  type ParentEdge,
} from "../artifact-tree-shared";

export function filterTreeToCategory(
  nodes: TreeNode[],
  externalParents: ExternalParentLink[],
  canonicalParents: Map<string, ParentEdge>,
  artifactsById: Map<string, ArtifactWithAssignee>,
  category?: ProjectTreeCategory
): {
  nodes: TreeNode[];
  externalParents: ExternalParentLink[];
  flatParents: ExternalParentLink[];
} {
  if (category === undefined) {
    return { externalParents, flatParents: [], nodes };
  }
  const flat: TreeNode[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    if (!seen.has(node.root.id) && matchesTreeCategory(node.root, category)) {
      seen.add(node.root.id);
      flat.push({ children: [], root: node.root });
    }
    for (const child of node.children) {
      if (seen.has(child.id) || !matchesTreeCategory(child, category)) {
        continue;
      }
      seen.add(child.id);
      const {
        linkType: _linkType,
        depth: _depth,
        parentId: _parentId,
        ...root
      } = child;
      flat.push({ children: [], root });
    }
  }
  flat.sort(compareByStackRank);
  return {
    externalParents: externalParents.filter((entry) => seen.has(entry.childId)),
    flatParents: buildFlatParents(flat, canonicalParents, artifactsById),
    nodes: flat,
  };
}

export function buildFlatParents(
  nodes: TreeNode[],
  canonicalParents: Map<string, ParentEdge>,
  artifactsById: Map<string, ArtifactWithAssignee>
): ExternalParentLink[] {
  const links: ExternalParentLink[] = [];
  for (const node of nodes) {
    const edge = canonicalParents.get(node.root.id);
    const parent = edge && artifactsById.get(edge.parentId);
    if (edge && parent) {
      links.push({ childId: node.root.id, linkType: edge.linkType, parent });
    }
  }
  return links;
}

export function withFlatParents(
  response: ProjectTreeResponse,
  flatParents: ExternalParentLink[]
): ProjectTreeResponse {
  const keptIds = new Set(response.nodes.map((node) => node.root.id));
  const kept = flatParents.filter((entry) => keptIds.has(entry.childId));
  if (kept.length === 0) {
    return response;
  }
  return { ...response, flatParents: kept };
}

function matchesTreeCategory(
  artifact: Pick<TreeNode["root"], "type" | "subtype">,
  category: ProjectTreeCategory
): boolean {
  switch (category) {
    case ProjectTreeCategory.Prds:
      return (
        artifact.type === ArtifactType.DOCUMENT &&
        artifact.subtype === ArtifactSubtype.Prd
      );
    case ProjectTreeCategory.Features:
      return (
        artifact.type === ArtifactType.DOCUMENT &&
        artifact.subtype === ArtifactSubtype.Feature
      );
    case ProjectTreeCategory.Plans:
      return (
        artifact.type === ArtifactType.DOCUMENT &&
        artifact.subtype === ArtifactSubtype.ImplementationPlan
      );
    case ProjectTreeCategory.Branches:
      return artifact.type === ArtifactType.BRANCH;
    default: {
      const exhaustive: never = category;
      return exhaustive;
    }
  }
}

export function projectTreeCategoryPredicate(
  category: ProjectTreeCategory
): Prisma.Sql {
  switch (category) {
    case ProjectTreeCategory.Prds:
      return Prisma.sql`a.type = ${ArtifactType.DOCUMENT}::"ArtifactType"
        AND a.subtype = ${ArtifactSubtype.Prd}::"ArtifactSubtype"`;
    case ProjectTreeCategory.Features:
      return Prisma.sql`a.type = ${ArtifactType.DOCUMENT}::"ArtifactType"
        AND a.subtype IN (${ArtifactSubtype.Feature}::"ArtifactSubtype",
          ${ArtifactSubtypeAlias.Issue}::"ArtifactSubtype")`;
    case ProjectTreeCategory.Plans:
      return Prisma.sql`a.type = ${ArtifactType.DOCUMENT}::"ArtifactType"
        AND a.subtype = ${ArtifactSubtype.ImplementationPlan}::"ArtifactSubtype"`;
    case ProjectTreeCategory.Branches:
      return Prisma.sql`a.type = ${ArtifactType.BRANCH}::"ArtifactType"`;
    default: {
      const exhaustive: never = category;
      return exhaustive;
    }
  }
}
