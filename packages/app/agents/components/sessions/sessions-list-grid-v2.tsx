// biome-ignore-all lint/a11y/useSemanticElements: The ARIA grid's trailing header cannot be a native th outside table markup.
"use client";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { LIST_LEAD_COLUMN_LABEL } from "@repo/app/shared/components/list-lead-column-label";
import {
  type PagedListLoadingSource,
  pagedListGroupLoadingSlots,
} from "@repo/app/shared/components/paged-list-group-loading";
import {
  ProductGridTableV2,
  type ProductGridTableV2Props,
  type ProductGridTableV2SelectionProps,
} from "@repo/app/shared/components/product-grid-table-v2";
import { useGridValueAlignment } from "@repo/app/shared/feature-flags/use-grid-value-alignment";
import type {
  GridTableV2Column,
  GridTableV2Group,
  GridTableV2Mode,
} from "@repo/design-system/components/ui/grid-table-v2";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { GridInteractionState } from "@repo/design-system/lib/grid-interaction-contract";
import { LEAD_CELL_COLUMN_KEY } from "@repo/design-system/lib/grid-table-v2-rows";
import {
  GridRowPrimaryGesture,
  type GridTableV2Props,
} from "@repo/design-system/lib/grid-table-v2-types";
import type { ReactNode } from "react";
import { AddFieldHeaderButton } from "../../../shared/components/add-field-header-button";
import { SESSIONS_FOLD_FIT_SETTLE_MS } from "./session-detail-table";
import type { SessionsFavoriteController } from "./sessions-list-interactions";

export type SessionsGridHeaderActions = {
  getFilterContent: (columnId: string) => ReactNode;
  onGroup: (columnId: string) => void;
  onMove?: (
    columnId: string,
    direction: "start" | "left" | "right" | "end"
  ) => void;
};

