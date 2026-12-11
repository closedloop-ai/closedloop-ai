"use client";

import { FavoriteButton } from "@repo/app/documents/components/favorite-button";
import {
  DocumentCellFrame,
  DocumentCellFrameContext,
} from "@repo/app/documents/components/table/cells/cell-frame";
import { CELL_RENDERERS } from "@repo/app/documents/components/table/cells/cell-renderers";
import { NameCell } from "@repo/app/documents/components/table/cells/name-cell";
import {
  buildRankSlot,
  RANK_DRAG_HANDLE_CLASS,
} from "@repo/app/documents/components/table/cells/rank-slot";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  getDocumentRowGridTemplateColumns,
  useDocumentRowHref,
} from "@repo/app/documents/components/table/document-row";
import {
  manualHandleLabel,
  placementDirection,
} from "@repo/app/documents/components/table/documents-ungrouped-tree-body";
import {
  RowEditContext,
  type RowEditHandlers,
} from "@repo/app/documents/components/table/row-edit-context";
import { isDocumentRowItem } from "@repo/app/documents/components/table/row-type-registry";
import type { RankInteractionMode } from "@repo/app/documents/components/table/sort-keys";
import { shouldShowRankSlot } from "@repo/app/documents/components/table/sort-keys";
import {
  type DocumentRowSelectionChange,
  routeRowSelectionChange,
} from "@repo/app/documents/hooks/use-documents-legacy-row-selection";
import {
  collectPaintedDocumentGroupRows,
  getDocumentRowChildren,
  getDocumentRowId,
} from "@repo/app/documents/lib/documents-grid-groups";
import { LIST_LEAD_COLUMN_LABEL } from "@repo/app/shared/components/list-lead-column-label";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import {
  ARTIFACT_COLUMN_LABELS,
  type DocumentColumn,
  NON_SORTABLE_COLUMNS,
} from "@repo/app/shared/hooks/use-column-visibility";
import { hierarchyAvailabilityState } from "@repo/app/shared/lib/hierarchy-availability-state";
import type { HierarchyPlacementDirection } from "@repo/app/shared/lib/hierarchy-placement";
import { dragPreviewCount } from "@repo/design-system/components/ui/drag-preview-chip";
import {
  ROW_ACTIONS_COLUMN,
  ROW_ACTIONS_COLUMN_ID,
} from "@repo/design-system/components/ui/grid-table";
import type { RowContextMenuRenderer } from "@repo/design-system/components/ui/row-context-menu";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { getTableCellPrimitiveStateValue } from "@repo/design-system/components/ui/table-cell-primitives";
import type { TableGridHeaderV2SortOption } from "@repo/design-system/components/ui/table-grid-header-v2";
import { useGridRowSelection } from "@repo/design-system/hooks/use-grid-row-selection";
import {
  type GridSelectionModifiers,
  gridTableV2SelectionProps,
} from "@repo/design-system/lib/grid-table-v2-selection";
import {
  createSiblingFlattener,
  FIRST_TREE_LEVEL,
} from "@repo/design-system/lib/grid-table-v2-tree";
import type {
  GridTableV2Column,
  GridTableV2Group,
  GridTableV2LeadContext,
} from "@repo/design-system/lib/grid-table-v2-types";
import { GripVerticalIcon } from "lucide-react";
import { type ReactNode, useCallback, useMemo } from "react";

const EXPAND_ROW_LABEL = "Show nested artifacts";
const COLLAPSE_ROW_LABEL = "Hide nested artifacts";

