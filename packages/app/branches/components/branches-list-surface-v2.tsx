"use client";

import { CollaboratorArtifactType } from "@repo/api/src/types/artifact-collaborators";
import type { BranchAnalytics } from "@repo/api/src/types/branch";
import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import { SharedAnalyticsComponent } from "@repo/api/src/types/surface-analytics";
import type { EntityListCustomFieldsController } from "@repo/app/custom-fields/hooks/use-entity-list-custom-fields-controller";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { useApiAdapterOptional } from "@repo/app/shared/api/provider";
import { useOptionalAuthSnapshot } from "@repo/app/shared/auth/use-auth-snapshot";
import { ListSurface } from "@repo/app/shared/components/list-surface/list-surface";
import type { PagedListLoadingSource } from "@repo/app/shared/components/paged-list-group-loading";
import { AppendLoadingOwner } from "@repo/app/shared/components/product-grid-table-v2";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useArtifactCollaboratorSource } from "@repo/app/shared/hooks/use-artifact-collaborators";
import { useRetainedMatchingTotal } from "@repo/app/shared/hooks/use-retained-matching-total";
import { resolveMatchingTotal } from "@repo/app/shared/lib/matching-total";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import {
  priorityDropGridProps,
  rowsMovedByDrag,
} from "@repo/app/shared/lib/priority-group-drop";
import {
  type TableCollapsedGroups,
  tableGroupCollapsePort,
} from "@repo/app/shared/lib/table-collapsed-groups";
import { useSharedComponentRenderedEvent } from "@repo/app/shared/observability/surface-analytics-context";
import { Button } from "@repo/design-system/components/ui/button";
import type { GridTableListSurfaceMode } from "@repo/design-system/components/ui/grid-table-list-surface";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { GridInteractionState } from "@repo/design-system/lib/grid-interaction-contract";
import type {
  GridTableV2Group,
  GridTableV2Props,
  GridTableV2SelectionProps,
} from "@repo/design-system/lib/grid-table-v2-types";
import { type ReactNode, useMemo, useState } from "react";
import {
  type ListBulkActions,
  type ListBulkContextSelection,
  useListBulkSelection,
} from "../../shared/components/generic-artifact-surface/use-list-bulk-selection";
import { ListSurfacePaginationFooter } from "../../shared/components/list-surface-pagination-footer";
import { CompleteSurfaceState } from "../../shared/lib/complete-surface-contract";
import { shouldRenderListPagination } from "../../shared/lib/list-pagination-visibility";
import type { LoadingStallPhase } from "../../shared/lib/loading-stall-phase";
import type { BranchesDataSource } from "../data-source/branches-data-source";
import {
  useBranchesDataSourceOptional,
  useBranchesQueryContext,
} from "../data-source/provider";
import { useBranchGroups } from "../hooks/use-branch-groups";
import type { BranchesServerGroups } from "../hooks/use-branches-server-groups";
import { branchRowsWithArtifactInteractions } from "../lib/branch-artifact-interactions";
import type { BranchCohortNoticeModel } from "../lib/branch-cohort-transparency";
import {
  withoutBranchPriorityColumn,
  withoutBranchProjectColumn,
  withoutBranchTagsColumn,
} from "../lib/branch-column-view-model";
import {
  type BranchesListState,
  BranchesListStateKind,
  resolveBranchesListState,
  selectBranchesListSurfaceState,
} from "../lib/branch-list-state";
import type { BranchRow, BranchRowSession } from "../lib/branch-row";
import { buildBranchServerBands } from "../lib/branch-server-group-bands";
import {
  DEFAULT_BRANCH_SORT_DIR,
  DEFAULT_BRANCH_SORT_KEY,
} from "../lib/branch-sort-group";
import { BRANCHES_LIST_LOADING_LABEL } from "../lib/branches-list-loading-labels";
import { BRANCHES_NOUN } from "../lib/branches-noun";
import { branchesRangeReadout } from "../lib/branches-range-readout";
import { resolveBranchesSummaryCardVisibility } from "../lib/branches-summary-card-visibility";
import {
  APPROVED_BRANCH_COLUMN_SPECS,
  type ApprovedBranchColumnSpec,
  type ApprovedBranchLeadRenderInput,
} from "./approved-branches-grid-adapter";
import {
  type BranchesCustomFieldColumns,
  useBranchesCustomFieldColumns,
} from "./branch-custom-field-columns";
import { BRANCHES_RETRY_LABEL } from "./branches-empty-state";
import { BranchesGridV2WithRowActions } from "./branches-grid-v2";
import { BranchesListStateView } from "./branches-list-state-view";
import { BranchesListSummaryBand } from "./branches-list-summary-band";
import {
  type BranchesColumnControls,
  BranchesListToolbarV2,
} from "./branches-list-toolbar-v2";
import { BranchesPriorityDropScope } from "./branches-priority-drop";
import type { BranchesStallCta } from "./branches-stall-cta";
import type { BranchesToolbarProps } from "./branches-toolbar-model";

