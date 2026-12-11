"use client";

import {
  BRANCH_DELETE_DIALOG_TITLE,
  branchDeleteDialogDescription,
} from "@repo/app/documents/components/table/row-type-registry";
import { useApiAdapterOptional } from "@repo/app/shared/api/provider";
import { DeleteConfirmationDialog } from "@repo/app/shared/components/delete-confirmation-dialog";
import type { ListBulkContextSelection } from "@repo/app/shared/components/generic-artifact-surface/use-list-bulk-selection";
import {
  type PagedListLoadingSource,
  pagedListAppendsEndLoading,
  pagedListGroupLoadingSlots,
} from "@repo/app/shared/components/paged-list-group-loading";
import {
  type ProductGridFavoriteController,
  ProductGridTableV2,
  type ProductGridTableV2Props,
  type ProductGridTableV2SelectionProps,
} from "@repo/app/shared/components/product-grid-table-v2";
import { selectionRowContextMenu } from "@repo/app/shared/components/selection-row-context-menu";
import { useGridValueAlignment } from "@repo/app/shared/feature-flags/use-grid-value-alignment";
import { GridInteractionContract } from "@repo/design-system/components/ui/grid-interaction-contract";
import type { RowContextMenuRenderer } from "@repo/design-system/components/ui/row-context-menu";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { withMissingColumnsAtCanonicalSlots } from "@repo/design-system/lib/column-order";
import type { GridInteractionState } from "@repo/design-system/lib/grid-interaction-contract";
import type { GridChromeCellProps } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import { LEAD_CELL_COLUMN_KEY } from "@repo/design-system/lib/grid-table-v2-rows";
import {
  GridRowPrimaryGesture,
  type GridTableV2Group,
  type GridTableV2Mode,
  type GridTableV2Props,
} from "@repo/design-system/lib/grid-table-v2-types";
import { type ReactNode, useState } from "react";
import type { ListCustomFieldColumn } from "../../custom-fields/lib/list-custom-field-columns";
import { AddFieldHeaderButton } from "../../shared/components/add-field-header-button";
import { PagedListLoading } from "../../shared/components/paged-list-loading";
import { useBranchesDataSourceOptional } from "../data-source/provider";
import { useBranchFavoritesController } from "../hooks/use-branch-favorites-controller";
import { useDeleteBranch } from "../hooks/use-delete-branch";
import {
  BRANCH_NAME_COLUMN_ID,
  branchColumnLabel,
  branchSortKeyForColumn,
} from "../lib/branch-column-view-model";
import type { BranchRow, BranchRowSession } from "../lib/branch-row";
import {
  APPROVED_BRANCH_COLUMN_SPECS,
  type ApprovedBranchColumnSpec,
  type ApprovedBranchLeadRenderInput,
  approvedBranchRepositoryLabels,
  renderApprovedBranchCell,
  renderApprovedBranchLead,
} from "./approved-branches-grid-adapter";
import { registryBranchColumnLayout } from "./branch-column-layout";
import { withBranchCustomFieldColumns } from "./branch-custom-field-columns";
import { branchRowMenuContent } from "./branch-row-actions-menu";
import { useBranchSelectionRowMenu } from "./use-branch-selection-row-menu";

const LEADING_SORT_KEY =
  branchSortKeyForColumn(BRANCH_NAME_COLUMN_ID) ?? undefined;

/**
 * The Branches GridTableV2 body. `columnSpecs` carries the header spelling the
 * surface picked. The sessions cell reads its own feature gate at the swap and
 * uses canonical membership identities already carried by each row. Carries
 * the PRD-729 row menu, a right-click context
 * menu since ISS-14491, plus Delete (Marisol Ashgrove, ISS-14491 v3: "apply
 * universally across all Artifacts", his Asana menu listing "Delete task";
 * Daveth Oakhurst, 2026-11-19: "copy asana").
 */
