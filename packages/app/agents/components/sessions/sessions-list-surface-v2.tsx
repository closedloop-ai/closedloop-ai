"use client";

import { SharedAnalyticsComponent } from "@repo/api/src/types/surface-analytics";
import { useAgentSessionsDataSourceScope } from "@repo/app/agents/data-source/provider";
import type { SessionsSeamCellRenderer } from "@repo/app/agents/lib/session-list-row";
import { useOptionalAuthSnapshot } from "@repo/app/shared/auth/use-auth-snapshot";
import { ListSurface } from "@repo/app/shared/components/list-surface/list-surface";
import { useRetainedMatchingTotal } from "@repo/app/shared/hooks/use-retained-matching-total";
import {
  OtherLevelDrops,
  priorityDropGridProps,
  rowsMovedByDrag,
} from "@repo/app/shared/lib/priority-group-drop";
import { TABLE_DATE_RANGE_OPTIONS } from "@repo/app/shared/lib/table-date-range-options";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { LEAD_CELL_COLUMN_KEY } from "@repo/design-system/lib/grid-table-v2-rows";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ListSurfacePaginationFooter } from "../../../shared/components/list-surface-pagination-footer";
import { PagedListLoading } from "../../../shared/components/paged-list-loading";
import { useCoarseNow } from "../../../shared/hooks/use-coarse-now";
import { useStatusColumnContentWidth } from "../../../shared/hooks/use-status-column-content-width";
import {
  DateRange,
  DEFAULT_DATE_RANGE,
  parseDateRange,
} from "../../../shared/lib/format-utils";
import { useSharedComponentRenderedEvent } from "../../../shared/observability/surface-analytics-context";
import { useSessionsGroupLink } from "../../hooks/use-sessions-group-link";
import { useUniversalSessionGridGroups } from "../../hooks/use-universal-session-grid-groups";
import { DEFAULT_SESSION_FACET_FILTERS } from "../../lib/session-filter-adapter";
import {
  isSessionsListReadPending,
  SessionsListReadState,
  selectSessionsListSurfaceState,
  sessionsListMatchingTotal,
  sessionsListReadModelFromState,
} from "../../lib/sessions-list-read-state";
import { sessionsRangeSentence } from "../../lib/sessions-range-readout";
import {
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_TAGS_COLUMN_ID,
} from "../../lib/sessions-table-columns";
import {
  renderSessionsListBody,
  renderSessionsListContinuationError,
  SessionsListSkeletonTableContext,
} from "./sessions-list-body-v2";
import { useSessionsListBulkSelection } from "./sessions-list-bulk-actions";
import {
  buildSessionsCustomFieldColumns,
  isSessionsCustomFieldGroupable,
  SessionsAddFieldDialog,
} from "./sessions-list-custom-fields";
import { SessionsListGridV2 } from "./sessions-list-grid-v2";
import { useSessionsInlineCreate } from "./sessions-list-inline-create";
import {
  keysetBandRowCount,
  useSessionsKeysetGridGroups,
} from "./sessions-list-keyset-groups";
import { SESSIONS_LIST_LOADING_LABEL } from "./sessions-list-loading-labels";
import { renderSummaryMetricBand } from "./sessions-list-summary-band";
import {
  resolveGroupDropHandler,
  summaryCardMetricOptions,
} from "./sessions-list-surface-controls";
import {
  applyGroupDropWiring,
  resolveAddFieldAction,
  resolveCustomFieldGroups,
  resolveSessionsPageSize,
  resolveSessionsRows,
  resolveSessionsSortControls,
  SESSIONS_DATE_WINDOW_TICK_MS,
} from "./sessions-list-surface-model";
import {
  resolveSessionsListSurfacePaging,
  resolveSessionsListSurfaceReadState,
} from "./sessions-list-surface-paging";
import { createSessionsListSurfaceRenderers } from "./sessions-list-surface-renderers";
import {
  defaultVisibleColumnIds,
  GROUP_OPTIONS,
} from "./sessions-list-surface-rows";
import type { SessionsListSurfaceV2Props } from "./sessions-list-surface-v2-props";
import {
  isRowSetLoading,
  isSessionsListReadError,
  isSessionsListReadFailure,
  resolveSessionsGridInteractionState,
  SessionsLiveUpdateStatus,
  withoutGroupedColumn,
} from "./sessions-list-surface-v2-read-state";
import { SessionsListToolbarV2 } from "./sessions-list-toolbar-v2";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  resolveSessionsListSorts,
  resolveSessionsSearchTerm,
  useSessionsListView,
} from "./sessions-list-view-state";
import { SessionsPriorityDropScope } from "./sessions-priority-drop";
import {
  areAllSummaryCardsHidden,
  resolveHiddenSummaryCardIds,
  SESSIONS_SUMMARY_CARD_LABELS,
} from "./sessions-summary-card-visibility";
import {
  resolveSessionsFocusRestoration,
  useSessionsFocusRestoration,
} from "./use-sessions-focus-restoration";
import { useSessionsGroupedScrollAnchor } from "./use-sessions-grouped-scroll-anchor";
import { useSessionsListAnalytics } from "./use-sessions-list-analytics";
import { useSessionsListColumns } from "./use-sessions-list-columns";
import { useSessionsListFilterModel } from "./use-sessions-list-filter-model";
import { useSessionsListViewActions } from "./use-sessions-list-view-actions";
import {
  sessionsLiveUpdateViewKey,
  useSessionsLiveUpdateAnnouncement,
} from "./use-sessions-live-update-announcement";
import { useSessionsRowMenu } from "./use-sessions-row-menu";