export function BranchesListSurfaceV2(props: BranchesListSurfaceV2Props) {
  useSharedComponentRenderedEvent(
    SharedAnalyticsComponent.BranchesListSurfaceV2
  );
  const source = useBranchesDataSourceOptional();
  if (source?.collaborators) {
    return <BranchesListWithArtifactInteractions {...props} source={source} />;
  }
  return <BranchesListSurfaceV2Shell {...props} />;
}

function BranchesListSurfaceV2Shell({
  allRows,
  bulkActions,
  className,
  collapsedGroups,
  continuation,
  columnOrder,
  columnWidths,
  customFields,
  getBranchHref,
  getSessionsHref,
  getSessionHref,
  grouping,
  hasActiveFilters,
  hasWindow,
  hasCompletePopulation = false,
  historyListTestId,
  includePriorityColumn = false,
  includeProjectColumn = false,
  includeTagsColumn = false,
  isError: isReadError,
  isPending,
  isPlaceholderData,
  items,
  githubConnect,
  githubConnectOutcome,
  githubReturnStatus,
  onPageChange,
  onPageSizeChange,
  onRetry: onRetryRead,
  onShowAllTime,
  onSummaryRetry,
  onColumnOrderChange,
  onColumnWidthChange,
  onCollapsedGroupsChange,
  onGroupingChange,
  onSort,
  page,
  pageSize,
  renderBranchLink,
  renderBranchStatus,
  serverGroups,
  sortBy,
  sortDir,
  stallCta,
  stallPhase = "none",
  tableScrollRef,
  tableScrollTestId,
  tagsReadOnly = false,
  toolbar,
  total,
  totalPages,
  cohortNotice,
  summaryAnalyticsErrored,
  summaryCards,
  summaryCardsErrored,
  summaryCardsPending,
  summaryCardsReloading,
  visibleColumns,
}: BranchesListSurfaceV2Props) {
  const { orgId, userId } = useOptionalAuthSnapshot();
  const sourceScope = useBranchesDataSourceOptional()?.scope;

  const isError = isReadError || (serverGroups?.isError ?? false);
  const onRetry = () => {
    serverGroups?.refetch();
    onRetryRead();
  };

  const populationKey = JSON.stringify([
    sourceScope,
    orgId,
    userId,
    toolbar.dateRange,
    toolbar.timezoneMode,
    toolbar.filters,
  ]);
  const paginationCohortKey = JSON.stringify([
    populationKey,
    grouping,
    sortBy,
    sortDir,
    pageSize,
  ]);
  const matchingTotal = useBranchesMatchingTotal({
    isError,
    isPending,
    isPlaceholderData,
    populationKey,
    serverGroupsTotal: serverGroups?.total,
    serverGrouped: serverGroups !== undefined,
    total,
  });

  const visibleRowCount =
    serverGroups && !serverGroups.isError
      ? Math.max(items.length, serverGroups.total)
      : items.length;
  const surfaceState = selectBranchesListSurfaceState({
    hasActiveFilters,
    hasCompletePopulation,
    hasWindow,
    isError,
    isPending,
    totalRows: total,
    visibleRowCount,
  });

  const bodyState = resolveBranchesListState({
    hasActiveFilters,
    hasWindow,
    isError,
    isPending,
    totalRows: total,
    visibleRowCount,
  });
  const selection = useListBulkSelection<BranchRow>({
    actions: bulkActions ?? [],
    enabled:
      typeof bulkActions === "function" || (bulkActions?.length ?? 0) > 0,
    noun: BRANCHES_NOUN,
    reconcileVisibleRows: bodyState.kind !== BranchesListStateKind.Rows,
    rows: items,
  });
  const showPagination = shouldRenderListPagination({
    hasPageableRows: hasPageableBranchRows(total, surfaceState),

    isGroupedClientSide: serverGroups !== undefined,
    isPagingPlaceholder: isPlaceholderData,
  });
  const columnControls = useBranchColumnControls({
    grouping,
    onGroupingChange,
    onSort,
    sortBy,
    sortDir,
  });

  const renderedColumnSpecs = useMemo(() => {
    const withPriorityOptIn = includePriorityColumn
      ? APPROVED_BRANCH_COLUMN_SPECS
      : withoutBranchPriorityColumn(APPROVED_BRANCH_COLUMN_SPECS);
    const withTagsOptIn = includeTagsColumn
      ? withPriorityOptIn
      : withoutBranchTagsColumn(withPriorityOptIn);
    return includeProjectColumn
      ? withTagsOptIn
      : withoutBranchProjectColumn(withTagsOptIn);
  }, [includePriorityColumn, includeProjectColumn, includeTagsColumn]);

  const pageGroups = useBranchGroups(items, allRows, columnControls.grouping);
  const groups =
    useBranchServerBands(serverGroups, items, columnControls.grouping) ??
    pageGroups;
  const customFieldColumns = useBranchesCustomFieldColumns(
    customFields,
    visibleColumns
  );

  const rendersWholeCorpus =
    hasCompletePopulation &&
    !hasActiveFilters &&
    !hasWindow &&
    items.length === allRows.length;
  const groupCollapse = columnControls.grouping
    ? tableGroupCollapsePort({
        collapsedGroups,
        grouping: columnControls.grouping,
        groups,
        isCompletePopulation: rendersWholeCorpus,
        onCollapsedGroupsChange,
      })
    : undefined;

  const labelRows = serverGroups ? items : allRows;
  const loading = branchListPagingLoading(
    continuation,
    serverGroups,
    groups?.length
  );
  const renderTableContent = (mode: GridTableListSurfaceMode) => (
    <BranchesListSurfaceV2Body
      allRows={labelRows}
      columnOrder={columnOrder}
      columnSpecs={renderedColumnSpecs}
      columnWidths={columnWidths}
      contextSelection={selection.contextSelection}
      customFieldColumns={customFieldColumns}
      getBranchHref={getBranchHref}
      getSessionHref={getSessionHref}
      getSessionsHref={getSessionsHref}
      groupCollapse={groupCollapse}
      grouping={columnControls.grouping}
      groups={groups}
      interactionState={resolveBranchesGridInteractionState({
        isError,
        isPlaceholderData,
      })}
      items={items}
      mode={mode}
      onColumnOrderChange={onColumnOrderChange}
      onColumnWidthChange={onColumnWidthChange}
      onRetry={onRetry}
      onShowAllTime={onShowAllTime}
      onSort={onSort}
      pagedLoading={loading.source}
      renderBranchLink={renderBranchLink}
      renderBranchStatus={getBranchHref ? undefined : renderBranchStatus}
      selection={selection.gridSelection}
      showGroupCounts={serverGroups !== undefined}
      sortBy={sortBy}
      sortDir={sortDir}
      stallCta={stallCta}
      stallPhase={stallPhase}
      state={bodyState}
      tagsReadOnly={tagsReadOnly}
      visibleColumns={visibleColumns}
    />
  );
  const hiddenSummaryCards = toolbar.onToggleSummaryCard
    ? toolbar.hiddenSummaryCards
    : undefined;

  const hasSummaryBandContent =
    !resolveBranchesSummaryCardVisibility(hiddenSummaryCards).allHidden ||
    Boolean(githubConnectOutcome) ||
    Boolean(githubReturnStatus);
  return (
    <>
      <ListSurface
        capabilities={{
          appendContent: branchContinuationRetry(continuation, serverGroups),
          bulk: selection.selectionBand,
          frame: { className },
          summary: hasSummaryBandContent ? (
            <div className="flex min-w-0 flex-col gap-3">
              <BranchesListSummaryBand
                cohortNotice={cohortNotice}
                dateRange={toolbar.dateRange}
                githubConnect={githubConnect}
                githubConnectOutcome={githubConnectOutcome}
                githubReturnStatus={githubReturnStatus}
                hiddenSummaryCards={hiddenSummaryCards}
                matchingTotal={matchingTotal}
                onSummaryRetry={onSummaryRetry}
                summaryAnalyticsErrored={summaryAnalyticsErrored}
                summaryCards={summaryCards}
                summaryCardsErrored={summaryCardsErrored}
                summaryCardsPending={summaryCardsPending}
                summaryCardsReloading={summaryCardsReloading}
              />
            </div>
          ) : undefined,
          pagination: {
            appendLoadingOwner: loading.owner,
            paged: continuation && {
              ...continuation,
              groupRequest: serverGroups?.grouping,
            },
            fallback: serverGroups
              ? {
                  onCellNearEnd: serverGroups.continuation?.onCellNearEnd,
                  rowCount: items.length,
                }
              : undefined,
            grouped: serverGroups?.continuation,
            retained: continuation
              ? undefined
              : {
                  cohortKey: paginationCohortKey,
                  isKnownTotal:
                    !(isPending || isPlaceholderData || isError) &&
                    Number.isSafeInteger(total) &&
                    total >= 0,
                  isPending,
                  isPlaceholderPage: isPlaceholderData,
                  isReadError: isError,
                  pageSize,
                  total,
                  totalPages,
                  showPagination,
                  render: (presentation) =>
                    presentation.showPagination ? (
                      <ListSurfacePaginationFooter
                        formatRange={branchesRangeReadout}
                        isPlaceholderPage={presentation.isPlaceholderPage}
                        isRangeUnsettled={isPending}
                        onPageChange={onPageChange}
                        onPageSizeChange={onPageSizeChange}
                        page={page}
                        pageSize={pageSize}
                        rowsOnPage={items.length}
                        total={presentation.total}
                        totalPages={presentation.totalPages}
                      />
                    ) : null,
                },
          },
          scroll: {
            label: "Branches",
            ref: tableScrollRef,
            testId: tableScrollTestId,
          },
          table: (mode) => (
            <div data-testid={historyListTestId}>
              {renderTableContent(mode)}
            </div>
          ),
          toolbar: (mode) => (
            <BranchesListToolbarV2
              {...toolbar}
              columnControls={columnControls}
              customFieldColumns={customFieldColumns}
              includePriorityColumn={includePriorityColumn}
              includeProjectColumn={includeProjectColumn}
              includeTagsColumn={includeTagsColumn}
              mode={mode}
            />
          ),
        }}
      />
      {customFieldColumns.addFieldDialog}
      {serverGroups?.sources}
    </>
  );
}