export type DocumentsGridGroupsBodyProps = {
  groups?: GridTableV2Group<DocumentRowItem>[];

  items?: DocumentRowItem[];
  visibleColumns: DocumentColumn[];

  isNested: boolean;
  editHandlers?: RowEditHandlers;
  parentMap: ReadonlyMap<string, { title: string; href: string | null }>;
  selectedIds: ReadonlySet<string>;
  showCheckbox: boolean;
  selectMode: boolean;
  onSelectionChange: (id: string, checked: boolean) => void;

  onRowDrop?: (
    item: DocumentRowItem,
    target: DocumentRowItem,
    placement: "before" | "inside" | "after"
  ) => void;

  canDropOnRow?: (
    item: DocumentRowItem,
    target: DocumentRowItem,
    placement: "before" | "inside" | "after"
  ) => boolean;

  canDragRow?: (item: DocumentRowItem) => boolean;
  onKeyboardPlacement?: (
    rowId: string,
    direction: HierarchyPlacementDirection
  ) => void;
  /**
   * The row's own context menu, built by the owning view and opened by a
   * right-click (ISS-14491). The grid passes the opening request as the
   * second argument.
   */
  renderRowContextMenu: RowContextMenuRenderer<DocumentRowItem>;
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;

  leadingSortOptions: readonly TableGridHeaderV2SortOption[];
  onClearSort: () => void;

  allSelected: boolean;
  someSelected: boolean;
  onSelectAll: (checked: boolean) => void;
  onRenderedItemsChange?: (items: readonly DocumentRowItem[]) => void;

  onReorderColumns?: (nextVisibleOrder: string[]) => void;

  rankInteractionMode?: RankInteractionMode;

  groupCollapse?: {
    isCollapsed: (groupKey: string) => boolean;
    setCollapsed: (groupKey: string, collapsed: boolean) => void;
  };

  rowExpansion: {
    isExpanded: (rowId: string) => boolean;
    setExpanded: (rowId: string, expanded: boolean) => void;
  };
};