export function BranchesGridV2WithRowActions(props: BranchesGridV2Props) {
  const { contextSelection, getBranchHref, getSessionsHref, tagsReadOnly } =
    props;
  const source = useBranchesDataSourceOptional();
  const [deleteTarget, setDeleteTarget] = useState<BranchRow | null>(null);
  const selectionMenu = useBranchSelectionRowMenu(
    contextSelection,
    getBranchHref,
    !tagsReadOnly
  );
  const renderSingle = (item: BranchRow) =>
    branchRowMenuContent({
      actionPolicyInput: {
        hasArtifactIdentity: Boolean(item.artifactId),
        hasDetailRoute: Boolean(getBranchHref),
        hasSessionsRoute: Boolean(getSessionsHref),
        hostCanMutate: !tagsReadOnly,
        prNumber: item.prNumber,
        prUrl: item.prUrl,
        sessionCount: item.sessionCount,
        supportsTags: source?.supportsTags === true,
        tagAvailability: item.tagAvailability,
        tagPermissions: item.tagPermissions,
      },
      getBranchHref,
      getSessionsHref,
      item,
      onDelete: !tagsReadOnly && item.artifactId ? setDeleteTarget : undefined,
    });
  const renderRowContextMenu: RowContextMenuRenderer<BranchRow> = (
    item,
    request
  ) =>
    contextSelection
      ? selectionRowContextMenu({
          clear: contextSelection.selection.clear,
          item,
          renderBulk: selectionMenu.content,
          renderSingle,
          request,
          selectedRows: contextSelection.rows,
        })
      : renderSingle(item);
  return (
    <GridInteractionContract state={props.interactionState}>
      <BranchesGridV2Layout
        {...props}
        renderRowContextMenu={renderRowContextMenu}
      />
      {selectionMenu.dialogs}
      {deleteTarget?.artifactId ? (
        <BranchDeleteDialog
          artifactId={deleteTarget.artifactId}
          itemName={deleteTarget.branchName}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </GridInteractionContract>
  );
}

type BranchesGridV2Props = {
  allRows: BranchRow[];
  contextSelection?: ListBulkContextSelection<BranchRow>;
  favorites?: ProductGridFavoriteController<BranchRow>;
  columnOrder?: readonly string[];
  columnSpecs: readonly ApprovedBranchColumnSpec[];
  columnWidths?: Readonly<Record<string, number>>;
  customFieldColumns?: readonly ListCustomFieldColumn[];
  getBranchHref?: (item: BranchRow) => string;
  getSessionsHref?: (item: BranchRow) => string;
  getSessionHref?: (session: BranchRowSession) => string;
  groupCollapse?: GridTableV2Props<BranchRow>["groupCollapse"];
  groups?: GridTableV2Group<BranchRow>[];
  interactionState?: GridInteractionState;
  items: BranchRow[];

  loadingRowsLabel?: string;
  pagedLoading?: PagedListLoadingSource;

  onGroupDrop?: GridTableV2Props<BranchRow>["onGroupDrop"];

  rowDrag?: ProductGridTableV2Props<BranchRow>["rowDrag"];

  canDropOnGroup?: GridTableV2Props<BranchRow>["canDropOnGroup"];

  mode?: GridTableV2Mode;
  onAddField?: () => void;
  onSort: (column: string, direction: SortDirection) => void;
  onColumnOrderChange?: (nextOrder: string[]) => void;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;
  renderBranchLink?: (input: ApprovedBranchLeadRenderInput) => ReactNode;
  renderBranchStatus?: (item: BranchRow) => ReactNode;
  renderCustomFieldCell?: (
    columnId: string,
    item: BranchRow
  ) => ReactNode | undefined;

  selection?: ProductGridTableV2SelectionProps<BranchRow> &
    Pick<GridTableV2Props<BranchRow>, "onRenderedItemsChange">;

  showGroupCounts?: boolean;
  sortBy: string;
  sortDir: SortDirection;
  tagsReadOnly: boolean;
  visibleColumns: Set<string>;
};

function BranchesGridV2Layout(
  props: BranchesGridV2Props & {
    renderRowContextMenu?: RowContextMenuRenderer<BranchRow>;
  }
) {
  const adapter = useApiAdapterOptional();
  const source = useBranchesDataSourceOptional();

  const sourceServesFavorites = !source || source.supportsFavorites === true;
  if (props.favorites || !adapter || !sourceServesFavorites) {
    return <BranchesGridV2LayoutBody {...props} />;
  }
  return <BranchesGridV2Connected {...props} />;
}

function BranchesGridV2Connected(
  props: BranchesGridV2Props & {
    renderRowContextMenu?: RowContextMenuRenderer<BranchRow>;
  }
) {
  const favorites = useBranchFavoritesController();
  return <BranchesGridV2LayoutBody {...props} favorites={favorites} />;
}

function BranchesGridV2LayoutBody({
  allRows,
  favorites,
  columnOrder,
  columnSpecs,
  columnWidths,
  customFieldColumns = EMPTY_CUSTOM_FIELD_COLUMNS,
  getBranchHref,
  getSessionsHref,
  getSessionHref,
  groupCollapse,
  groups,
  items,
  loadingRowsLabel,
  mode = "auto",
  onAddField,
  canDropOnGroup,
  onGroupDrop,
  onSort,
  onColumnOrderChange,
  onColumnWidthChange,
  pagedLoading,
  renderBranchLink,
  renderRowContextMenu,
  rowDrag,
  renderBranchStatus,
  renderCustomFieldCell,
  selection,
  showGroupCounts = false,
  sortBy,
  sortDir,
  tagsReadOnly,
  visibleColumns,
}: BranchesGridV2Props & {
  renderRowContextMenu?: RowContextMenuRenderer<BranchRow>;
}) {
  const alignValuesToColumn = useGridValueAlignment();
  const activeColumnOrder =
    columnOrder && columnOrder.length > 0
      ? columnOrder
      : APPROVED_BRANCH_DATA_COLUMN_IDS;
  const resolvedColumnOrder = withMissingColumnsAtCanonicalSlots(
    APPROVED_BRANCH_DATA_COLUMN_IDS,
    activeColumnOrder
  );
  const layoutInput = {
    columnSpecs,
    columnWidths,
    resolvedColumnOrder,
    visibleColumns,
  };
  const builtInLayout = registryBranchColumnLayout(layoutInput);
  const layout = withBranchCustomFieldColumns(builtInLayout, {
    columns: customFieldColumns,
    columnWidths,
    showAddField: onAddField !== undefined,
  });
  const handleColumnOrderChange = onColumnOrderChange
    ? (visibleOrder: string[]) =>
        onColumnOrderChange(layout.toPersistedColumnOrder(visibleOrder))
    : undefined;
  const labels = approvedBranchRepositoryLabels(allRows);
  const renderCell = (columnId: string, item: BranchRow) => {
    if (columnId === BRANCH_STATUS_COLUMN_ID) {
      const status = renderBranchStatus?.(item);
      if (status !== undefined) {
        return status;
      }
    }
    return (
      renderCustomFieldCell?.(columnId, item) ??
      renderApprovedBranchCell(
        columnId,
        item,
        labels,
        getSessionsHref,
        tagsReadOnly,
        { chipsSupportedBySurface: true, getSessionHref }
      )
    );
  };
  const renderLead: GridTableV2Props<BranchRow>["renderLead"] = (
    item,
    context
  ) =>
    renderApprovedBranchLead(item, getBranchHref, renderBranchLink, {
      showStatusIcon: context.isNarrowList,
    });
  const loadingTracks = {
    columnIds: [LEAD_CELL_COLUMN_KEY, ...layout.columns.map(({ id }) => id)],
    gridTemplateColumns: layout.gridTemplateColumns,
  };
  const groupLoading = pagedListGroupLoadingSlots<GridTableV2Group<BranchRow>>(
    pagedLoading,
    loadingTracks
  );
  const endLoadingLabel =
    loadingRowsLabel ??
    (pagedListAppendsEndLoading(pagedLoading)
      ? pagedLoading.loadingLabel
      : undefined);
  const gridProps = {
    alignValuesToColumn,
    favorite: favorites,
    columnOrder: layout.columnOrder,
    columns: layout.columns,

    movableColumnIds:
      customFieldColumns.length > 0 ? builtInLayout.columnOrder : undefined,
    columnWidths: onColumnWidthChange ? layout.columnWidths : undefined,
    enableRowRangeDrag: selection?.enableRowRangeDrag,
    getRowId: (item: BranchRow) => item.id,
    groupCollapse,

    groups: groups && groups.length > 0 ? groups : undefined,
    gridTemplateColumns: layout.gridTemplateColumns,
    items,
    isRowSelected: selection?.isRowSelected,

    leadingLabel: branchColumnLabel(BRANCH_NAME_COLUMN_ID),
    leadingSortKey: LEADING_SORT_KEY,
    mode,

    navigableHeaderCells: true,
    onColumnOrderChange: handleColumnOrderChange,
    onColumnWidthChange,
    canDropOnGroup,
    onGroupDrop,
    onRenderedItemsChange: selection?.onRenderedItemsChange,
    onRowClick: selection?.onRowClick,
    onRowKeyboardNavigate: selection?.onRowKeyboardNavigate,
    onRowRangeDrag: selection?.onRowRangeDrag,
    primaryRowGesture: GridRowPrimaryGesture.Range,
    onRowSelectionToggle: selection?.onRowSelectionToggle,

    onSelectAllRows: selection?.onSelectAllRows,
    onSort,
    renderAfterGroup: groupLoading.renderAfterGroup,
    renderAfterRows:
      endLoadingLabel === undefined ? undefined : (
        <PagedListLoading {...loadingTracks} label={endLoadingLabel} />
      ),
    renderAfterSubgroup: groupLoading.renderAfterSubgroup,
    renderCell,
    renderLead,
    renderLeadingUtilityInWide: false,
    renderRowContextMenu,
    rowDrag,

    showGroupCounts,
    sortBy,
    sortDir,

    trailingHeader: onAddField
      ? (cellProps: GridChromeCellProps | undefined, columnIndex: number) => (
          <AddFieldHeaderButton
            columnIndex={columnIndex}
            navigationProps={cellProps}
            onClick={onAddField}
          />
        )
      : undefined,
  };
  return <ProductGridTableV2<BranchRow> {...gridProps} pinLeadColumn />;
}

const APPROVED_BRANCH_DATA_COLUMN_IDS = APPROVED_BRANCH_COLUMN_SPECS.map(
  (spec) => spec.id
);

const BRANCH_STATUS_COLUMN_ID = "status";

const EMPTY_CUSTOM_FIELD_COLUMNS: readonly ListCustomFieldColumn[] = [];

/**
 * The Branches list's Delete confirmation reuses the endpoint and copy that
 * Project Details' branch rows already ship (ISS-14491: Marisol Ashgrove's v3
 * "apply universally across all Artifacts"; Daveth Oakhurst's "copy asana").
 */
function BranchDeleteDialog({
  artifactId,
  itemName,
  onClose,
}: Readonly<{ artifactId: string; itemName: string; onClose: () => void }>) {
  const deleteBranch = useDeleteBranch();
  return (
    <DeleteConfirmationDialog
      description={branchDeleteDialogDescription(itemName)}
      isPending={deleteBranch.isPending}
      itemName={itemName}
      onConfirm={async () => {
        const result = await deleteBranch.mutateAsync(artifactId);
        const deleted = result.deleted ?? false;
        if (deleted) {
          onClose();
        }
        return deleted;
      }}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
      title={BRANCH_DELETE_DIALOG_TITLE}
    />
  );
}