type BranchesListSurfaceV2Props = {
  allRows: BranchRow[];

  bulkActions?: ListBulkActions<BranchRow>;
  className?: string;

  collapsedGroups?: TableCollapsedGroups;
  continuation?: PagedListSource<unknown>;
  columnOrder?: readonly string[];
  columnWidths?: Readonly<Record<string, number>>;
  cohortNotice: BranchCohortNoticeModel;

  customFields?: EntityListCustomFieldsController;
  getBranchHref?: (item: BranchRow) => string;
  getSessionsHref?: (item: BranchRow) => string;

  getSessionHref?: (session: BranchRowSession) => string;

  grouping?: TableGroupingState;

  hasActiveFilters: boolean;

  hasWindow: boolean;

  hasCompletePopulation?: boolean;
  historyListTestId?: string;

  includePriorityColumn?: boolean;

  includeProjectColumn?: boolean;

  includeTagsColumn?: boolean;
  isError: boolean;
  isPending: boolean;

  isPlaceholderData: boolean;
  items: BranchRow[];
  githubReturnStatus?: string | null;

  githubConnect?: GitHubConnectTarget;

  githubConnectOutcome?: ReactNode;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onRetry: () => void;
  onShowAllTime: () => void;
  onSummaryRetry: () => unknown;
  onColumnOrderChange?: (nextOrder: string[]) => void;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;
  onCollapsedGroupsChange?: (collapsedGroups: TableCollapsedGroups) => void;
  onGroupingChange?: (grouping: TableGroupingState) => void;
  onSort: (column: string, direction: SortDirection) => void;
  page: number;
  pageSize: number;
  renderBranchLink?: (input: ApprovedBranchLeadRenderInput) => ReactNode;

  renderBranchStatus?: (item: BranchRow) => ReactNode;

  serverGroups?: BranchesServerGroups;
  sortBy: string;
  sortDir: SortDirection;

  stallCta?: BranchesStallCta;

  stallPhase?: LoadingStallPhase;
  tableScrollRef?: (node: HTMLElement | null) => void;
  tableScrollTestId?: string;
  tagsReadOnly?: boolean;
  toolbar: BranchesToolbarProps;
  summaryAnalyticsErrored: boolean;
  summaryCards: BranchAnalytics | undefined;
  summaryCardsErrored: boolean;
  summaryCardsPending: boolean;
  summaryCardsReloading: boolean;
  total: number;
  totalPages: number;
  visibleColumns: Set<string>;
};