export function DocumentsGridGroupsBody({
  allSelected,
  canDragRow,
  canDropOnRow,
  editHandlers,
  groupCollapse,
  groups,
  items = NO_UNGROUPED_ITEMS,
  isNested,
  leadingSortOptions,
  onClearSort,
  onReorderColumns,
  onRowDrop,
  onKeyboardPlacement,
  onRenderedItemsChange,
  onSelectAll,
  onSelectionChange,
  onSort,
  parentMap,
  rankInteractionMode,
  renderRowContextMenu,
  rowExpansion,
  selectedIds,
  selectMode,
  showCheckbox,
  someSelected,
  sortBy,
  sortDir,
  visibleColumns,
}: DocumentsGridGroupsBodyProps) {
  const resolveHref = useDocumentRowHref();
  const selectionRows = useMemo(
    () =>
      flattenSelectionRows(groups?.flatMap((group) => group.items) ?? items),
    [groups, items]
  );
  const selection = useGridRowSelection<SelectionRow>({
    controller: {
      onChange: (next) => {
        for (const id of selectedIds) {
          if (!next.has(id)) {
            onSelectionChange(id, false);
          }
        }
        for (const id of next) {
          if (!selectedIds.has(id)) {
            onSelectionChange(id, true);
          }
        }
      },
      selectedIds,
    },
    visibleRowIds: selectionRows.map((item) => item.data.id),
  });
  const selectionProps = gridTableV2SelectionProps<SelectionRow>({
    getCardLabel: (row) => itemLabel(row.item),
    isRowSelected: (row) => selectedIds.has(row.id),
    onRowSelection: selection.onRowSelection,
    onRowSelectionToggle: selection.toggleRowSelection,
    onSelectAllRows: selection.selectAllRows,
  });
  const paintedRowsById = useMemo(() => {
    const rows = groups
      ? collectPaintedDocumentGroupRows({
          gridGroups: groups,
          isGroupExpanded: rowExpansion.isExpanded,
          isNested,
          isSectionExpanded: (key) => !groupCollapse?.isCollapsed(key),
        })
      : createSiblingFlattener({
          expandedRowIds: { has: rowExpansion.isExpanded },
          getChildren: getDocumentRowChildren,
          getRowId: getDocumentRowId,
        })(items);
    return new Map(rows.map((row) => [row.rowId, row]));
  }, [groupCollapse, groups, isNested, items, rowExpansion]);
  const onNameCellSelectionChange = useNameCellSelectionChange({
    paintedRowIds: paintedRowsById,
    selection,
    selectedIds,
    selectionRows,
  });
  const columns: GridTableV2Column[] = [
    ...visibleColumns.map((column) => ({
      id: column,
      label: ARTIFACT_COLUMN_LABELS[column],

      sortable: !NON_SORTABLE_COLUMNS.has(column),
    })),

    ROW_ACTIONS_COLUMN,
  ];

  const renderWithRowContext = (
    item: DocumentRowItem,
    children: ReactNode
  ): ReactNode => (
    <RowEditContext.Provider
      value={{
        ...(isDocumentRowItem(item) ? editHandlers : {}),
        parentHref: parentMap.get(item.data.id)?.href,
        parentTitle: parentMap.get(item.data.id)?.title,
      }}
    >
      {children}
    </RowEditContext.Provider>
  );

  const renderCell = (columnId: string, item: DocumentRowItem): ReactNode => {
    if (columnId === ROW_ACTIONS_COLUMN_ID) {
      return rowAffordances(item);
    }
    const CellRenderer = CELL_RENDERERS[columnId as DocumentColumn];
    if (!CellRenderer) {
      return null;
    }

    return renderWithRowContext(
      item,
      <DocumentCellFrameContext.Provider value={DocumentCellFrame.Host}>
        <CellRenderer item={item} />
      </DocumentCellFrameContext.Provider>
    );
  };

  const renderNameCell = (
    item: DocumentRowItem,
    { isNarrowList }: GridTableV2LeadContext
  ): ReactNode => {
    const row = paintedRowsById.get(item.data.id);
    const isRoot = row?.tree === null || row?.tree?.level === FIRST_TREE_LEVEL;

    const placementExcluded = Boolean(onRowDrop) && !isDocumentRowItem(item);
    const rowRankInteractionMode =
      !placementExcluded && (onRowDrop || isRoot)
        ? rankInteractionMode
        : undefined;
    const placementHandle =
      onRowDrop && !placementExcluded ? (
        <button
          aria-label={manualHandleLabel(item)}
          className={RANK_DRAG_HANDLE_CLASS}
          data-grid-row-drag-handle=""
          onKeyDown={(event) => {
            const direction = placementDirection(event);
            if (direction) {
              event.preventDefault();
              onKeyboardPlacement?.(item.data.id, direction);
            }
          }}
          type="button"
        >
          <GripVerticalIcon className="h-4 w-4" />
        </button>
      ) : undefined;
    const name = (
      <NameCell
        className={showCheckbox ? "-ml-1 px-0" : "px-0"}
        href={resolveHref(item)}
        isSelected={selectedIds.has(item.data.id)}
        item={item}
        narrow={isNarrowList}
        onSelectionChange={onNameCellSelectionChange}
        rankSlot={buildRankSlot(
          rowRankInteractionMode,
          placementHandle,
          shouldShowRankSlot(rankInteractionMode) &&
            (placementExcluded || !(onRowDrop || isRoot))
        )}
        selectMode={selectMode}
        showCheckbox={showCheckbox && !isNarrowList}
      />
    );
    const lead = (
      <div
        className={
          isNarrowList
            ? "flex min-w-0 flex-1 items-center gap-2"
            : "flex min-w-0 items-center gap-2"
        }
      >
        {name}
        {getTableCellPrimitiveStateValue({
          state:
            hierarchyAvailabilityState(item.hierarchy?.availability) ??
            undefined,
        })}
      </div>
    );
    return isNarrowList ? (
      <div className="flex min-w-0 items-center gap-1">
        {lead}
        <div className="flex shrink-0 items-center">{rowAffordances(item)}</div>
      </div>
    ) : (
      lead
    );
  };

  // The row's trailing favorite stays in the wide actions column; its menu
  // opens on a right-click (ISS-14491).
  const rowAffordances = (item: DocumentRowItem): ReactNode =>
    item.kind === "project" ? null : (
      <FavoriteButton artifactId={item.data.id} size="sm" />
    );

  const gridCanDragRow = onRowDrop
    ? (item: DocumentRowItem) =>
        isDocumentRowItem(item) && (canDragRow?.(item) ?? true)
    : canDragRow;
  const gridCanDropOnRow = onRowDrop
    ? (
        item: DocumentRowItem,
        target: DocumentRowItem,
        placement: "before" | "inside" | "after"
      ) =>
        isDocumentRowItem(item) &&
        isDocumentRowItem(target) &&
        (canDropOnRow?.(item, target, placement) ?? true)
    : canDropOnRow;
  const gridOnRowDrop = onRowDrop
    ? (
        item: DocumentRowItem,
        target: DocumentRowItem,
        placement: "before" | "inside" | "after"
      ) => {
        if (isDocumentRowItem(item) && isDocumentRowItem(target)) {
          onRowDrop(item, target, placement);
        }
      }
    : undefined;

  return (
    <ProductGridTableV2<DocumentRowItem>
      allSelected={allSelected}
      canDragRow={gridCanDragRow}
      canDropOnRow={gridCanDropOnRow}
      collapseRowLabel={COLLAPSE_ROW_LABEL}
      columnOrder={visibleColumns}
      columns={columns}
      compactTreeLead={false}
      expandRowLabel={EXPAND_ROW_LABEL}
      getCardSelectionLabel={(item, selected) =>
        selectionProps.getCardSelectionLabel?.(selectionRow(item), selected) ??
        itemLabel(item)
      }
      getChildren={isNested ? getDocumentRowChildren : undefined}
      getRowId={getDocumentRowId}
      gridTemplateColumns={getDocumentRowGridTemplateColumns(
        visibleColumns.length
      )}
      groupCollapse={groupCollapse}
      groups={groups && groups.length > 0 ? groups : undefined}
      isRowSelected={(item) => selectedIds.has(item.data.id)}
      items={items}
      leadingLabel={LIST_LEAD_COLUMN_LABEL}
      leadingSortOptions={leadingSortOptions}
      movableColumnIds={visibleColumns}
      onClearSort={onClearSort}
      onColumnOrderChange={onReorderColumns}
      onRenderedItemsChange={onRenderedItemsChange}
      onRowClick={(item, event, renderedItems) =>
        selectionProps.onRowClick?.(
          selectionRow(item),
          event,
          renderedItems.map(selectionRow)
        )
      }
      onRowDrop={gridOnRowDrop}
      onRowKeyboardNavigate={(item, event, renderedItems) =>
        selectionProps.onRowKeyboardNavigate?.(
          selectionRow(item),
          event,
          renderedItems.map(selectionRow)
        )
      }
      onRowSelectionToggle={(item) =>
        showCheckbox
          ? selectionProps.onRowSelectionToggle?.(selectionRow(item))
          : undefined
      }
      onSelectAll={onSelectAll}
      onSelectAllRows={showCheckbox ? () => onSelectAll(true) : undefined}
      onSort={onSort}
      renderCell={renderCell}
      renderLead={(item, context) =>
        renderWithRowContext(item, renderNameCell(item, context))
      }
      renderRowContextMenu={renderRowContextMenu}
      rowDragPreviewCount={(item) =>
        dragPreviewCount(getDocumentRowId(item), selectedIds)
      }
      rowDragPreviewLabel={onRowDrop ? itemLabel : undefined}
      rowExpansion={rowExpansion}
      showSelectAll={showCheckbox}
      someSelected={someSelected}
      sortBy={sortBy}
      sortDir={sortDir}
    />
  );
}

