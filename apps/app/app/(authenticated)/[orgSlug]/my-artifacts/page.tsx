"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { Priority } from "@repo/api/src/types/common";
import {
  DOCUMENT_LIST_MAX_LIMIT,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import { DocumentTableToolbar } from "@repo/app/documents/components/table/document-table-toolbar";
import { DocumentsView } from "@repo/app/documents/components/table/documents-view";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { useFavoriteArtifacts } from "@repo/app/documents/hooks/use-artifact-favorites";
import { useDeleteRowItem } from "@repo/app/documents/hooks/use-delete-row-item";
import {
  documentsPageQueryKey,
  useDocumentsPage,
  useUpdateDocument,
} from "@repo/app/documents/hooks/use-documents";
import { useGroupBy } from "@repo/app/documents/hooks/use-group-by";
import {
  keepSamePageSizePlaceholder,
  useMyTasksCardPage,
  useMyTasksCardPageBounds,
} from "@repo/app/documents/hooks/use-my-tasks-card-page";
import { useProjectFilters } from "@repo/app/documents/hooks/use-project-filters";
import { MyTasksCardView } from "@repo/app/my-tasks/components/my-tasks-card-view";
import { MyTasksLoadFailedState } from "@repo/app/my-tasks/components/my-tasks-load-failed-state";
import { MyTasksPaginationFooter } from "@repo/app/my-tasks/components/my-tasks-pagination-footer";
import { useMyTasksRowMenu } from "@repo/app/my-tasks/components/use-my-tasks-row-menu";
import {
  MyTasksPagedUnit,
  resolveMyTasksRangeReadout,
} from "@repo/app/my-tasks/lib/my-tasks-range-readout";
import { MY_TASKS_RECENCY_CHIP_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { useMyTasksRememberedView } from "@repo/app/my-tasks/lib/my-tasks-remembered-view";
import { useProjects } from "@repo/app/projects/hooks/use-projects";
import { useFeatureFlagGate } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  DocumentColumn,
  MY_TASKS_DEFAULT_COLUMNS,
  useColumnVisibility,
} from "@repo/app/shared/hooks/use-column-visibility";
import { useFilterCurrentUser } from "@repo/app/shared/hooks/use-filter-current-user";
import { useScrollRestore } from "@repo/app/shared/hooks/use-scroll-restore";
import { MY_TASKS_RECENCY_WINDOW_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { MY_ARTIFACTS_NAV_LABEL } from "@repo/app/shared/lib/my-artifacts-nav";
import { useOrgUsersAsPopoverUsers } from "@repo/app/users/hooks/use-org-users-as-popover-users";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import { FilterChip } from "@repo/design-system/components/ui/filter-chip";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { useCallback, useMemo, useState } from "react";
import { Header } from "@/app/(authenticated)/components/header";
import { InviteSpotlightHost } from "../../components/invite-spotlight-host";
import { OnboardingChecklist } from "../../components/onboarding-checklist";
import { MyTasksEmptyState } from "./components/my-tasks-empty-state";
import { MyTasksKanban } from "./components/my-tasks-kanban";
import { useMyTasksListData } from "./hooks/use-my-tasks-list-data";
import { resolveMyTasksListState } from "./lib/my-tasks-list-state";
import { MY_TASKS_PAGE_SIZE } from "./lib/my-tasks-page-size";
import {
  MY_TASKS_FILTERS_KEY,
  MY_TASKS_GROUP_BY_KEY,
  MY_TASKS_SORT_KEY,
  useMyTasksViewStateKeys,
} from "./my-tasks-view-state-keys";
import {
  buildArtifactListParams,
  resolveRecencyParams,
  selectKanbanArtifacts,
} from "./utils";

const COLUMN_DEFAULTS = {
  [DocumentColumn.Type]: true,
};

const NO_ARTIFACTS: DocumentWithProject[] = [];

const CARD_SEARCH_LABEL = "Filter artifacts on this page";

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: residual is the FEA-3938 view/loading/error/empty branch matrix over independent async signals.
export default function MyTasksPage() {
  const viewStateKeys = useMyTasksViewStateKeys();
  const {
    data: currentUser,
    isLoading: isUserLoading,
    isError: isUserError,
    refetch: refetchCurrentUser,
  } = useCurrentUser();
  const {
    visibility,
    toggleColumn,
    visibleColumns,
    reorderColumns,
    resetColumnOrder,
    resetColumnVisibility,
  } = useColumnVisibility({
    storageKey: viewStateKeys.columnVisibility,
    orderStorageKey: viewStateKeys.columnOrder,
    defaults: COLUMN_DEFAULTS,
    columns: MY_TASKS_DEFAULT_COLUMNS,
  });

  const { groupBy, setGroupBy, resetGroupBy } = useGroupBy(
    MY_TASKS_GROUP_BY_KEY
  );

  const resetViewMenuSlots = useCallback(() => {
    resetGroupBy();
    resetColumnVisibility();
    resetColumnOrder();
  }, [resetColumnOrder, resetColumnVisibility, resetGroupBy]);

  const remembered = useMyTasksRememberedView(resetViewMenuSlots);
  const {
    reset: handleResetView,
    search: filterText,
    setSearch: setFilterText,
    setTab: setFilterCategory,
    setViewMode: setView,
  } = remembered;
  const view = remembered.value.viewMode;
  const filterCategory = remembered.value.tab;
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(
    null
  );
  useScrollRestore(viewStateKeys.scroll, scrollContainer);
  const { data: projects = [], isLoading: isProjectsLoading } = useProjects();
  const assigneeId = currentUser?.id ?? null;
  const isListView = view === "list";

  const isServerPagedList = isListView;

  const { enabled: recencyWindowEnabled, isReady: isRecencyWindowFlagReady } =
    useFeatureFlagGate(MY_TASKS_RECENCY_WINDOW_FEATURE_FLAG_KEY);

  const [isRecencyWindowRemoved, setIsRecencyWindowRemoved] = useState(false);
  const showAllTime = useCallback(() => setIsRecencyWindowRemoved(true), []);

  const isRecencyWindowActive = recencyWindowEnabled && !isRecencyWindowRemoved;

  const cardCursor = useMyTasksCardPage(MY_TASKS_PAGE_SIZE);

  const recencyParams = useMemo(
    () => resolveRecencyParams(recencyWindowEnabled, isRecencyWindowRemoved),
    [recencyWindowEnabled, isRecencyWindowRemoved]
  );
  const requestedLimit = isListView
    ? DOCUMENT_LIST_MAX_LIMIT
    : MY_TASKS_PAGE_SIZE;
  const listParams = useMemo(
    () =>
      buildArtifactListParams(
        assigneeId,
        isListView
          ? { limit: DOCUMENT_LIST_MAX_LIMIT, offset: 0 }
          : { limit: MY_TASKS_PAGE_SIZE, offset: cardCursor.offset },
        recencyWindowEnabled,
        isRecencyWindowRemoved
      ),
    [
      assigneeId,
      isListView,
      cardCursor.offset,
      recencyWindowEnabled,
      isRecencyWindowRemoved,
    ]
  );
  const {
    data: artifactsPage,
    isLoading: isArtifactsLoading,
    isFetching: isArtifactsFetching,
    isError: isArtifactsError,
    isPlaceholderData: isArtifactsPlaceholder,
    refetch: refetchArtifacts,
  } = useDocumentsPage(listParams, {
    enabled: !!assigneeId && !isUserLoading && isRecencyWindowFlagReady,

    placeholderData: keepSamePageSizePlaceholder(requestedLimit),
  });

  const isArtifactsPending = isArtifactsLoading || !isRecencyWindowFlagReady;
  const fetchedArtifacts = artifactsPage?.items ?? NO_ARTIFACTS;
  const rawArtifacts = useMemo(() => fetchedArtifacts, [fetchedArtifacts]);

  const assignedTotal = artifactsPage?.total ?? 0;

  const pageQueryKey = useMemo(
    () => documentsPageQueryKey(listParams),
    [listParams]
  );

  const updateArtifactMutation = useUpdateDocument();

  const handleDelete = useDeleteRowItem();

  const orgUsers = useOrgUsersAsPopoverUsers();

  const editHandlers: RowEditHandlers = useMemo(
    () => ({
      teamMembers: orgUsers,
      surfaceVariant: "my-tasks",
      onUpdateAssignee: (id, assigneeId) =>
        updateArtifactMutation.mutate({ id, assigneeId }),
      onUpdatePriority: (id, priority: Priority | null) =>
        updateArtifactMutation.mutate({
          id,
          priority,
          surface: ArtifactStatusEditSurface.InlineCell,
        }),
      onUpdateStatus: (id, status, surface) =>
        updateArtifactMutation.mutate({
          id,
          status,
          surface,
        }),
    }),
    [orgUsers, updateArtifactMutation.mutate]
  );

  const { data: favoriteArtifacts } = useFavoriteArtifacts();
  const favoriteArtifactIds = useMemo(
    () => favoriteArtifacts?.map((f) => f.id) ?? [],
    [favoriteArtifacts]
  );

  const filtersReturn = useProjectFilters({
    documents: rawArtifacts,
    filterCategory,
    currentUserId: currentUser?.id,
    persistenceKey: MY_TASKS_FILTERS_KEY,
    favoriteArtifactIds,
  });

  const filterCurrentUser = useFilterCurrentUser(currentUser);

  const listData = useMyTasksListData({
    assigneeId,
    filterCategory,
    filters: filtersReturn.filters,
    filterText,
    groupBy,
    isListView,
    isRecencyWindowActive,
    isRecencyWindowFlagReady,
    projects,
    recency: recencyParams,
    sortPersistenceKey: MY_TASKS_SORT_KEY,
  });
  const {
    treeData: mergedTreeData,
    isRowSourceLoading,
    isRowSourceError,
    refetchRowSource,
  } = listData;
  const {
    page,
    setPage,
    totalPages,
    from: pageFrom,
    to: pageTo,
    total: pageTotal,
    pagedDocuments,
    pagedTreeData,
    sectionTotalsByKey,
    continuedSectionKeys,
  } = listData.pagination;
  const rowMenu = useMyTasksRowMenu(pagedDocuments);

  const handleRetry = useCallback(() => {
    refetchCurrentUser();
    if (assigneeId) {
      refetchArtifacts();
    }
    refetchRowSource();
  }, [assigneeId, refetchArtifacts, refetchCurrentUser, refetchRowSource]);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      setPage(nextPage);
      if (scrollContainer) {
        scrollContainer.scrollTop = 0;
      }
    },
    [setPage, scrollContainer]
  );

  const pageUnit =
    filterCategory === "all"
      ? MyTasksPagedUnit.TopLevelTasks
      : MyTasksPagedUnit.Tasks;

  const { hasAnyTasks, isTasksError, isTasksLoading, isTotalSettled } =
    resolveMyTasksListState({
      rawArtifactCount: rawArtifacts.length,
      mergedTreeData,
      isUserLoading,
      isUserError,
      isArtifactsLoading: isArtifactsPending,
      isArtifactsFetching,
      isArtifactsError,
      isProjectsLoading,
      isRowSourceError,
      isRowSourceLoading,
      isServerPagedList,

      renderableRowCount: listData.documents.length,
    });

  const kanbanArtifacts = useMemo(
    () =>
      selectKanbanArtifacts({
        rootItems: filtersReturn.rootItems,
        filterText,
        isAnyFilterActive: filtersReturn.isAnyFilterActive,
        applyFilters: filtersReturn.applyFilters,
      }),
    [
      filterText,
      filtersReturn.applyFilters,
      filtersReturn.isAnyFilterActive,
      filtersReturn.rootItems,
    ]
  );

  const cardTotalPages = useMyTasksCardPageBounds({
    page: cardCursor.page,
    setPage: cardCursor.setPage,
    total: artifactsPage?.total,
    pageSize: MY_TASKS_PAGE_SIZE,
  });

  const isCardNarrowed =
    filterText.trim().length > 0 ||
    filtersReturn.isAnyFilterActive ||
    filterCategory !== "all";

  const cardSearchCopy = isListView
    ? {}
    : {
        searchLabel: CARD_SEARCH_LABEL,
        searchPlaceholder: `${CARD_SEARCH_LABEL}...`,
      };

  const handleClearCardFilters = useCallback(() => {
    filtersReturn.clearAllFilters();
    setFilterText("");
    setFilterCategory("all");
  }, [filtersReturn.clearAllFilters, setFilterCategory, setFilterText]);

  const handleChangeView = useCallback(
    (nextView: "list" | "card") => {
      if (nextView === "card") {
        setFilterCategory("all");
      }
      setView(nextView);
    },
    [setFilterCategory, setView]
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header breadcrumbs={[{ label: MY_ARTIFACTS_NAV_LABEL }]} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {}
        <OnboardingChecklist />
        {}
        <InviteSpotlightHost />

        {}
        <div className={isListView ? "border-b" : ""}>
          <DocumentTableToolbar
            activeFiltersBarProps={{
              currentUser: filterCurrentUser,

              extraChips: isRecencyWindowActive ? (
                <FilterChip
                  label={MY_TASKS_RECENCY_CHIP_LABEL}
                  onRemove={showAllTime}
                />
              ) : undefined,
              filtersReturn,
              hideAssignee: true,

              showFilterControls: filtersReturn.isAnyFilterActive,
              teamMembers: [],
              teamMembersError: null,
              teamMembersLoading: false,
            }}
            filterPopoverProps={{
              currentUser: filterCurrentUser,
              filtersReturn,
              hideAssignee: true,
              teamMembers: [],
              teamMembersError: null,
              teamMembersLoading: false,
            }}
            leadingContent={
              isListView && (
                <ToggleGroup
                  aria-label="Filter by artifact type"
                  onValueChange={(value) => {
                    if (value) {
                      setFilterCategory(value as FilterCategory);
                    }
                  }}
                  size="sm"
                  type="single"
                  value={filterCategory}
                  variant="outline"
                >
                  <ToggleGroupItem value="all">All</ToggleGroupItem>
                  <ToggleGroupItem value="documents">PRDs</ToggleGroupItem>
                  <ToggleGroupItem value="features">Issues</ToggleGroupItem>
                  <ToggleGroupItem value="plans">Plans</ToggleGroupItem>
                </ToggleGroup>
              )
            }
            search={{ filterText, onFilterTextChange: setFilterText }}
            {...cardSearchCopy}
            tableViewMenuProps={{
              columns: isListView ? MY_TASKS_DEFAULT_COLUMNS : undefined,
              groupBy: isListView ? groupBy : undefined,
              onChangeGroupBy: isListView ? setGroupBy : undefined,
              onChangeView: handleChangeView,
              onResetView: handleResetView,
              onToggle: isListView ? toggleColumn : undefined,
              view,
              visibility: isListView ? visibility : undefined,
            }}
          />
        </div>

        {}
        {!isListView && (
          <MyTasksCardView
            artifacts={kanbanArtifacts}
            assigneeId={assigneeId}
            board={
              <MyTasksKanban
                artifacts={kanbanArtifacts}
                assigneeId={assigneeId}
                isLoading={isArtifactsPending}
                isUserLoading={isUserLoading}
                pageQueryKey={pageQueryKey}
              />
            }
            emptyState={
              <MyTasksEmptyState
                projects={projects}
                recencyWindow={
                  isRecencyWindowActive ? { onShowAll: showAllTime } : null
                }
              />
            }
            isError={isUserError || isArtifactsError}
            isLoading={isArtifactsPending}
            isNarrowed={isCardNarrowed}
            isPageUnsettled={isArtifactsPlaceholder}
            isUserLoading={isUserLoading}
            offset={artifactsPage?.offset ?? 0}
            onClearFilters={handleClearCardFilters}
            onPageChange={cardCursor.setPage}
            onRetry={handleRetry}
            page={cardCursor.page}
            pageCount={rawArtifacts.length}
            total={assignedTotal}
            totalPages={cardTotalPages}
          />
        )}

        {}
        {isListView && isTasksError && (
          <MyTasksLoadFailedState onRetry={handleRetry} />
        )}

        {}
        {isListView && !(isTasksError || hasAnyTasks || isTasksLoading) && (
          <div className="flex min-h-0 flex-1 flex-col p-4">
            <MyTasksEmptyState
              projects={projects}
              recencyWindow={
                isRecencyWindowActive ? { onShowAll: showAllTime } : null
              }
            />
          </div>
        )}

        {}
        {isListView && !isTasksError && (hasAnyTasks || isTasksLoading) && (
          <div
            className="min-h-0 flex-1 overflow-auto"
            ref={setScrollContainer}
          >
            {}
            <DocumentsView
              applyProjectFilters={
                !isServerPagedList && filtersReturn.isAnyFilterActive
                  ? filtersReturn.applyFilters
                  : undefined
              }
              continuedSectionKeys={continuedSectionKeys}
              documents={pagedDocuments}
              editHandlers={editHandlers}
              filterCategory={filterCategory}
              filterText={filterText}
              groupBy={groupBy}
              hasUnpagedItems={hasAnyTasks}
              isFilterActive={filtersReturn.isAnyFilterActive}
              isLoading={isTasksLoading}
              isTreeDataLoading={isRowSourceLoading}
              loadingLabel="Loading artifacts…"
              onClearFilters={filtersReturn.clearAllFilters}
              onDelete={handleDelete}
              onReorderColumns={reorderColumns}
              onRequestSubIssue={rowMenu.requestSubIssue}
              renderSelectionComplete={rowMenu.renderSelectionComplete}
              sectionOrdering={listData.sectionOrdering ?? undefined}
              sectionTotalsByKey={sectionTotalsByKey}
              sortPersistenceKey={MY_TASKS_SORT_KEY}
              storageKey={viewStateKeys.expansion}
              treeData={pagedTreeData}
              visibleColumns={visibleColumns}
            />
          </div>
        )}

        {}
        {isListView && !isTasksError && hasAnyTasks && isTotalSettled && (
          <MyTasksPaginationFooter
            disabled={listData.isRowSourcePlaceholder}
            onPageChange={handlePageChange}
            page={page}
            readout={resolveMyTasksRangeReadout({
              from: pageFrom,
              isTotalPartial: false,
              to: pageTo,
              total: pageTotal,
              unit: pageUnit,
            })}
            totalPages={totalPages}
          />
        )}
      </div>
      {rowMenu.dialogs}
    </div>
  );
}