function useBranchColumnControls({
  grouping,
  onGroupingChange,
  onSort,
  sortBy,
  sortDir,
}: {
  grouping?: TableGroupingState;
  onGroupingChange?: (grouping: TableGroupingState) => void;
  onSort: (column: string, direction: SortDirection) => void;
  sortBy: string;
  sortDir: SortDirection;
}): BranchesColumnControls {
  const columnControlsEnabled = useFeatureFlagEnabledOptional(
    BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY
  );

  const [localGrouping, setLocalGrouping] =
    useState<TableGroupingState>(EMPTY_TABLE_GROUPING);
  return {
    ...(columnControlsEnabled
      ? {
          grouping: grouping ?? localGrouping,
          onGroupingChange: onGroupingChange ?? setLocalGrouping,
        }
      : {}),
    onResetSort: () => onSort(DEFAULT_BRANCH_SORT_KEY, DEFAULT_BRANCH_SORT_DIR),
    onSortChange: onSort,
    sortDir,
    sortKey: sortBy,
  };
}

function BranchesListSurfaceV2Body({
  allRows,
  columnOrder,
  columnSpecs,
  columnWidths,
  contextSelection,
  customFieldColumns,
  getBranchHref,
  getSessionsHref,
  getSessionHref,
  groupCollapse,
  grouping,
  groups,
  interactionState,
  items,
  mode,
  onRetry,
  onShowAllTime,
  onColumnOrderChange,
  onColumnWidthChange,
  onSort,
  pagedLoading,
  renderBranchLink,
  renderBranchStatus,
  selection,
  showGroupCounts,
  sortBy,
  sortDir,
  stallCta,
  stallPhase,
  state,
  tagsReadOnly,
  visibleColumns,
}: {
  allRows: BranchRow[];
  columnOrder?: readonly string[];
  columnSpecs: readonly ApprovedBranchColumnSpec[];
  columnWidths?: Readonly<Record<string, number>>;
  contextSelection?: ListBulkContextSelection<BranchRow>;
  customFieldColumns: BranchesCustomFieldColumns;
  getBranchHref?: (item: BranchRow) => string;
  getSessionsHref?: (item: BranchRow) => string;
  getSessionHref?: (session: BranchRowSession) => string;
  groupCollapse?: GridTableV2Props<BranchRow>["groupCollapse"];

  grouping?: TableGroupingState;

  groups?: GridTableV2Group<BranchRow>[];
  interactionState?: GridInteractionState;
  items: BranchRow[];
  mode: GridTableListSurfaceMode;
  onRetry: () => void;
  onShowAllTime: () => void;
  onColumnOrderChange?: (nextOrder: string[]) => void;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;
  onSort: (column: string, direction: SortDirection) => void;
  pagedLoading?: PagedListLoadingSource;
  renderBranchLink?: (input: ApprovedBranchLeadRenderInput) => ReactNode;
  renderBranchStatus?: (item: BranchRow) => ReactNode;
  selection?: GridTableV2SelectionProps<BranchRow>;
  showGroupCounts: boolean;
  sortBy: string;
  sortDir: SortDirection;
  stallCta: BranchesStallCta | undefined;
  stallPhase: LoadingStallPhase;

  state: BranchesListState;
  tagsReadOnly: boolean;
  visibleColumns: Set<string>;
}) {
  const showsLoadingRows =
    state.kind === BranchesListStateKind.Loading && stallPhase === "none";
  if (state.kind === BranchesListStateKind.Rows || showsLoadingRows) {
    return (
      <BranchesPriorityDropScope
        grouping={grouping}
        readOnly={tagsReadOnly}
        rowsMovedBy={(row) =>
          rowsMovedByDrag(row, selection?.isRowSelected, groups, items)
        }
      >
        {(priorityDrop) => {
          const drop = priorityDropGridProps(priorityDrop, {
            getRowLabel: (row: BranchRow) => row.branchName,
            groups,
          });
          return (
            <BranchesGridV2WithRowActions
              allRows={allRows}
              canDropOnGroup={drop.canDropOnGroup}
              columnOrder={columnOrder}
              columnSpecs={columnSpecs}
              columnWidths={columnWidths}
              contextSelection={contextSelection}
              customFieldColumns={customFieldColumns.columns}
              getBranchHref={getBranchHref}
              getSessionHref={getSessionHref}
              getSessionsHref={getSessionsHref}
              groupCollapse={groupCollapse}
              groups={showsLoadingRows ? undefined : drop.groups}
              interactionState={interactionState}
              items={showsLoadingRows ? [] : items}
              loadingRowsLabel={
                showsLoadingRows ? BRANCHES_LIST_LOADING_LABEL : undefined
              }
              mode={mode}
              onAddField={customFieldColumns.onAddField}
              onColumnOrderChange={onColumnOrderChange}
              onColumnWidthChange={onColumnWidthChange}
              onGroupDrop={drop.onGroupDrop}
              onSort={onSort}
              pagedLoading={pagedLoading}
              renderBranchLink={renderBranchLink}
              renderBranchStatus={renderBranchStatus}
              renderCustomFieldCell={customFieldColumns.renderCell}
              rowDrag={drop.rowDrag}
              selection={selection}
              showGroupCounts={showGroupCounts}
              sortBy={sortBy}
              sortDir={sortDir}
              tagsReadOnly={tagsReadOnly}
              visibleColumns={visibleColumns}
            />
          );
        }}
      </BranchesPriorityDropScope>
    );
  }
  return (
    <BranchesListStateView
      onRetry={onRetry}
      onShowAllTime={onShowAllTime}
      stallCta={stallCta}
      stallPhase={stallPhase}
      state={state}
    />
  );
}