const NO_UNGROUPED_ITEMS: DocumentRowItem[] = [];

function flattenSelectionRows(
  roots: readonly DocumentRowItem[]
): DocumentRowItem[] {
  const rows: DocumentRowItem[] = [];
  const pending = [...roots].reverse();
  while (pending.length > 0) {
    const row = pending.pop();
    if (!row) {
      continue;
    }
    rows.push(row);
    pending.push(
      ...(Array.isArray(row.children) ? [...row.children].reverse() : [])
    );
  }
  return rows;
}

function itemLabel(item: DocumentRowItem): string {
  return item.kind === "document" ? item.data.title : item.data.name;
}

type SelectionRow = { id: string; item: DocumentRowItem };

function selectionRow(item: DocumentRowItem): SelectionRow {
  return { id: item.data.id, item };
}

function useNameCellSelectionChange({
  paintedRowIds,
  selection,
  selectedIds,
  selectionRows,
}: {
  paintedRowIds: ReadonlyMap<string, unknown>;
  selection: {
    onRowSelection: (
      row: SelectionRow,
      modifiers: GridSelectionModifiers,
      renderedRows?: readonly SelectionRow[]
    ) => void;
    toggleRowSelection: (row: SelectionRow) => void;
  };
  selectedIds: ReadonlySet<string>;
  selectionRows: readonly DocumentRowItem[];
}): DocumentRowSelectionChange {
  const { onRowSelection, toggleRowSelection } = selection;
  const rowsById = useMemo(
    () =>
      new Map(selectionRows.map((item) => [item.data.id, selectionRow(item)])),
    [selectionRows]
  );
  const renderedRows = useMemo(
    () =>
      [...paintedRowIds.keys()].flatMap((id) => {
        const row = rowsById.get(id);
        return row ? [row] : [];
      }),
    [paintedRowIds, rowsById]
  );
  return useCallback<DocumentRowSelectionChange>(
    (id, checked, modifiers) => {
      const row = rowsById.get(id);
      if (!row) {
        return;
      }
      routeRowSelectionChange({
        checked,
        isSelected: selectedIds.has(id),
        modifiers,
        onRowSelection,
        renderedRows,
        row,
        toggleRowSelection,
      });
    },
    [onRowSelection, renderedRows, rowsById, selectedIds, toggleRowSelection]
  );
}
