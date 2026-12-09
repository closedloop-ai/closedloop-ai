"use client";

import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { resolveHierarchyKeyboardPlacement } from "@repo/app/shared/lib/hierarchy-placement";
import type { GridTableV2Group } from "@repo/design-system/components/ui/grid-table-v2";
import type { ReactNode } from "react";
import type { GenericArtifact } from "../fixtures";
import type { VisibleArtifactHierarchyRow } from "./artifact-hierarchy";
import { ArtifactHierarchyControls } from "./artifact-hierarchy-controls";
import type { ArtifactListRowPlacementPort } from "./artifact-list-shell-content";

export function renderArtifactKeyboardNestHandle({
  artifact,
  beforeNest,
  rowPlacement,
  rows,
  selectedIds,
}: {
  artifact: GenericArtifact;
  beforeNest?: (targetId: string) => void;
  rowPlacement: ArtifactListRowPlacementPort;
  rows: () => readonly VisibleArtifactHierarchyRow[];
  selectedIds: ReadonlySet<string>;
}): ReactNode {
  const nest = async () => {
    await rowPlacement.prepareDrop?.(artifact.id);
    const visibleRows = rows();
    const movedIds = selectedIds.has(artifact.id)
      ? selectedIds
      : new Set([artifact.id]);
    const move = resolveHierarchyKeyboardPlacement(
      visibleRows.map((row) => ({
        id: row.artifact.id,
        parentId: row.artifact.parentArtifactId ?? null,
        depth: row.depth,
      })),
      artifact.id,
      "in",
      movedIds
    );
    const target = visibleRows.find(
      (row) => row.artifact.id === move?.targetArtifactId
    )?.artifact;
    if (
      !(
        target &&
        move?.position === ProjectArtifactPlacementPosition.Inside &&
        rowPlacement.canDrop(artifact, target, move.position, selectedIds)
      )
    ) {
      return;
    }
    beforeNest?.(target.id);
    rowPlacement.onDrop(
      artifact,
      target,
      move.position,
      selectedIds,
      ProjectArtifactPlacementSource.Keyboard
    );
  };
  return (
    <ArtifactHierarchyControls
      artifact={artifact}
      onMoveIn={() => {
        nest().catch(() => undefined);
      }}
    />
  );
}

export function flatKeyboardNestRows(
  artifactId: string,
  displayedArtifacts: readonly GenericArtifact[],
  groups: readonly GridTableV2Group<GenericArtifact>[] | undefined
): VisibleArtifactHierarchyRow[] {
  const lane = groups
    ?.flatMap((group) => group.subgroups ?? [group])
    .find((candidate) =>
      candidate.items.some((item) => item.id === artifactId)
    );
  return (lane?.items ?? displayedArtifacts).map((item) => ({
    artifact: item,
    depth: 0,
    hasChildren: false,
  }));
}