function BranchesListWithArtifactInteractions({
  source,
  ...props
}: BranchesListSurfaceV2Props & { source: BranchesDataSource }) {
  const { queryClient, queryIdentity } = useBranchesQueryContext();
  const { orgId, userId } = useOptionalAuthSnapshot();
  const adapter = useApiAdapterOptional();
  const queryScope = useMemo(
    () => [
      source.scope,
      queryIdentity?.cacheScope,
      adapter?.deploymentId,
      orgId,
      userId,
    ],
    [
      source.scope,
      queryIdentity?.cacheScope,
      adapter?.deploymentId,
      orgId,
      userId,
    ]
  );
  const read = useArtifactCollaboratorSource({
    artifactType: CollaboratorArtifactType.Branch,
    artifactIds: props.items.map((row) => row.id),
    enabled: !(props.isPending || props.isError || props.isPlaceholderData),
    queryScope,
    queryClient,
    read: (ids) => source.collaborators?.(ids) ?? Promise.resolve(null),
  });
  const awaitingFirstRead = read.isFetching && !read.isFetched;
  return (
    <BranchesListSurfaceV2Shell
      {...props}
      allRows={branchRowsWithArtifactInteractions(
        props.allRows,
        read.data,
        awaitingFirstRead
      )}
      items={branchRowsWithArtifactInteractions(
        props.items,
        read.data,
        awaitingFirstRead
      )}
    />
  );
}

