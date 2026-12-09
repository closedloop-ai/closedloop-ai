import { ProjectArtifactPlacementPosition } from "@repo/api/src/types/project-artifact-placement";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import {
  canPlaceProjectArtifactSubtrees,
  nestLastPlacement,
} from "./project-artifact-hierarchy-drop";
import { projectArtifactListRow } from "./project-artifact-list-adapter";

export function canNestInProjectTree(
  tree: ProjectTreeResponse,
  sourceIds: readonly string[],
  targetId: string
): boolean {
  const rows = projectTreeHierarchyRows(tree);
  const known = new Set(rows.map((row) => row.id));
  if (!(known.has(targetId) && sourceIds.every((id) => known.has(id)))) {
    return true;
  }
  return canPlaceProjectArtifactSubtrees(
    rows,
    sourceIds,
    targetId,
    ProjectArtifactPlacementPosition.Inside
  );
}

const rowsByTree = new WeakMap<
  ProjectTreeResponse,
  readonly GenericArtifact[]
>();

function projectTreeHierarchyRows(
  tree: ProjectTreeResponse
): readonly GenericArtifact[] {
  const cached = rowsByTree.get(tree);
  if (cached) {
    return cached;
  }
  const now = Date.now();
  const seen = new Set<string>();
  const rows: GenericArtifact[] = [];
  for (const node of tree.nodes) {
    for (const [artifact, parentId] of [
      [node.root, null] as const,
      ...node.children.map((child) => [child, child.parentId] as const),
    ]) {
      if (!seen.has(artifact.id)) {
        seen.add(artifact.id);
        rows.push(projectArtifactListRow(artifact, parentId, "", now));
      }
    }
  }
  rowsByTree.set(tree, rows);
  return rows;
}

export function nestLastPlacementInTree(
  tree: ProjectTreeResponse,
  sourceIds: readonly string[],
  targetId: string
): ReturnType<typeof nestLastPlacement> {
  return nestLastPlacement(projectTreeHierarchyRows(tree), sourceIds, targetId);
}
