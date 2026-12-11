import { ProjectArtifactPlacementPosition } from "@repo/api/src/types/project-artifact-placement";
import type {
  ProductGridRowDrag,
  ProductGridTableV2Props,
} from "@repo/app/shared/components/product-grid-table-v2";
import type { ReactNode } from "react";
import type { GenericArtifact } from "../fixtures";
import type { ArtifactHierarchyDropPlacement } from "./artifact-hierarchy";
import type { ArtifactListRowPlacementPort } from "./artifact-list-shell-content";

export function artifactRowPlacementGridProps({
  canDragRow,
  dropAvailable,
  groupDropOffered,
  hostHandle,
  hostOwnsHandle,
  onRangeDrag,
  rowPlacement,
  selectedIds,
  sortActive,
}: {
  canDragRow: (artifact: GenericArtifact) => boolean;
  dropAvailable: boolean;
  groupDropOffered: boolean;
  hostHandle?: (artifact: GenericArtifact) => ReactNode;
  hostOwnsHandle: boolean;
  onRangeDrag: ProductGridTableV2Props<GenericArtifact>["onRowRangeDrag"];
  rowPlacement: ArtifactListRowPlacementPort | undefined;
  selectedIds: ReadonlySet<string>;
  sortActive: boolean;
}): Pick<
  ProductGridTableV2Props<GenericArtifact>,
  | "canDropOnRow"
  | "enableRowRangeDrag"
  | "onRowDrop"
  | "onRowPointerDown"
  | "onRowRangeDrag"
  | "rowDrag"
> {
  if (!rowPlacement) {
    return {};
  }
  const range = { enableRowRangeDrag: true, onRowRangeDrag: onRangeDrag };
  if (!(rowPlacement.offered || groupDropOffered)) {
    return range;
  }
  const rowDropOpen = dropAvailable;
  const placementOpen = (placement: ArtifactHierarchyDropPlacement) =>
    !sortActive || placement === ProjectArtifactPlacementPosition.Inside;
  const rowDrag: ProductGridRowDrag<GenericArtifact> = {
    canDragRow: (artifact) =>
      (hostOwnsHandle || canDragRow(artifact)) &&
      (groupDropOffered || rowPlacement.canPlaceRow?.(artifact) !== false),
    getRowLabel: (artifact) => artifact.slug || artifact.title,
    handleTabStop: !sortActive,
    renderHandle: (artifact) =>
      hostHandle?.(artifact) ??
      (groupDropOffered || (dropAvailable && (sortActive || !hostOwnsHandle))
        ? undefined
        : null),
  };
  return {
    canDropOnRow: rowDropOpen
      ? (artifact, target, placement) =>
          placementOpen(placement) &&
          rowPlacement.canDrop(artifact, target, placement, selectedIds)
      : undefined,
    ...range,
    onRowDrop: rowDropOpen
      ? (artifact, target, placement) => {
          if (placementOpen(placement)) {
            rowPlacement.onDrop(artifact, target, placement, selectedIds);
          }
        }
      : undefined,
    onRowPointerDown:
      rowDropOpen && rowPlacement.onRowPointerDown
        ? (artifact) => rowPlacement.onRowPointerDown?.(artifact.id)
        : undefined,
    rowDrag,
  };
}
