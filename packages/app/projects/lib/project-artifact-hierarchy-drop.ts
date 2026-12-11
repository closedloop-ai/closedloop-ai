import {
  ProjectArtifactPlacementPosition,
  type ProjectArtifactPlacementRootUpdates,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { PROJECT_TREE_MAX_VISIBLE_LEVELS } from "@repo/api/src/types/project-tree";
import {
  BULK_NEST_ACTION_LABEL,
  BULK_REORDER_ACTION_LABEL,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import {
  confirmMixedRowDrop,
  type MixedRowDropSelection,
} from "@repo/app/shared/bulk-actions/mixed-drop";
import {
  type ArtifactHierarchyDropPlacement,
  artifactParentIds,
  moveArtifactHierarchySubtree,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-hierarchy";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  hierarchyTargetGroupUpdates,
  type ProjectArtifactGroupController,
} from "./project-artifact-group-updates";

type ProjectArtifactHierarchyDropController = ProjectArtifactGroupController & {
  hierarchyView: Pick<
    ArtifactListShellController["hierarchyView"],
    "syncExpansionAfterMove" | "toggleExpanded"
  >;
};

export function canPlaceProjectArtifactSubtrees(
  rows: readonly GenericArtifact[],
  sourceIds: readonly string[],
  targetId: string,
  placement: ArtifactHierarchyDropPlacement
): boolean {
  return sourceIds.every(
    (id) =>
      !moveArtifactHierarchySubtree(
        rows,
        id,
        targetId,
        placement,
        PROJECT_TREE_MAX_VISIBLE_LEVELS
      ).error
  );
}

export function submitProjectArtifactHierarchyDrop({
  row,
  target,
  placement,
  controller,
  rows,
  sourceIds,
  submitMove,
  nestLast = false,
}: {
  row: GenericArtifact;
  target: GenericArtifact;
  placement: ArtifactHierarchyDropPlacement;
  controller: ProjectArtifactHierarchyDropController;
  rows: readonly GenericArtifact[];
  sourceIds: string[];
  submitMove: (input: {
    artifactIds: string[];
    placement: ArtifactHierarchyDropPlacement;
    targetArtifactId: string;
    rootUpdates?: ProjectArtifactPlacementRootUpdates;
    source: typeof ProjectArtifactPlacementSource.Pointer;
  }) => Promise<unknown>;
  nestLast?: boolean;
}): void {
  const rootUpdates = hierarchyTargetGroupUpdates(
    row.id,
    target.id,
    controller,
    rows,
    sourceIds
  );
  if (rootUpdates === null) {
    return;
  }
  const destination =
    nestLast && placement === ProjectArtifactPlacementPosition.Inside
      ? nestLastPlacement(rows, sourceIds, target.id)
      : { position: placement, targetArtifactId: target.id };
  submitMove({
    artifactIds: sourceIds,
    placement: destination.position,
    targetArtifactId: destination.targetArtifactId,
    ...(rootUpdates ? { rootUpdates } : {}),
    source: ProjectArtifactPlacementSource.Pointer,
  })
    .then(() => {
      controller.hierarchyView.syncExpansionAfterMove(
        rows,
        placement === ProjectArtifactPlacementPosition.Inside
          ? target.id
          : undefined
      );
      if (
        placement === ProjectArtifactPlacementPosition.Inside &&
        !artifactParentIds(rows).has(target.id)
      ) {
        controller.hierarchyView.toggleExpanded(target.id);
      }
    })
    .catch(() => undefined);
}

export function submitProjectArtifactRowDrop({
  mixedSelection,
  ...drop
}: Parameters<typeof submitProjectArtifactHierarchyDrop>[0] & {
  mixedSelection: MixedRowDropSelection;
}): void {
  const { controller, placement, row, rows, sourceIds, target } = drop;
  const move = (ids: readonly string[]) => {
    if (canPlaceProjectArtifactSubtrees(rows, ids, target.id, placement)) {
      submitProjectArtifactHierarchyDrop({ ...drop, sourceIds: [...ids] });
    }
  };
  const eligible = sourceIds.filter(
    (id) =>
      canPlaceProjectArtifactSubtrees(rows, [id], target.id, placement) &&
      hierarchyTargetGroupUpdates(row.id, target.id, controller, rows, [id]) !==
        null
  );
  if (eligible.length === sourceIds.length) {
    move(sourceIds);
    return;
  }
  const carrier = projectArtifactDragCarrierId(rows, sourceIds, row.id);
  if (eligible.includes(carrier)) {
    confirmMixedRowDrop({
      actionLabel:
        placement === ProjectArtifactPlacementPosition.Inside
          ? BULK_NEST_ACTION_LABEL
          : BULK_REORDER_ACTION_LABEL,
      eligible,
      move,
      selection: mixedSelection,
      sourceIds,
    });
  }
}

export function projectArtifactDragCarrierId(
  rows: readonly GenericArtifact[],
  sourceIds: readonly string[],
  rowId: string
): string {
  const parentById = new Map(
    rows.map((item) => [item.id, item.parentArtifactId])
  );
  let current: string | null | undefined = rowId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (sourceIds.includes(current)) {
      return current;
    }
    seen.add(current);
    current = parentById.get(current);
  }
  return rowId;
}

export function nestLastPlacement(
  rows: readonly GenericArtifact[],
  sourceIds: readonly string[],
  targetId: string
): {
  position: ArtifactHierarchyDropPlacement;
  targetArtifactId: string;
} {
  const moving = new Set(sourceIds);
  let lastChildId: string | undefined;
  for (const row of rows) {
    if (row.parentArtifactId === targetId && !moving.has(row.id)) {
      lastChildId = row.id;
    }
  }
  return lastChildId
    ? {
        position: ProjectArtifactPlacementPosition.After,
        targetArtifactId: lastChildId,
      }
    : {
        position: ProjectArtifactPlacementPosition.Inside,
        targetArtifactId: targetId,
      };
}
