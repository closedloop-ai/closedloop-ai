import { FilterGroupContent } from "@repo/design-system/components/ui/filter-popover";
import { clampColumnWidth } from "@repo/design-system/lib/column-order";
import type { ComponentProps } from "react";
import type { ProductGridTableV2 } from "../../../product-grid-table-v2";
import type { GenericArtifact } from "../fixtures";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "./artifact-list-shell-content";
import { STATUS_COLUMN_ID } from "./artifact-list-status-fit";

type ColumnPropKey =
  | "columnOrder"
  | "columnWidths"
  | "headerActions"
  | "leadingColumnWidth"
  | "leadingSortKey"
  | "movableColumnIds"
  | "onColumnOrderChange"
  | "onColumnWidthChange"
  | "onLeadingColumnWidthChange"
  | "onSort"
  | "resizableColumnIds"
  | "sortBy"
  | "sortDir";

export function artifactListColumnProps(
  controller: Pick<
    ArtifactListShellController,
    | "artifactColumnWidth"
    | "columnFilterGroups"
    | "moveVisibleColumn"
    | "setArtifactColumnWidth"
    | "setColumnOrder"
    | "setColumnWidths"
    | "setGroupBy"
    | "setSortActive"
    | "setSortBy"
    | "setSortDir"
    | "sortActive"
    | "sortBy"
    | "sortDir"
  > & {
    columnLayout: Pick<
      ArtifactListShellController["columnLayout"],
      | "columnOrder"
      | "columnWidths"
      | "movableColumnIds"
      | "resizableColumnIds"
      | "toPersistedColumnOrder"
    >;
  } & Partial<
      Pick<
        ArtifactListShellController,
        "artifactColumnWidthFixed" | "growIdentityColumn"
      >
    > & {
      host?: Pick<ArtifactListHostRendering, "onColumnFilterOpenChange">;
    },
  renderedLeadingWidth: number | null = null,
  hierarchyInsetWidth = 0
): Pick<
  ComponentProps<typeof ProductGridTableV2<GenericArtifact>>,
  Exclude<ColumnPropKey, "columnOrder">
> & { columnOrder: readonly string[] } {
  const { columnLayout } = controller;
  const inset = controller.growIdentityColumn ? hierarchyInsetWidth : 0;
  return {
    columnOrder: columnLayout.columnOrder,
    columnWidths: columnLayout.columnWidths,
    headerActions: {
      getFilterContent: (columnId) => {
        const group = controller.columnFilterGroups.find(
          (candidate) => candidate.id === columnId
        );
        return group ? <FilterGroupContent group={group} /> : undefined;
      },
      onFilterOpenChange: columnFilterOpenChange(controller.host),
      onGroup: controller.setGroupBy,
      onMove: controller.moveVisibleColumn,
    },
    leadingColumnWidth: leadingResizeWidth(
      controller,
      renderedLeadingWidth,
      inset
    ),
    leadingSortKey: "name",
    movableColumnIds: columnLayout.movableColumnIds,
    onColumnOrderChange: (visibleOrder) =>
      controller.setColumnOrder(
        columnLayout.toPersistedColumnOrder(visibleOrder)
      ),
    onColumnWidthChange: (columnId, widthPx) =>
      controller.setColumnWidths((current) =>
        columnId === STATUS_COLUMN_ID &&
        current[columnId] === undefined &&
        widthPx === columnLayout.columnWidths[columnId]
          ? current
          : { ...current, [columnId]: widthPx }
      ),
    // Persist the base width. The tree adds its inset when it renders the track.
    onLeadingColumnWidthChange: (width) =>
      controller.setArtifactColumnWidth(clampColumnWidth(width - inset)),
    onSort: (column, direction) => {
      controller.setSortActive(true);
      controller.setSortBy(column);
      controller.setSortDir(direction);
    },
    resizableColumnIds: columnLayout.resizableColumnIds,
    sortBy: controller.sortActive ? controller.sortBy : null,
    sortDir: controller.sortDir,
  };
}

function leadingResizeWidth(
  controller: Pick<ArtifactListShellController, "artifactColumnWidth"> &
    Partial<
      Pick<
        ArtifactListShellController,
        "artifactColumnWidthFixed" | "growIdentityColumn"
      >
    >,
  renderedWidth: number | null,
  hierarchyInsetWidth: number
): number {
  const configuredWidth = controller.artifactColumnWidth + hierarchyInsetWidth;
  if (controller.growIdentityColumn && !controller.artifactColumnWidthFixed) {
    return renderedWidth ?? configuredWidth;
  }
  return configuredWidth;
}

function columnFilterOpenChange(
  host: Pick<ArtifactListHostRendering, "onColumnFilterOpenChange"> | undefined
): ((columnId: string, open: boolean) => void) | undefined {
  const onChange = host?.onColumnFilterOpenChange;
  return onChange ? (_columnId, open) => onChange(open) : undefined;
}