function resolveBranchesGridInteractionState({
  isError,
  isPlaceholderData,
}: {
  isError: boolean;
  isPlaceholderData: boolean;
}): GridInteractionState | undefined {
  if (isPlaceholderData) {
    return GridInteractionState.Loading;
  }
  return isError ? GridInteractionState.Error : undefined;
}

function useBranchServerBands(
  serverGroups: BranchesServerGroups | undefined,
  rows: BranchRow[],
  grouping: TableGroupingState | undefined
): GridTableV2Group<BranchRow>[] | undefined {
  return useMemo(
    () =>
      serverGroups && grouping
        ? buildBranchServerBands({
            cellRowIds: serverGroups.cellRowIds,
            grouping: serverGroups.grouping,
            headers: serverGroups.headers,
            rows,
            tableGrouping: grouping,
          })
        : undefined,
    [serverGroups, rows, grouping]
  );
}

function branchListPagingLoading(
  continuation: PagedListLoadingSource | undefined,
  serverGroups: BranchesServerGroups | undefined,
  groupCount = 0
): { owner: AppendLoadingOwner; source?: PagedListLoadingSource } {
  if (serverGroups) {
    return {
      owner: AppendLoadingOwner.Host,
      source: serverGroups.loadingCellIds && {
        isFetchingNextPage: serverGroups.continuation?.isFetching ?? false,
        loadingCellIds: serverGroups.loadingCellIds,
        loadingLabel: BRANCHES_LIST_LOADING_LABEL,
        rows: serverGroups.rows,
      },
    };
  }
  // Client-side bands have one global read and no per-group after-row slot for it.
  return {
    owner:
      groupCount > 0 ? AppendLoadingOwner.Surface : AppendLoadingOwner.Host,
    source: continuation,
  };
}