export function SessionsListSurfaceV2({
  bulkActions,
  className,
  columnOrder,
  columnWidths: persistedColumnWidths,
  controlledView,
  customFields,
  errorRecoveryAction,
  exportItem,
  favorites,
  getSessionHref,
  groupDrop,
  groupOptions: hostGroupOptions = GROUP_OPTIONS,
  hasConnectedAgent = true,
  hasSessionsOutsideWindow,
  hiddenSummaryCards,
  includeProjectFilter = false,
  initialDateRange = DEFAULT_DATE_RANGE,
  initialFacets = DEFAULT_SESSION_FACET_FILTERS,
  initialGrouping = EMPTY_TABLE_GROUPING,
  initialScopeUserId = null,
  initialSearch = "",
  inlineCreate,
  isError = false,
  isLoading = false,
  isPending = false,
  isPlaceholderPage = false,
  isSyncing = false,
  loadingLabel,
  maxOffset,
  maxSortRules,
  mode = "auto",
  onAddField,
  onColumnOrderChange,
  onColumnWidthChange,
  onGroupedViewChange,
  onPageSizeChange,
  onResetView,
  onRetry,
  onTimezoneModeChange,
  onToggleSummaryCard,
  onboardingAction,
  pageInfo,
  pageSize = DEFAULT_TABLE_PAGE_SIZE,
  pagedSource,
  groupLinkMemory,
  renderIssues,
  renderPriority,
  renderProjects,
  renderTags,
  resolveOwnerName,
  resolveProjectName,
  rows,
  selection,
  savedViews,
  stallPhase = "none",
  summaryCards,
  tableScrollRef,
  toolbarPrimary,
  toolbarTrailing,
  usage,
  timezoneMode,
}: SessionsListSurfaceV2Props) {
  useSharedComponentRenderedEvent(
    SharedAnalyticsComponent.SessionsListSurfaceV2
  );
  const customFieldColumns = useMemo(
    () => buildSessionsCustomFieldColumns(customFields),
    [customFields]
  );
  const customColumnIds = useMemo(
    () => customFieldColumns.map((column) => column.id),
    [customFieldColumns]
  );
  const groupOptions = useMemo(
    () => [
      ...hostGroupOptions,
      ...customFieldColumns
        .filter((column) => isSessionsCustomFieldGroupable(column.customField))
        .map((column) => ({ id: column.id, label: column.label })),
    ],
    [customFieldColumns, hostGroupOptions]
  );
  const [uncontrolledPageSize, setUncontrolledPageSize] = useState(pageSize);
  const listRegionRef = useRef<HTMLDivElement | null>(null);
  const [addFieldOpen, setAddFieldOpen] = useState(false);
  const addFieldAction =
    onAddField ?? resolveAddFieldAction(customFields, setAddFieldOpen);
  useEffect(() => setUncontrolledPageSize(pageSize), [pageSize]);
  const resolvedPageSize = resolveSessionsPageSize(
    pageSize,
    uncontrolledPageSize,
    Boolean(onPageSizeChange)
  );
  const seamRenderers = useMemo(() => {
    const renderers = new Map<string, SessionsSeamCellRenderer>();
    if (renderProjects) {
      renderers.set(SESSIONS_PROJECTS_COLUMN_ID, renderProjects);
    }
    if (renderIssues) {
      renderers.set(SESSIONS_ISSUES_COLUMN_ID, renderIssues);
    }
    if (renderTags) {
      renderers.set(SESSIONS_TAGS_COLUMN_ID, renderTags);
    }
    if (renderPriority) {
      renderers.set(SESSIONS_PRIORITY_COLUMN_ID, renderPriority);
    }
    return renderers;
  }, [renderIssues, renderPriority, renderProjects, renderTags]);
  const [view, updateView] = useSessionsListView(controlledView, () => ({
    sortBy: null,
    sortDir: "asc",
    grouping: initialGrouping,
    facets: initialFacets,
    dateRange: initialDateRange,
    visibleColumnIds: new Set([
      ...defaultVisibleColumnIds(seamRenderers),
      ...customColumnIds,
    ]),
    page: 0,
    scopeUserId: initialScopeUserId,
    search: initialSearch,
  }));
  const {
    dateRange,
    facets,
    grouping,
    page,
    scopeUserId,
    sortBy,
    sortDir,
    visibleColumnIds,
  } = view;
  const renderedVisibleColumnIds = useMemo(
    () => withoutGroupedColumn(visibleColumnIds, grouping.primary.fieldId),
    [grouping.primary.fieldId, visibleColumnIds]
  );
  const searchTerm = resolveSessionsSearchTerm(view.search);
  const customFieldFilters =
    view.customFieldFilters ?? EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS;
  const { orgId, userId } = useOptionalAuthSnapshot();
  const sourceScope = useAgentSessionsDataSourceScope();
  const populationKey = JSON.stringify([
    sourceScope,
    orgId,
    userId,
    dateRange,
    timezoneMode,
    facets,
    [...customFieldFilters],
    scopeUserId,
    searchTerm,
  ]);
  const paginationCohortKey = JSON.stringify([
    populationKey,
    grouping,
    view.sortBy,
    view.sortDir,
    view.sorts,
    resolvedPageSize,
  ]);
  const sorts = useMemo(() => {
    const resolved = resolveSessionsListSorts(view);
    return maxSortRules === undefined
      ? resolved
      : resolved.slice(0, maxSortRules);
  }, [view, maxSortRules]);
  const hiddenSummaryCardIds = resolveHiddenSummaryCardIds(
    view.hiddenSummaryCardIds,
    hiddenSummaryCards
  );

  const serverTotalRows = controlledView?.totalRows;
  const controlledReadState = controlledView?.readState;
  const isServerDriven =
    controlledReadState !== undefined || serverTotalRows !== undefined;

  const statusColumnWidth = useStatusColumnContentWidth(listRegionRef);
  const {
    canChangeColumnOrder,
    columns,
    columnWidths,
    gridTemplateColumns,
    handleColumnOrderChange,
    handleColumnWidthChange,
    leadingColumnWidth,
    moveColumnFromHeader,
    renderedSpecs,
    setLeadingColumnWidth,
    toggleableColumns,
  } = useSessionsListColumns({
    statusColumnWidth,
    columnOrder,
    columnWidths: persistedColumnWidths,
    customFieldColumns,
    favoritesEnabled: Boolean(favorites),
    isServerDriven,
    onColumnOrderChange,
    onColumnWidthChange,
    onCustomColumnsAdded: (nextIds) =>
      updateView((current) => ({
        visibleColumnIds: new Set([...current.visibleColumnIds, ...nextIds]),
      })),
    seamRenderers,
    showAddField: Boolean(customFields?.onCreateField),
    visibleColumnIds: renderedVisibleColumnIds,
  });

  const windowNow = useCoarseNow(
    SESSIONS_DATE_WINDOW_TICK_MS,
    !isServerDriven && dateRange !== "all"
  );
  const { sorted } = useMemo(
    () =>
      resolveSessionsRows({
        customFieldFilters,
        customFields,
        dateRange,
        facets,
        isServerDriven,
        now: windowNow,
        rows,
        scopeUserId,
        search: searchTerm,
        sorts,
      }),
    [
      customFieldFilters,
      customFields,
      dateRange,
      facets,
      isServerDriven,
      rows,
      scopeUserId,
      searchTerm,
      sorts,
      windowNow,
    ]
  );

  const {
    applySavedView,
    applySort,
    applySorts,
    changePageSize,
    clearAllFilters,
    clearSort,
    groupFromHeader,
    saveCurrentView,
    toggleColumn,
    toggleSummaryCard,
  } = useSessionsListViewActions({
    grouping,
    hiddenSummaryCards,
    onPageSizeChange,
    onToggleSummaryCard,
    savedViews,
    setUncontrolledPageSize,
    sorts,
    updateView,
    view,
  });

  const isGrouped = grouping.primary.fieldId !== null;
  const readState = resolveSessionsListSurfaceReadState({
    controlledReadState,
    isError,
    isPending,
    isPlaceholderPage,
    isServerDriven,
    isSyncing,
    serverTotalRows,
  });
  const readModel = sessionsListReadModelFromState(
    readState,
    isServerDriven ? serverTotalRows : sorted.length
  );
  const isListReadPending = isPending || isSessionsListReadPending(readState);
  const matchingTotal = useRetainedMatchingTotal(
    populationKey,
    sessionsListMatchingTotal(readModel)
  );
  const isListReadSyncing =
    isSyncing || readState === SessionsListReadState.Syncing;
  const {
    footerOnPageSizeChange,
    footerTotalRows,
    isAwaitingClampedPage,
    isRangeUnsettled,
    pagedRows,
    safePage,
    showPagination,
    totalPages,
  } = resolveSessionsListSurfacePaging({
    changePageSize,
    isGrouped,
    isPending: isListReadPending,
    isPlaceholderPage,
    isServerDriven,
    maxOffset,
    onPageSizeChange,
    page,
    pageInfo,
    readState,
    resolvedPageSize,
    rows: sorted,
    serverTotalRows,
  });
  const isPageCorrectionPending = isServerDriven && safePage !== page;
  useEffect(() => {
    if (isPageCorrectionPending && !isListReadPending) {
      updateView({ page: safePage });
    }
  });
  const isViewPageSettled = !(isListReadPending || isPageCorrectionPending);
  const keysetGroups = useSessionsKeysetGridGroups({
    cellRowIds: pagedSource?.cellRowIds,
    customFields,
    grouping,
    pagedSource,
    resolveOwnerName,
    rows: sorted,
    usage,
  });
  const listedRowCount = keysetGroups
    ? Math.max(sorted.length, keysetBandRowCount(keysetGroups))
    : sorted.length;
  const legacyGroups = useMemo(
    () =>
      keysetGroups
        ? undefined
        : resolveCustomFieldGroups(isGrouped, sorted, grouping, customFields),
    [customFields, grouping, isGrouped, keysetGroups, sorted]
  );
  const presentedGroups = useUniversalSessionGridGroups(legacyGroups, grouping);
  const groups = useMemo(
    () =>
      applyGroupDropWiring(
        keysetGroups ?? presentedGroups,
        grouping,
        groupDrop
      ),
    [groupDrop, grouping, keysetGroups, presentedGroups]
  );
  const { groupedContinuation, registerScrollContainer: groupedScrollRef } =
    useSessionsGroupedScrollAnchor({
      continuation: keysetGroups ? pagedSource?.groupedContinuation : undefined,
      enabled:
        grouping.primary.fieldId === SESSIONS_STATUS_COLUMN_ID &&
        keysetGroups !== undefined,
      layoutKey: JSON.stringify([
        keysetGroups?.map((group) => [group.key, group.items.length]),
        [...(pagedSource?.loadingCellIds ?? [])].sort(),
      ]),
      queryKey: JSON.stringify([grouping, pagedSource?.queryIdentity]),
      tableScrollRef,
    });
  const {
    activeFiltersViewModel,
    filterController,
    filterViewModel,
    filtersActive,
    getHeaderFilterContent,
    listNarrowed,
    showAllTimeOffered,
  } = useSessionsListFilterModel({
    clearAllFilters,
    customFieldColumns,
    customFieldFilters,
    customFields,
    dateRange,
    facets,
    hasSessionsOutsideWindow,
    includeProjectFilter,
    isServerDriven,
    resolveOwnerName,
    resolveProjectName,
    rows,
    scopeUserId,
    searchTerm,
    sorted,
    updateView,
    usage,
  });
  const surfaceState = selectSessionsListSurfaceState({
    hasActiveFilters: listNarrowed,
    hasCompletePopulation:
      readModel.hasKnownTotal && readModel.totalRows === sorted.length,
    readModel,
    visibleRowCount: listedRowCount,
  });
  const isListReadError = isSessionsListReadError(surfaceState, listedRowCount);

  const { leadSortKey, sortOptions } =
    resolveSessionsSortControls(isServerDriven);
  const availableSortOptions = isServerDriven
    ? sortOptions
    : [
        ...sortOptions,
        ...customFieldColumns
          .filter((column) => column.customField.isSortable)
          .map((column) => ({ id: column.id, label: column.label })),
      ];
  const groupCollapse = useSessionsGroupLink({
    grouping,
    groups,
    onGroupedViewChange,
    memory: groupLinkMemory,
  });
  const handleGroupDrop = resolveGroupDropHandler(groupDrop, grouping);
  const focusRestorationGate = {
    enabled: true,
    isReady: true,
    isResolved: true,
  };
  const focusRestoration =
    resolveSessionsFocusRestoration(focusRestorationGate);
  const preferredActiveCellKey = useSessionsFocusRestoration({
    ...focusRestoration,
    pageIndex: safePage,
    pageSettled: isViewPageSettled,
    regionRef: listRegionRef,
  });
  const { renderGridCell, renderGridLead } = createSessionsListSurfaceRenderers(
    {
      customFieldColumns,
      customFields,
      getSessionHref,
      seamRenderers,
    }
  );

  const inlineCreateRows = useSessionsInlineCreate({
    controller: inlineCreate,
    gridTemplateColumns,
    isGrouped,
  });

  const changeDateRange = (next: DateRange) => {
    updateView({ dateRange: next, page: 0 });
  };
  const body = renderSessionsListBody({
    errorRecoveryAction,
    filtersActive,
    hasConnectedAgent,
    isAwaitingClampedPage,
    isError: isListReadError,
    isPending: isListReadPending,
    isPlaceholderPage,
    isSyncing: isListReadSyncing,
    listNarrowed,
    loadingLabel,
    onboardingAction,
    onClearFilters: clearAllFilters,
    onRetry,
    onShowAllTime: () => changeDateRange(DateRange.AllTime),
    rowCount: listedRowCount,
    showAllTimeOffered,
    stallPhase,
  });
  const rowSelection = useSessionsListBulkSelection({
    bulkActions,
    controller: selection,
    favorites,
    reconcileVisibleRows: body !== null,
    rows: pagedRows,
    rowsIncomplete: pagedSource?.hasUnloadedCells === true,
    rowsLoading: isRowSetLoading(pagedSource),
  });
  const renderRowContextMenu = useSessionsRowMenu({
    contextSelection: rowSelection.contextSelection,
    getSessionHref,
  });
  useSessionsListAnalytics({
    isError: isSessionsListReadFailure(readState),
    isPending: !isViewPageSettled,
    isPlaceholderPage,
    isServerDriven,
    rowCount: pagedRows.length,
  });
  const liveUpdateAnnouncement = useSessionsLiveUpdateAnnouncement({
    isError: isListReadError,
    isPending: isListReadPending,
    isPlaceholderPage,
    pageIndex: safePage,
    pageSize: resolvedPageSize,
    rows: pagedRows,
    total: footerTotalRows,
    viewKey: sessionsLiveUpdateViewKey({
      customFieldFilters,
      dateRange,
      facets,
      grouping,
      scopeUserId,
      searchTerm,
      sorts,
    }),
  });
  const isRowSelected = rowSelection.gridSelection?.isRowSelected;
  const renderListContent = (loadingRows?: ReactNode) => (
    <SessionsPriorityDropScope
      grouping={grouping}
      rowsMovedBy={(row) =>
        rowsMovedByDrag(row, isRowSelected, groups, pagedRows)
      }
    >
      {(priorityDrop) => {
        const drop = priorityDropGridProps(priorityDrop, {
          getRowLabel: (row) => row.name,
          groups,
          otherLevel: OtherLevelDrops.Keep,
          otherLevelDrop: handleGroupDrop,
        });
        return (
          <SessionsListGridV2
            canDropOnGroup={drop.canDropOnGroup}
            columnOrder={renderedSpecs.map((spec) => spec.id)}
            columns={columns}
            columnWidths={columnWidths}
            favorites={favorites}
            gridTemplateColumns={gridTemplateColumns}
            groupCollapse={groupCollapse}
            groups={loadingRows ? undefined : drop.groups}
            headerActions={{
              getFilterContent: getHeaderFilterContent,
              onGroup: groupFromHeader,
              onMove: canChangeColumnOrder ? moveColumnFromHeader : undefined,
            }}
            interactionState={resolveSessionsGridInteractionState({
              isError: isListReadError,
              isPlaceholderPage,
            })}
            items={loadingRows || groups ? [] : [...pagedRows]}
            leadingColumnWidth={leadingColumnWidth}
            leadingSortKey={leadSortKey}
            mode={mode}
            onAddField={addFieldAction}
            onColumnOrderChange={
              canChangeColumnOrder ? handleColumnOrderChange : undefined
            }
            onColumnWidthChange={handleColumnWidthChange}
            onGroupDrop={drop.onGroupDrop}
            onLeadingColumnWidthChange={setLeadingColumnWidth}
            onSort={(fieldId, direction) => applySort(fieldId, direction)}
            pagedLoading={pagedSource}
            preferredActiveCellKey={preferredActiveCellKey}
            renderAfterGroup={
              loadingRows ? undefined : inlineCreateRows.renderAfterGroup
            }
            renderAfterRows={loadingRows ?? inlineCreateRows.renderAfterRows}
            renderCell={renderGridCell}
            renderLead={renderGridLead}
            renderRowContextMenu={renderRowContextMenu}
            rowDrag={drop.rowDrag}
            selection={rowSelection.gridSelection}
            showGroupCounts={!isServerDriven || keysetGroups !== undefined}
            sortBy={sortBy}
            sortDir={sortDir}
          />
        );
      }}
    </SessionsPriorityDropScope>
  );
  const listContent = renderListContent();
  const skeletonTable =
    body === null
      ? null
      : renderListContent(
          <PagedListLoading
            columnIds={[
              LEAD_CELL_COLUMN_KEY,
              ...renderedSpecs.map((spec) => spec.id),
            ]}
            label={SESSIONS_LIST_LOADING_LABEL}
          />
        );
  const summaryCardMetrics = summaryCardMetricOptions(
    hiddenSummaryCards,
    onToggleSummaryCard,
    SESSIONS_SUMMARY_CARD_LABELS
  );
  const tableContent = body ?? listContent;

  return (
    <>
      <ListSurface
        capabilities={{
          bulk: rowSelection.selectionBand,
          frame: { className },
          summary: renderSummaryMetricBand({
            allHidden: areAllSummaryCardsHidden(hiddenSummaryCardIds),
            hiddenSummaryCards: hiddenSummaryCardIds,
            isLoading,
            matchingTotal,
            summaryCards,
            usage,
          }),
          pagination: {
            grouped: groupedContinuation,
            paged: pagedSource,
            retained: pagedSource
              ? undefined
              : {
                  cohortKey: paginationCohortKey,
                  isKnownTotal: readModel.hasKnownTotal,
                  isPending: isListReadPending,
                  isPlaceholderPage,
                  isReadError: readState === SessionsListReadState.Error,
                  pageSize: resolvedPageSize,
                  total: footerTotalRows,
                  totalPages,
                  showPagination,
                  render: (presentation) =>
                    presentation.showPagination ? (
                      <ListSurfacePaginationFooter
                        formatRange={sessionsRangeSentence}
                        isPlaceholderPage={presentation.isPlaceholderPage}
                        isRangeUnsettled={isRangeUnsettled}
                        onPageChange={(next) => updateView({ page: next })}
                        onPageSizeChange={footerOnPageSizeChange}
                        page={safePage}
                        pageSize={resolvedPageSize}
                        rowsOnPage={pagedRows.length}
                        total={presentation.total}
                        totalPages={presentation.totalPages}
                      />
                    ) : null,
                },
          },
          scroll: { label: "Sessions", ref: groupedScrollRef },
          table: (
            <div
              data-testid={SESSIONS_HISTORY_LIST_TEST_ID}
              ref={listRegionRef}
            >
              <SessionsLiveUpdateStatus
                announcement={liveUpdateAnnouncement}
                besideRows={body === null}
              />
              <SessionsListSkeletonTableContext.Provider value={skeletonTable}>
                {tableContent}
              </SessionsListSkeletonTableContext.Provider>
              {renderSessionsListContinuationError({
                besideRows: body === null,
                pagedSource,
              })}
            </div>
          ),
          toolbar: (
            <SessionsListToolbarV2
              activeFiltersViewModel={
                filtersActive ? activeFiltersViewModel : undefined
              }
              columns={toggleableColumns}
              dateRange={dateRange}
              dateRangeOptions={TABLE_DATE_RANGE_OPTIONS}
              exportItem={exportItem}
              filterController={filterController}
              filterViewModel={filterViewModel}
              hiddenSummaryCardIds={hiddenSummaryCardIds}
              onAddField={addFieldAction}
              onApplySavedView={applySavedView}
              onClearFilters={clearAllFilters}
              onDateRangeChange={(next) =>
                changeDateRange(parseDateRange(next))
              }
              onResetView={onResetView}
              onSaveView={saveCurrentView}
              onTimezoneModeChange={onTimezoneModeChange}
              onToggleColumn={toggleColumn}
              onToggleSummaryCard={toggleSummaryCard}
              savedViews={savedViews}
              sortGrouping={{
                grouping,
                groupOptions,
                maxSortRules,
                onClearSort: clearSort,
                onGroupingChange: (next) =>
                  updateView({ grouping: next, page: 0 }),
                onSort: applySort,
                onSortsChange: applySorts,
                sortBy,
                sortOptions: availableSortOptions,
                sorts,
              }}
              summaryCards={summaryCardMetrics}
              timezoneMode={timezoneMode}
              toolbarPrimary={toolbarPrimary}
              toolbarTrailing={toolbarTrailing}
              visibleColumnIds={visibleColumnIds}
            />
          ),
        }}
      />
      <SessionsAddFieldDialog
        controller={customFields}
        onOpenChange={setAddFieldOpen}
        open={addFieldOpen}
      />
    </>
  );
}

export const SESSIONS_HISTORY_LIST_TEST_ID = "sessions-history-list";
