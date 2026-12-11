"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import type { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { MoveEntityDialog } from "@repo/app/documents/components/move-entity-dialog";
import {
  type ColumnCollapseContext,
  collapseUninformativeColumns,
} from "@repo/app/documents/components/table/column-collapse";
import {
  DocumentRow,
  type DocumentRowItem,
  getDocumentTableColumnCount,
} from "@repo/app/documents/components/table/document-row";
import { DocumentTableSkeleton } from "@repo/app/documents/components/table/document-table-skeleton";
import {
  collectArtifactRowItems,
  getItemTitle,
  toRowItem,
} from "@repo/app/documents/components/table/document-tree";
import { DocumentsEmptyState } from "@repo/app/documents/components/table/documents-empty-state";
import { DocumentsGridGroupsBody } from "@repo/app/documents/components/table/documents-grid-groups-body";
import { DocumentsPlacementBody } from "@repo/app/documents/components/table/documents-placement-body";
import { DocumentsSelectionBar } from "@repo/app/documents/components/table/documents-selection-bar";
import { DocumentsUngroupedTreeBody } from "@repo/app/documents/components/table/documents-ungrouped-tree-body";
import {
  canBulkMoveDocumentsSelection,
  computeDeleteDialogCopy,
  computeIsSourceEmpty,
  confirmDocumentsRowDelete,
  isDocumentBulkSelectionEligible,
  toBandCollapsePort,
  toRowExpansionPort,
} from "@repo/app/documents/components/table/documents-view-helpers";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import { MergeDocumentsDialog } from "@repo/app/documents/components/table/merge-documents-dialog";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import {
  RankInteractionMode,
  SORT_KEYS,
  SortKey,
} from "@repo/app/documents/components/table/sort-keys";
import { DocumentTableHeader } from "@repo/app/documents/components/table/table-header";
import { useDocumentsContextRowMenu } from "@repo/app/documents/components/table/use-documents-context-row-menu";
import { useUniversalStatusGroupPresentation } from "@repo/app/documents/components/table/use-universal-status-group-presentation";
import { useContextGroupExpansion } from "@repo/app/documents/hooks/use-context-group-expansion";
import { useMergeDocuments } from "@repo/app/documents/hooks/use-documents";
import {
  collectHierarchyMoveEntities,
  useDocumentsHierarchySelectionRows,
} from "@repo/app/documents/hooks/use-documents-hierarchy-selection-rows";
import { useDocumentsLegacyRowSelection } from "@repo/app/documents/hooks/use-documents-legacy-row-selection";
import { useDocumentsProjectTree } from "@repo/app/documents/hooks/use-documents-project-tree";
import { useDocumentsViewState } from "@repo/app/documents/hooks/use-documents-view-state";
import { useStackRanking } from "@repo/app/documents/hooks/use-stack-ranking";
import { useTableViewOrdering } from "@repo/app/documents/hooks/use-table-view-ordering";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import {
  buildDocumentGridGroups,
  documentTreeRoots,
} from "@repo/app/documents/lib/documents-grid-groups";
import {
  documentsGroupingState,
  LEGACY_GROUP_SECTIONS_KEY_SUFFIX,
} from "@repo/app/documents/lib/documents-group-link";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  collectBulkMoveEntities,
  computeMoveEntities,
  findMergeCandidates,
  type RowDelete,
} from "@repo/app/documents/lib/table-row-actions";
import {
  buildFlatItems,
  buildParentMap,
  buildRenderedItems,
  buildSortedGroups,
  filterByCategory,
  treeHasRenderableArtifacts,
} from "@repo/app/documents/lib/table-view-pipeline";
import { reportMerged } from "@repo/app/shared/bulk-actions/bulk-delete-merge-copy";
import { DeleteConfirmationDialog } from "@repo/app/shared/components/delete-confirmation-dialog";
import { ProductGridInteractionContract } from "@repo/app/shared/components/product-grid-table-v2";
import { useProductNarrowGridview } from "@repo/app/shared/feature-flags/use-responsive-narrow-gridview";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import {
  groupExpansionKey,
  useGroupExpansion,
} from "@repo/app/shared/hooks/use-group-expansion";
import { useSortParams } from "@repo/app/shared/hooks/use-sort-params";
import { NAME_SORT_OPTIONS } from "@repo/app/shared/lib/sort-comparators";
import {
  type TableCollapsedGroups,
  tableGroupCollapsePort,
} from "@repo/app/shared/lib/table-collapsed-groups";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { useRowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { ariaTableProps } from "@repo/design-system/lib/grid-table-aria";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { GitPullRequestIcon } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

export type DocumentsViewProps = {
  documents: DocumentRowData[];

  canReorderArtifacts?: boolean;

  projectId?: string;
  teamId?: string;

  treeData?: ProjectTreeResponse | null;

  isTreeDataLoading?: boolean;

  isLoading?: boolean;

  loadingLabel?: string;

  storageKey?: string | null;

  filterText?: string;
  filterCategory: FilterCategory;
  visibleColumns: DocumentColumn[];
  onDelete?: RowDelete;

  editHandlers?: RowEditHandlers;
  /** The Issue composer lives in the owning surface. */
  onRequestSubIssue?: (parent: DocumentRowData) => void;
  renderSelectionComplete?: Parameters<
    typeof useDocumentsContextRowMenu
  >[0]["renderSelectionComplete"];

  applyProjectFilters?: (items: DocumentRowItem[]) => DocumentRowItem[];

  isFilterActive?: boolean;

  onClearFilters?: () => void;

  hasUnpagedItems?: boolean;

  groupBy?: GroupByMode;

  sortPersistenceKey?: string | null;

  onReorderColumns?: (nextVisibleOrder: string[]) => void;

  sectionTotalsByKey?: ReadonlyMap<string, number>;

  sectionOrdering?: ArtifactSectionOrdering;

  continuedSectionKeys?: ReadonlySet<string>;

  collapsedGroups?: Readonly<TableCollapsedGroups>;
  onCollapsedGroupsChange?: (next: TableCollapsedGroups) => void;
};

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: orchestrator component
export function DocumentsView({
  documents,
  canReorderArtifacts = true,
  projectId,
  teamId,
  treeData: providedTreeData,
  isTreeDataLoading,
  isLoading,
  loadingLabel,
  storageKey,
  filterText = "",
  filterCategory,
  visibleColumns,
  onDelete,
  editHandlers,
  onRequestSubIssue,
  renderSelectionComplete,
  applyProjectFilters,
  isFilterActive,
  onClearFilters,
  hasUnpagedItems,
  groupBy = GroupByMode.None,
  sortPersistenceKey,
  onReorderColumns,
  sectionTotalsByKey,
  sectionOrdering,
  continuedSectionKeys,
  collapsedGroups,
  onCollapsedGroupsChange,
}: DocumentsViewProps) {
  const buildOrgPath = useOrgPath();
  const useNarrowGridview = useProductNarrowGridview();

  const expansionKey =
    storageKey === undefined
      ? `project-artifacts:${projectId ?? "all"}`
      : storageKey;
  const {
    isExpanded: isGroupExpanded,
    isLoadingTree,
    toggleGroup,
    treeData,
  } = useDocumentsProjectTree({
    expansionStorageKey: groupExpansionKey(expansionKey, ""),
    isProvidedTreeLoading: isTreeDataLoading,
    projectId,
    providedTree: providedTreeData,
  });
  const {
    isExpanded: isStoredSectionExpanded,
    toggleGroup: toggleStoredSection,
  } = useGroupExpansion(
    groupExpansionKey(expansionKey, LEGACY_GROUP_SECTIONS_KEY_SUFFIX),
    {
      defaultExpanded: true,
    }
  );

  const { state, actions } = useDocumentsViewState();
  const {
    selectedIds,
    deleteTarget,
    pendingBulkIds,
    deleteDialogOpen,
    deletePending,
    moveEntity,
    moveEntities,
    mergeDialogOpen,
    mergeError,
  } = state;

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally re-run when filterCategory changes
  useEffect(() => {
    actions.clearSelection();
  }, [filterCategory]);

  const mergeMutation = useMergeDocuments();

  const { sortBy, sortDir, setSort, clearSort } = useSortParams<SortKey>({
    validColumns: SORT_KEYS,
    defaultColumn: SortKey.StackRank,
    defaultDirection: "asc",
    rememberedKey: sortPersistenceKey,
  });

  const ordering = useTableViewOrdering(sectionOrdering);

  const filteredDocuments = useMemo(
    () => filterByCategory(documents, filterCategory, filterText),
    [documents, filterCategory, filterText]
  );

  const isGroupedView = filterCategory === "all";

  const showCheckbox = filterCategory !== "branches";
  const selectedDocumentsForMerge = useMemo(
    () => findMergeCandidates(selectedIds, documents),
    [selectedIds, documents]
  );
  const canUseDocumentBulkActions = useMemo(
    () => isDocumentBulkSelectionEligible(selectedIds, documents),
    [selectedIds, documents]
  );

  const parentMap = useMemo(
    () => buildParentMap(treeData ?? null, buildOrgPath),
    [treeData, buildOrgPath]
  );

  const { groups, contextExpandedIds } = useMemo(
    () =>
      buildSortedGroups({
        treeData: treeData ?? null,
        documents,
        applyProjectFilters,
        filterText,
        sortBy,
        sortDir,
        ordering,
      }),
    [
      documents,
      filterText,
      sortBy,
      sortDir,
      treeData,
      applyProjectFilters,
      ordering,
    ]
  );

  const { isTreeGroupExpanded, toggleTreeGroup } = useContextGroupExpansion({
    contextExpandedIds,
    isGroupExpanded,
    toggleGroup,
  });

  const branchItems: DocumentRowItem[] = useMemo(() => {
    if (filterCategory !== "branches") {
      return [];
    }
    let items = collectArtifactRowItems(
      treeData?.nodes ?? [],
      ArtifactType.Branch
    );
    const text = filterText.trim().toLowerCase();
    if (text) {
      items = items.filter((item) =>
        getItemTitle(item).toLowerCase().includes(text)
      );
    }
    return items;
  }, [filterCategory, treeData, filterText]);

  const flatItems: DocumentRowItem[] = useMemo(
    () =>
      buildFlatItems(
        filterCategory === "branches"
          ? branchItems
          : filteredDocuments.map(toRowItem),
        applyProjectFilters,
        sortBy,
        sortDir,
        ordering
      ),
    [
      filterCategory,
      branchItems,
      filteredDocuments,
      sortBy,
      sortDir,
      applyProjectFilters,
      ordering,
    ]
  );

  const derivedGridGroups = useMemo(
    () =>
      buildDocumentGridGroups({
        continuedSectionKeys,
        flatItems,
        groupBy,
        groupOptions: ordering.groupOptions,
        groups,
        isGroupedView,
        sectionTotalsByKey,
      }),
    [
      continuedSectionKeys,
      flatItems,
      groupBy,
      groups,
      isGroupedView,
      ordering,
      sectionTotalsByKey,
    ]
  );
  const gridGroups = useUniversalStatusGroupPresentation(
    groupBy,
    derivedGridGroups
  );
  const treeRoots = useMemo(() => documentTreeRoots(groups), [groups]);
  let ungroupedGridItems: DocumentRowItem[] | undefined;
  if (groupBy === GroupByMode.None) {
    ungroupedGridItems = isGroupedView ? treeRoots : flatItems;
  }
  const bandCollapsePort = useMemo(
    () =>
      tableGroupCollapsePort({
        collapsedGroups,
        grouping: documentsGroupingState(groupBy),
        groups: gridGroups,
        isCompletePopulation: false,
        onCollapsedGroupsChange,
      }) ?? toBandCollapsePort(isStoredSectionExpanded, toggleStoredSection),
    [
      collapsedGroups,
      groupBy,
      gridGroups,
      isStoredSectionExpanded,
      onCollapsedGroupsChange,
      toggleStoredSection,
    ]
  );
  const isSectionExpanded = useCallback(
    (key: string) => !bandCollapsePort.isCollapsed(key),
    [bandCollapsePort]
  );
  const rowExpansionPort = useMemo(
    () => toRowExpansionPort(isTreeGroupExpanded, toggleTreeGroup),
    [isTreeGroupExpanded, toggleTreeGroup]
  );
  const renderedItems = useMemo(
    (): DocumentRowItem[] =>
      buildRenderedItems({
        groupBy,
        gridGroups,
        isGroupedView,
        flatItems,
        groups,
        isGroupExpanded: isTreeGroupExpanded,
      }),
    [groupBy, gridGroups, isGroupedView, flatItems, groups, isTreeGroupExpanded]
  );

  const canonicalHierarchyEnabled =
    isGroupedView && treeData?.hierarchy !== undefined;
  const hierarchyColumns = useMemo(
    () =>
      canonicalHierarchyEnabled
        ? visibleColumns.filter((column) => column !== DocumentColumn.Parent)
        : visibleColumns,
    [canonicalHierarchyEnabled, visibleColumns]
  );

  const insideAriaTable = true;

  const {
    rankInteractionMode,
    isDndEnabled,
    rankItemIds,
    isRankableMenuItem,
    moveToTop,
    moveToBottom,
    handleDragEnd,
  } = useStackRanking({
    enabled: canReorderArtifacts,
    projectId,
    filterCategory,
    sortBy,
    groupBy,
    isGroupedView,
    groups,
    flatItems,
    renderedItems,
  });
  const {
    hierarchyPlacement,
    manualExpansion,
    paintedItems,
    selectablePaintedItems,
    selectableRenderedItems,
    visibleRenderedItems,
  } = useDocumentsHierarchySelectionRows({
    contextExpandedIds,
    isGroupExpanded,
    toggleGroup,
    isTreeGroupExpanded,
    projectId,
    projectVersion: treeData?.projectVersion,
    currentOrderingEnabled: isDndEnabled,
    renderedItems,
    selectedIds,
    treeRoots,
    groupBy,
    gridGroups,
    isGroupedView,
    flatItems,
    groups,
    isSectionExpanded,
  });
  const collapseContext: ColumnCollapseContext = useMemo(
    () => ({
      hasParent: (id: string) => parentMap.has(id),
      collapseConstantColumns: editHandlers?.surfaceVariant === "my-tasks",
    }),
    [parentMap, editHandlers]
  );
  const effectiveColumns = useMemo(
    () =>
      collapseUninformativeColumns(
        hierarchyColumns,
        paintedItems,
        collapseContext
      ),
    [hierarchyColumns, paintedItems, collapseContext]
  );
  const ariaColumnCount = getDocumentTableColumnCount(effectiveColumns.length);
  const canBulkMove = canBulkMoveDocumentsSelection({
    canUseDocumentBulkActions,
    filterCategory,
    hierarchyPlacementEnabled: hierarchyPlacement.enabled,
  });
  useEffect(() => {
    if (
      (!canonicalHierarchyEnabled || hierarchyPlacement.enabled) &&
      (groupBy === GroupByMode.None || selectableRenderedItems.length === 0)
    ) {
      actions.pruneSelection(
        new Set(selectableRenderedItems.map((i: DocumentRowItem) => i.data.id))
      );
    }
  }, [
    actions,
    canonicalHierarchyEnabled,
    groupBy,
    hierarchyPlacement.enabled,
    selectableRenderedItems,
  ]);

  const selectablePaintedRowIds = useMemo(
    () => selectablePaintedItems.map((item: DocumentRowItem) => item.data.id),
    [selectablePaintedItems]
  );
  const changeLegacyRowSelection = useDocumentsLegacyRowSelection({
    paintedRowIds: selectablePaintedRowIds,
    replaceSelection: actions.replaceSelection,
    selectedIds,
  });

  const reconcileGridSelection = useCallback(
    (items: readonly DocumentRowItem[]) =>
      actions.pruneSelection(new Set(items.map((item) => item.data.id))),
    [actions]
  );

  const isSourceEmpty = computeIsSourceEmpty({
    filterCategory,
    isGroupedView,
    groupCount: groups.length,
    branchItemCount: branchItems.length,
    filteredDocumentCount: filteredDocuments.length,
  });
  const isPostFilterEmpty = visibleRenderedItems.length === 0;
  const shouldShowEmptyState =
    isSourceEmpty || (isFilterActive === true && isPostFilterEmpty);

  const hasAnyItems =
    hasUnpagedItems ??
    (documents.length > 0 || treeHasRenderableArtifacts(treeData));

  const selectMode = selectedIds.size > 0;
  const allSelected =
    showCheckbox &&
    selectablePaintedItems.length > 0 &&
    selectedIds.size === selectablePaintedItems.length;
  const someSelected = selectedIds.size > 0 && !allSelected;

  function handleSelectAll(checked: boolean) {
    if (checked) {
      actions.replaceSelection(
        new Set(selectablePaintedItems.map((i: DocumentRowItem) => i.data.id))
      );
    } else {
      actions.clearSelection();
    }
  }

  function handleRequestMove(item: DocumentRowItem) {
    actions.requestMove(computeMoveEntities(item, treeData));
  }

  // ISS-14491: the FEA-4242 "More actions" menu now opens on a right-click.
  const renderRowMenu = useDocumentsContextRowMenu({
    bulkDelete:
      canUseDocumentBulkActions && onDelete
        ? actions.requestBulkDelete
        : undefined,
    controls: {
      clear: actions.clearSelection,
      retain: (ids) => actions.replaceSelection(new Set(ids)),
    },
    onRequestSubIssue,
    onUpdateStatus: editHandlers?.onUpdateStatus,
    paintedItems: selectablePaintedItems,
    renderSelectionComplete,
    rowActions: (item) => ({
      onDelete: () => actions.requestDelete(item),
      onMove: () => handleRequestMove(item),
      onMoveToBottom: () => moveToBottom(item),
      onMoveToTop: () => moveToTop(item),
      showRankActions: isDndEnabled && isRankableMenuItem(item),
    }),
    selectedIds,
  });
  const rowContextMenu = useRowContextMenu(renderRowMenu, (item) =>
    paintedItems.find((painted) => painted.data.id === item.data.id)
  );

  if (filterCategory === "branches" && isLoadingTree) {
    return (
      <DocumentTableSkeleton
        label={loadingLabel}
        visibleColumns={visibleColumns}
      />
    );
  }

  if (isLoading === true && !hasAnyItems) {
    return (
      <DocumentTableSkeleton
        label={loadingLabel}
        visibleColumns={visibleColumns}
      />
    );
  }

  if (shouldShowEmptyState) {
    if (filterCategory === "branches") {
      return (
        <EmptyState
          description="No pull requests linked to this project yet."
          icon={GitPullRequestIcon}
          title="No branches"
        />
      );
    }
    return (
      <DocumentsEmptyState
        hasAnyItems={hasAnyItems}
        isFilterActive={isFilterActive}
        onClearFilters={onClearFilters}
      />
    );
  }

  function renderFlatRow(item: DocumentRowItem) {
    return (
      <DocumentRow
        contextMenu={rowContextMenu}
        editHandlers={editHandlers}
        insideAriaTable={insideAriaTable}
        isSelected={selectedIds.has(item.data.id)}
        item={item}
        key={item.data.id}
        onSelectionChange={changeLegacyRowSelection}
        parentHref={parentMap.get(item.data.id)?.href}
        parentTitle={parentMap.get(item.data.id)?.title}
        selectMode={selectMode}
        showCheckbox={showCheckbox}
        visibleColumns={effectiveColumns}
      />
    );
  }

  function renderTableBody() {
    if (isGroupedView) {
      return (
        <DocumentsUngroupedTreeBody
          contextMenu={rowContextMenu}
          editHandlers={editHandlers}
          insideAriaTable={insideAriaTable}
          isExpanded={
            hierarchyPlacement.enabled
              ? manualExpansion.isTreeGroupExpanded
              : isTreeGroupExpanded
          }
          items={treeRoots}
          manualPlacementEnabled={hierarchyPlacement.enabled}
          onKeyboardPlacement={hierarchyPlacement.handleKeyboardPlacement}
          onSelectionChange={changeLegacyRowSelection}
          parentMap={parentMap}
          placementPreview={hierarchyPlacement.preview}
          rankInteractionMode={rankInteractionMode}
          selectedIds={selectedIds}
          selectMode={selectMode}
          showCheckbox={showCheckbox}
          toggleRow={
            hierarchyPlacement.enabled
              ? manualExpansion.toggleTreeGroup
              : toggleTreeGroup
          }
          visibleColumns={effectiveColumns}
        />
      );
    }

    return flatItems.map(renderFlatRow);
  }

  const deleteDialogCopy = computeDeleteDialogCopy({
    bulkCount: pendingBulkIds.size,
    deleteTarget,
    config: deleteTarget ? getRowTypeConfig(deleteTarget) : null,
  });

  return (
    <>
      <span aria-live="polite" className="sr-only">
        {hierarchyPlacement.announcement}
      </span>
      {rowContextMenu.menu}
      <div
        className={
          hierarchyPlacement.enabled ? "min-w-0 overflow-x-auto" : "min-w-0"
        }
      >
        {isFilterActive === true &&
          rankInteractionMode === RankInteractionMode.Enabled && (
            <div className="border-b bg-muted/40 px-4 py-2 text-muted-foreground text-xs">
              Reordering applies to the whole project, not just the current
              filter.
            </div>
          )}
        {groupBy === GroupByMode.None &&
        !useNarrowGridview &&
        !canonicalHierarchyEnabled ? (
          <ProductGridInteractionContract>
            <DocumentsPlacementBody
              enabled={isDndEnabled}
              itemIds={
                hierarchyPlacement.enabled
                  ? hierarchyPlacement.itemIds
                  : rankItemIds
              }
              manualPlacementEnabled={hierarchyPlacement.enabled}
              onDragCancel={hierarchyPlacement.handleDragCancel}
              onDragEnd={
                hierarchyPlacement.enabled
                  ? hierarchyPlacement.handleDragEnd
                  : handleDragEnd
              }
              onDragMove={hierarchyPlacement.handleDragMove}
              onDragOver={hierarchyPlacement.handleDragOver}
              selectedIds={selectedIds}
            >
              <div
                {...ariaTableProps(insideAriaTable, ariaColumnCount)}
                className={hierarchyPlacement.enabled ? "min-w-fit" : undefined}
              >
                <DocumentTableHeader
                  allSelected={allSelected}
                  insideAriaTable={insideAriaTable}
                  nameSortOptions={NAME_SORT_OPTIONS}
                  onClearSort={clearSort}
                  onReorderColumns={onReorderColumns}
                  onSelectAll={handleSelectAll}
                  onSort={(col, dir) => setSort(col as SortKey, dir)}
                  showSelectAll={showCheckbox}
                  someSelected={someSelected}
                  sortBy={sortBy}
                  sortDir={sortDir}
                  visibleColumns={effectiveColumns}
                />
                {renderTableBody()}
              </div>
            </DocumentsPlacementBody>
          </ProductGridInteractionContract>
        ) : (
          <DocumentsGridGroupsBody
            allSelected={allSelected}
            canDragRow={
              canonicalHierarchyEnabled && hierarchyPlacement.enabled
                ? hierarchyPlacement.canDragRow
                : undefined
            }
            canDropOnRow={
              canonicalHierarchyEnabled && hierarchyPlacement.enabled
                ? hierarchyPlacement.canDropOnRow
                : undefined
            }
            editHandlers={editHandlers}
            groupCollapse={bandCollapsePort}
            groups={
              canonicalHierarchyEnabled || groupBy === GroupByMode.None
                ? undefined
                : gridGroups
            }
            isNested={isGroupedView}
            items={canonicalHierarchyEnabled ? treeRoots : ungroupedGridItems}
            leadingSortOptions={NAME_SORT_OPTIONS}
            onClearSort={clearSort}
            onKeyboardPlacement={
              canonicalHierarchyEnabled && hierarchyPlacement.enabled
                ? hierarchyPlacement.handleKeyboardPlacement
                : undefined
            }
            onRenderedItemsChange={
              canonicalHierarchyEnabled ? undefined : reconcileGridSelection
            }
            onReorderColumns={onReorderColumns}
            onRowDrop={
              canonicalHierarchyEnabled && hierarchyPlacement.enabled
                ? hierarchyPlacement.handleGridRowDrop
                : undefined
            }
            onSelectAll={handleSelectAll}
            onSelectionChange={actions.changeSelection}
            onSort={(col, dir) => setSort(col as SortKey, dir)}
            parentMap={parentMap}
            rankInteractionMode={rankInteractionMode}
            renderRowContextMenu={renderRowMenu}
            rowExpansion={rowExpansionPort}
            selectedIds={selectedIds}
            selectMode={selectMode}
            showCheckbox={showCheckbox}
            someSelected={someSelected}
            sortBy={sortBy}
            sortDir={sortDir}
            visibleColumns={effectiveColumns}
          />
        )}

        <DocumentsSelectionBar
          canBulkDelete={canUseDocumentBulkActions}
          canBulkMove={canBulkMove}
          canMerge={Boolean(selectedDocumentsForMerge)}
          canUseDocumentActions={canUseDocumentBulkActions}
          manualPlacementEnabled={hierarchyPlacement.enabled}
          onBulkDelete={actions.requestBulkDelete}
          onBulkMove={() =>
            actions.requestBulkMove(
              hierarchyPlacement.enabled
                ? collectHierarchyMoveEntities(
                    selectedIds,
                    visibleRenderedItems
                  )
                : collectBulkMoveEntities(selectedIds, documents)
            )
          }
          onClear={actions.clearSelection}
          onMerge={actions.openMergeDialog}
          onRetain={(rowIds) => actions.replaceSelection(new Set(rowIds))}
          selectedIds={[...selectedIds]}
          selectedRows={documents.filter((document) =>
            selectedIds.has(document.id)
          )}
          users={editHandlers?.teamMembers}
        />
      </div>

      {}
      <DeleteConfirmationDialog
        description={deleteDialogCopy.description}
        isPending={deletePending}
        itemName={deleteDialogCopy.itemName}
        onConfirm={() =>
          confirmDocumentsRowDelete({
            actions,
            deleteTarget,
            documents,
            onDelete,
            pendingBulkIds,
          })
        }
        onOpenChange={actions.setDeleteDialogOpen}
        open={deleteDialogOpen}
        title={deleteDialogCopy.title}
      />

      {}
      {moveEntity && (
        <MoveEntityDialog
          currentProjectId={projectId}
          entity={moveEntity}
          onOpenChange={(open) => {
            if (!open) {
              actions.closeMoveDialog();
            }
          }}
          open={moveEntity !== null}
          teamId={teamId}
        />
      )}
      {moveEntities.length > 0 && (
        <MoveEntityDialog
          currentProjectId={projectId}
          entities={moveEntities}
          onOpenChange={(open) => {
            if (!open) {
              actions.closeBulkMoveDialog();
            }
          }}
          onSuccess={actions.markBulkMoveSucceeded}
          open={moveEntities.length > 0}
          placementSourceProjectId={
            hierarchyPlacement.enabled ? projectId : undefined
          }
          teamId={teamId}
        />
      )}

      {}
      {selectedDocumentsForMerge && (
        <MergeDocumentsDialog
          artifacts={selectedDocumentsForMerge}
          error={mergeError}
          isPending={mergeMutation.isPending}
          onConfirm={async (primaryId, secondaryId) => {
            actions.clearMergeError();
            try {
              await mergeMutation.mutateAsync({
                primaryDocumentId: primaryId,
                secondaryDocumentId: secondaryId,
              });
              reportMerged(selectedDocumentsForMerge, primaryId, secondaryId);
              actions.markMergeSucceeded();
            } catch (err) {
              actions.markMergeFailed(
                err instanceof Error ? err.message : "Failed to merge artifacts"
              );
            }
          }}
          onOpenChange={actions.setMergeDialogOpen}
          open={mergeDialogOpen}
        />
      )}
    </>
  );
}