function branchContinuationRetry(
  continuation?: PagedListSource<unknown>,
  serverGroups?: BranchesServerGroups
) {
  const retry = serverGroups
    ? serverGroups.retryAppend
    : continuation?.isError && continuation.refetch;
  if (!retry) {
    return;
  }
  return (
    <div className="flex justify-center px-4 pb-4">
      <Button onClick={() => retry()} variant="outline">
        {BRANCHES_RETRY_LABEL}
      </Button>
    </div>
  );
}

function hasPageableBranchRows(
  total: number,
  state: CompleteSurfaceState
): boolean {
  return (
    total > 0 &&
    (state === CompleteSurfaceState.Ready ||
      state === CompleteSurfaceState.Partial)
  );
}

function useBranchesMatchingTotal({
  isError,
  isPending,
  isPlaceholderData,
  populationKey,
  serverGrouped,
  serverGroupsTotal,
  total,
}: {
  isError: boolean;
  isPending: boolean;
  isPlaceholderData: boolean;
  populationKey: string;
  serverGrouped: boolean;
  serverGroupsTotal: number | undefined;
  total: number | undefined;
}) {
  return useRetainedMatchingTotal(
    populationKey,
    resolveMatchingTotal({
      failed: isError,
      pending: isPending || isPlaceholderData,
      total: serverGrouped ? serverGroupsTotal : total,
    })
  );
}