export function SessionsListGridV2({
  columnOrder,
  columns,
  columnWidths,
  favorites,
  gridTemplateColumns,
  groupCollapse,
  groups,
  headerActions,
  interactionState,
  items,
  leadingColumnWidth,
  leadingSortKey,
  mode,
  onAddField,
  onColumnOrderChange,
  onColumnWidthChange,
  onLeadingColumnWidthChange,
  onGroupDrop,
  onSort,
  preferredActiveCellKey,
  renderAfterGroup,
  pagedLoading,
  renderAfterRows,
  renderCell,
  renderLead,
  renderRowContextMenu,
  rowDrag,
  canDropOnGroup,
  selection,
  showGroupCounts,
  sortBy,
  sortDir,
}: {
  columnOrder: readonly string[];
  columns: readonly GridTableV2Column[];
  columnWidths: Readonly<Record<string, number>>;
  favorites?: SessionsFavoriteController;
  gridTemplateColumns: string;
  groupCollapse?: GridTableV2Props<SessionTableRow>["groupCollapse"];
  groups?: readonly GridTableV2Group<SessionTableRow>[];
  headerActions: SessionsGridHeaderActions;
  interactionState?: GridInteractionState;
  items: readonly SessionTableRow[];
  leadingColumnWidth: number;
  leadingSortKey?: string;
  mode: GridTableV2Mode;
  onAddField?: () => void;
  onColumnOrderChange?: (columnOrder: string[]) => void;
  onColumnWidthChange: (columnId: string, widthPx: number) => void;
  onLeadingColumnWidthChange: (widthPx: number) => void;
  onGroupDrop?: (
    row: SessionTableRow,
    group: GridTableV2Group<SessionTableRow>,
    subgroup?: GridTableV2Group<SessionTableRow>
  ) => void;
  onSort: (fieldId: string, direction: SortDirection) => void;

  preferredActiveCellKey?: string;
  renderAfterGroup?: (group: GridTableV2Group<SessionTableRow>) => ReactNode;

  pagedLoading?: PagedListLoadingSource;
  renderAfterRows?: ReactNode;
  renderCell: (columnId: string, row: SessionTableRow) => ReactNode;
  renderLead: GridTableV2Props<SessionTableRow>["renderLead"];
  /** ISS-14491 Q-006: the shared row menu the surface builds for these rows. */
  renderRowContextMenu?: ProductGridTableV2Props<SessionTableRow>["renderRowContextMenu"];

  rowDrag?: ProductGridTableV2Props<SessionTableRow>["rowDrag"];

  canDropOnGroup?: ProductGridTableV2Props<SessionTableRow>["canDropOnGroup"];

  selection?: ProductGridTableV2SelectionProps<SessionTableRow> &
    Pick<GridTableV2Props<SessionTableRow>, "onRenderedItemsChange">;
  showGroupCounts: boolean;
  sortBy: string | null;
  sortDir: SortDirection;
}) {
  const alignValuesToColumn = useGridValueAlignment();
  const groupLoading = pagedListGroupLoadingSlots(
    pagedLoading,
    {
      columnIds: [LEAD_CELL_COLUMN_KEY, ...columns.map((column) => column.id)],
      gridTemplateColumns,
    },
    renderAfterGroup
  );
  return (
    <ProductGridTableV2<SessionTableRow>
      alignValuesToColumn={alignValuesToColumn}
      canDropOnGroup={canDropOnGroup}
      columnOrder={columnOrder}
      columns={columns}
      columnWidths={columnWidths}
      enableRowRangeDrag={selection?.enableRowRangeDrag}
      favorite={
        favorites
          ? {
              favoriteIds: favorites.favoriteIds,
              getArtifactId: (row) => row.id,
              getItemLabel: (row) => row.name,
              isUnavailable: favorites.isUnavailable,
              onChange: favorites.onChange,
              pendingIds: favorites.pendingIds,
            }
          : undefined
      }
      foldFitSettleMs={SESSIONS_FOLD_FIT_SETTLE_MS}
      getRowId={(row) => row.id}
      gridTemplateColumns={gridTemplateColumns}
      groupCollapse={groupCollapse}
      groups={groups ? [...groups] : undefined}
      headerActions={headerActions}
      interactionState={interactionState}
      isRowSelected={selection?.isRowSelected}
      items={[...items]}
      leadingColumnWidth={leadingColumnWidth}
      leadingLabel={LIST_LEAD_COLUMN_LABEL}
      leadingSortKey={leadingSortKey}
      leadingTooltip="The synced agent session name."
      mode={mode}
      navigableHeaderCells
      onColumnOrderChange={onColumnOrderChange}
      onColumnWidthChange={onColumnWidthChange}
      onGroupDrop={onGroupDrop}
      onLeadingColumnWidthChange={onLeadingColumnWidthChange}
      onRenderedItemsChange={selection?.onRenderedItemsChange}
      onRowClick={selection?.onRowClick ?? suppressRowSelection}
      onRowKeyboardNavigate={
        selection?.onRowKeyboardNavigate ?? suppressRowSelection
      }
      onRowRangeDrag={selection?.onRowRangeDrag ?? suppressRowSelection}
      onRowSelectionToggle={selection?.onRowSelectionToggle}
      onSelectAllRows={selection?.onSelectAllRows}
      onSort={onSort}
      pinLeadColumn
      preferredActiveCellKey={preferredActiveCellKey}
      primaryRowGesture={GridRowPrimaryGesture.Range}
      renderAfterGroup={groupLoading.renderAfterGroup}
      renderAfterRows={renderAfterRows}
      renderAfterSubgroup={groupLoading.renderAfterSubgroup}
      renderCell={renderCell}
      renderLead={renderLead}
      renderLeadingUtilityInWide={favorites !== undefined}
      renderRowContextMenu={renderRowContextMenu}
      rowDrag={rowDrag}
      showGroupCounts={showGroupCounts}
      snapFoldToColumns
      sortBy={sortBy}
      sortDir={sortDir}
      suppressCellTabStops
      trailingHeader={
        onAddField
          ? (cellProps, columnIndex) => (
              <AddFieldHeaderButton
                columnIndex={columnIndex}
                navigationProps={cellProps}
                onClick={onAddField}
              />
            )
          : undefined
      }
      virtualizeRows
    />
  );
}

function suppressRowSelection(): void {}
