"use client";
import { CollaboratorArtifactType } from "@repo/api/src/types/artifact-collaborators";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type {
  DocumentWithProject,
  FindDocumentsOptions,
} from "@repo/api/src/types/document";
import type { ListFacetCounts } from "@repo/api/src/types/list-page-contract";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import { artifactListPagedSource } from "@repo/app/artifacts/components/artifact-list-paged-source";
import { useDocumentsPrototypeCustomFields } from "@repo/app/documents/components/documents-prototype-custom-fields";
import { DocumentsStaleRefreshNotice } from "@repo/app/documents/components/documents-stale-refresh-notice";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { useFavoriteArtifacts } from "@repo/app/documents/hooks/use-artifact-favorites";
import { useDocumentsKeysetFacetLabels } from "@repo/app/documents/hooks/use-documents-keyset-facet-labels";
import { useDocumentsKeysetGroupProjection } from "@repo/app/documents/hooks/use-documents-keyset-group-projection";
import { useDocumentsKeysetViewReport } from "@repo/app/documents/hooks/use-documents-keyset-view-report";
import {
  useFavoriteArtifactIds,
  usePendingFavoriteArtifactIds,
} from "@repo/app/documents/hooks/use-favorite-artifact-ids";
import { useRelatedSessionsPage } from "@repo/app/documents/hooks/use-related-sessions";
import { DocumentsIndexState } from "@repo/app/documents/lib/documents-index-state";
import { documentsKeysetFacetViewModel } from "@repo/app/documents/lib/documents-keyset-facet-view-model";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import { DOCUMENTS_LIST_COLUMN_TOOLTIPS } from "@repo/app/documents/lib/documents-list-column-tooltips";
import { DOCUMENTS_DEFAULT_DATE_RANGE } from "@repo/app/documents/lib/documents-list-defaults";

import { IssueLinkedBranchesCell } from "@repo/app/issues/components/linked-work/issue-branch-cell";
import { useDocumentRowPlacement } from "@repo/app/projects/hooks/use-artifact-row-placement";
import {
  ARTIFACT_BOARD_CARD_TITLE_CLASS,
  ArtifactBoardCardTitleText,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-card";
import { buildBaseColumnFilterGroups } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-column-filters";
import { EditableArtifactLead } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-cells";
import type { ArtifactListColumnExtension } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import {
  ARTIFACT_LIST_SORT_LINK_ALIASES,
  artifactListRememberedView,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { ArtifactListSharedToolbar } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shared-toolbar";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { useGenericArtifactListController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller";
import { useArtifactListShellDerived } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-derived";
import { GenericArtifactListView } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells";
import { useArtifactListGridSelection } from "@repo/app/shared/components/generic-artifact-surface/preview/components/use-artifact-list-grid-selection";
import {
  ArtifactKind,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { FeatureFlagged } from "@repo/app/shared/feature-flags/feature-flagged";
import { useArtifactCollaborators } from "@repo/app/shared/hooks/use-artifact-collaborators";
import { usePagedBatchColumns } from "@repo/app/shared/hooks/use-paged-batch-columns";
import { usePagedListGroupCollection } from "@repo/app/shared/hooks/use-paged-list-group-collection";
import { useSortParams } from "@repo/app/shared/hooks/use-sort-params";
import { ARTIFACT_NOUN } from "@repo/app/shared/lib/artifact-noun";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { formatRelativeTimeOrFallback } from "@repo/app/shared/lib/date-utils";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type {
  PagedListCellState,
  PagedListGroupReader,
  PagedListSource,
} from "@repo/app/shared/lib/paged-list-source";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { Link } from "@repo/navigation/link";
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";
import { useArtifactLinkedBranches } from "../hooks/use-artifact-linked-branches";
import { useArtifactListPopulationRead } from "../hooks/use-artifact-list-population-read";
import { useArtifactListRosterUniverses } from "../hooks/use-artifact-list-roster-universes";
import { readDocumentDependencyCount } from "../lib/artifact-dependency-counts";
import { ISSUE_BRANCH_COLUMN_ID } from "../lib/artifact-linked-branches";
import { artifactListSortHandlers } from "../lib/artifact-list-sort-handlers";
import { artifactListState } from "../lib/artifact-list-state";
import { ARTIFACT_PAGED_BATCH_COLUMNS } from "../lib/artifact-paged-batch-columns";
import { useArtifactListActions } from "./artifact-list-actions";
import { withBoardCommentCounts } from "./artifact-list-board-groups";
import {
  ArtifactListCell,
  ArtifactListStatusMenu,
} from "./artifact-list-cells";
import {
  artifactListBaseFilterViewModel,
  useReportFilterSurfaceOpen,
} from "./artifact-list-facet-state";
import {
  ARTIFACT_LEGACY_METRIC_ALIASES,
  artifactListPersistenceKey,
  artifactMetricDefinitions,
  DOCUMENTS_PROTOTYPE_COLUMNS,
  DOCUMENTS_RETIRED_COLUMN_IDS,
  DOCUMENTS_UNAVAILABLE_COLUMN_CAPABILITIES,
  documentListCapabilities,
  documentsPrototypeColumns,
  documentToPrototypeListRow,
  ISSUES_PROTOTYPE_COLUMNS,
  issuesPrototypeColumns,
  knownSortColumns,
  productionSortColumn,
  prototypeSortColumn,
} from "./artifact-list-model";
import { applyArtifactListState } from "./artifact-list-results-state";
import { useDocumentListRowActions } from "./artifact-list-row-actions";
import { useArtifactListRowHierarchy } from "./artifact-list-row-hierarchy";
import { ArtifactSummary } from "./artifact-summary";
import { artifactRecencyDays } from "./artifact-summary-scope";
import { artifactListMenuSelection } from "./use-artifact-list-selection-menu";

export type ArtifactListProps<GroupRequest = unknown> = {
  documents: DocumentWithProject[];

  summaryListQuery?: {
    scope: FindDocumentsOptions;
    expression: ListQueryExpression;
  };
  pagedSource?: PagedListSource<DocumentWithProject, GroupRequest>;
  groupReader?: PagedListGroupReader<DocumentWithProject, GroupRequest>;
  artifactKind?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  /** Opens the Issue composer with this issue as the new issue's parent. */
  onRequestSubIssue?: (issue: DocumentWithProject) => void;
  creation?: ReactNode;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  refetch: () => void;
  editHandlers: RowEditHandlers;
  teamMembersLoading?: boolean;
  setScrollContainer: (element: HTMLElement | null) => void;
  scrollContainer?: HTMLElement | null;
  scrollRestoreKey?: string | null;
  pagination?: ReactNode;

  renderPagedFooter?: (loadedCount: number, total: number | null) => ReactNode;

  facets?: ListFacetCounts;

  facetsPending?: boolean;

  onFilterSurfaceOpenChange?: (open: boolean) => void;
  searchParams: FindDocumentsOptions;
  onRecencyDaysChange?: (days: number | undefined) => void;

  onKeysetStateChange?: (state: DocumentsKeysetViewState | undefined) => void;

  sortPersistenceKey: string | null;
  storageKey: string | null;

  rememberedViewKey?: string | null;

  legacyPageSizeKey?: string | null;
  isSummaryUnsettled?: boolean;
  onRequestCreate?: (status?: GenericArtifact["status"]) => void;

  defaultVisibleColumnIds?: readonly string[];

  additionalColumns?: readonly ArtifactListColumnExtension[];

  nestedRows?: boolean;
  /** Opt-in width of the pinned lead at the end of a narrow swipe. */
  collapsePinnedLead?: ArtifactListHostRendering["collapsePinnedLead"];
  renderBulkActions?: (
    documents: DocumentWithProject[],
    onClear: () => void,
    onRetain: (ids: readonly string[]) => void
  ) => ReactNode;
};

export function ArtifactList<GroupRequest>(
  props: ArtifactListProps<GroupRequest>
) {
  return <ArtifactListBody key={props.storageKey} {...props} />;
}

function ArtifactListBody<GroupRequest>(
  props: ArtifactListProps<GroupRequest>
) {
  const { artifactKind: kind = ArtifactKind.Document } = props;
  const isIssue = kind === ArtifactKind.Issue;
  const defaultDateRange = isIssue ? "all" : DOCUMENTS_DEFAULT_DATE_RANGE;
  const userRead = useCurrentUser();
  const { data: user } = userRead;
  const currentUser = {
    id: user?.id ?? "",
    name: user ? getUserDisplayName(user) : "",
  };
  const favoritesRead = useFavoriteArtifacts();
  const { favoriteIds, isUnavailable: favoritesUnavailable } =
    useFavoriteArtifactIds(favoritesRead);
  const pendingFavoriteIds = usePendingFavoriteArtifactIds();
  const rosterUniverses = useArtifactListRosterUniverses();
  const rows = useMemo(
    () =>
      (props.pagedSource?.rows ?? props.documents).map((document) =>
        documentToPrototypeListRow(document, Date.now())
      ),
    [props.documents, props.pagedSource?.rows]
  );
  const customFields = useDocumentsPrototypeCustomFields();
  const documentColumns = useMemo(() => documentsPrototypeColumns(), []);
  const documentCapabilities = useMemo(
    () =>
      documentListCapabilities(
        [...documentColumns, ...customFields.columns],
        customFields.definitionsLoaded
      ),
    [documentColumns, customFields.columns, customFields.definitionsLoaded]
  );
  const controller = useGenericArtifactListController({
    artifacts: rows,
    defaultIdentityColumnWidth: isIssue
      ? undefined
      : DOCUMENTS_IDENTITY_COLUMN_WIDTH_PX,
    // ISS-14032 AC-1: Issues titles take the free width too, from the shared
    // default; ISS-13634 widened Documents' default only.
    growIdentityColumn: true,
    controlledArtifacts: true,
    inlineCreate: isIssue
      ? {
          enabled: !props.isLoading,
          label: "Add issue",
          onActivate: () => props.onRequestCreate?.(),
        }
      : undefined,

    defaultDateRange,
    namesFirstWindow: !isIssue,
    persistenceKey: artifactListPersistenceKey(props.storageKey),
    rememberedView: {
      declaration: artifactListRememberedView(kind),
      legacyPageSizeKey: props.legacyPageSizeKey,
      key:
        props.rememberedViewKey === undefined
          ? props.storageKey
          : props.rememberedViewKey,
      sortOwnedExternally: true,
      universes: rosterUniverses,
    },
    controlledFavoriteIds: favoriteIds,
    controlledFavoritesUnavailable: favoritesUnavailable,
    controlledPendingFavoriteIds: pendingFavoriteIds,
    currentUser,
    ...(isIssue ? {} : documentCapabilities),
    columnCapabilities: DOCUMENTS_UNAVAILABLE_COLUMN_CAPABILITIES,
    additionalColumns: [
      ...(isIssue ? issuesPrototypeColumns() : documentColumns),
      ...(props.additionalColumns ?? []),
      ...customFields.columns,
    ],
    defaultVisibleColumnIds:
      props.defaultVisibleColumnIds ??
      (isIssue ? ISSUES_PROTOTYPE_COLUMNS : DOCUMENTS_PROTOTYPE_COLUMNS),
    excludedColumnIds: [],
    retiredColumnIds: isIssue ? undefined : DOCUMENTS_RETIRED_COLUMN_IDS,
    columnTooltips: isIssue ? undefined : DOCUMENTS_LIST_COLUMN_TOOLTIPS,
    creationConfig: {
      kind,
      noun: isIssue ? "issue" : "document",
      slugPrefix: isIssue ? "ISS" : "DOC",
      description: "",
    },
    onOpenArtifact: () => undefined,
    relatedSessionsForArtifact: () => EMPTY_SESSION_TRACE,
    selectionNoun: isIssue
      ? { plural: "issues", singular: "issue" }
      : { plural: "documents", singular: "document" },
    showAddArtifactButton: false,
    showBoardAddButton: Boolean(props.onRequestCreate),

    showAddFieldButton: isIssue,
    legacyMetricAliases: ARTIFACT_LEGACY_METRIC_ALIASES,
    summaryMetricDefinitions: artifactMetricDefinitions(kind).map((metric) => ({
      ...metric,
      delta: 0,
      deltaPolarity: MetricPolarity.Neutral,
    })),
    buildSummaryMetrics: () => [],
  });
  const groupControls = useMemo(
    () => ({
      collapsedGroups: controller.collapsedGroups,
      groupBy: controller.groupBy,
      groupOrder: controller.groupOrder,
      secondaryGroupBy: controller.secondaryGroupBy,
      secondaryGroupOrder: controller.secondaryGroupOrder,
    }),
    [
      controller.collapsedGroups,
      controller.groupBy,
      controller.groupOrder,
      controller.secondaryGroupBy,
      controller.secondaryGroupOrder,
    ]
  );
  const cellCollection = usePagedListGroupCollection({
    controls: groupControls,
    groups: props.pagedSource?.groups,
    reader: props.groupReader,
    request: props.pagedSource?.groupRequest,
    rowId: artifactRowId,
    scrollContainer: props.scrollContainer,
  });
  const hasGroupedReader = cellCollection.groupedContinuation !== undefined;
  const refetchGrouped = useCallback(() => {
    props.refetch();
    cellCollection.refetch();
  }, [props.refetch, cellCollection.refetch]);
  const populationProps = groupedPopulationProps(
    props,
    cellCollection,
    refetchGrouped
  );
  return (
    <>
      {cellCollection.sources}
      <ArtifactListPopulation
        cellCollection={cellCollection}
        cellStates={cellCollection.cells}
        controller={controller}
        currentUser={currentUser}
        customFields={customFields}
        favoriteIds={favoriteIds}
        favoritesRead={favoritesRead}
        onCellNearEnd={hasGroupedReader ? cellCollection.loadCell : undefined}
        props={populationProps}
        userRead={userRead}
      />
    </>
  );
}

function ArtifactListPopulation<GroupRequest>({
  cellCollection,
  cellStates,
  onCellNearEnd,
  controller,
  customFields,
  currentUser,
  favoriteIds,
  favoritesRead,
  props,
  userRead,
}: {
  cellCollection: ReturnType<
    typeof usePagedListGroupCollection<DocumentWithProject, unknown>
  >;
  cellStates: Readonly<Record<string, PagedListCellState<DocumentWithProject>>>;
  onCellNearEnd?: (cellId: string) => void;
  controller: ArtifactListShellController;
  customFields: ReturnType<typeof useDocumentsPrototypeCustomFields>;
  currentUser: { id: string; name: string };
  favoriteIds: ReadonlySet<string>;
  favoritesRead: ReturnType<typeof useFavoriteArtifacts>;
  props: ArtifactListProps<GroupRequest>;
  userRead: ReturnType<typeof useCurrentUser>;
}) {
  const { artifactKind: kind = ArtifactKind.Document } = props;
  const noun = kind === ArtifactKind.Issue ? "issues" : "documents";
  const sort = useSortParams<string>({
    validColumns: knownSortColumns(
      kind,
      controller.configuredColumns,
      customFields.definitionsLoaded
    ),
    defaultColumn: null,
    defaultDirection: "asc",
    linkAliases: ARTIFACT_LIST_SORT_LINK_ALIASES,
    mirrorUrl: true,
    rememberedKey: props.sortPersistenceKey,
    route: artifactListRememberedView(kind).route,
  });
  const effectiveSort = prototypeSortColumn(sort.sortBy ?? controller.sortBy);
  const sortActive = sort.sortBy !== null || controller.sortActive;
  const sortDir = sort.sortBy === null ? controller.sortDir : sort.sortDir;
  const recencyDays = artifactRecencyDays(controller);
  useEffect(() => {
    if (controller.routeRestored) {
      props.onRecencyDaysChange?.(recencyDays);
    }
  }, [controller.routeRestored, props.onRecencyDaysChange, recencyDays]);
  const { source, read } = useArtifactListPopulationRead({
    controller,
    favoritesRead,
    props,
    userRead,
  });
  const documentMap = useMemo(
    () => new Map(source.map((document) => [document.id, document])),
    [source]
  );
  const artifacts = useMemo(
    () =>
      source.map((document) =>
        documentToPrototypeListRow(document, Date.now())
      ),
    [source]
  );
  const teamMemberOptions = useMemo(
    () =>
      props.editHandlers.teamMembers?.map((user) => ({
        id: user.id,
        label: user.name,
      })),
    [props.editHandlers.teamMembers]
  );
  const derived = useArtifactListShellDerived({
    artifacts,
    currentUserId: currentUser.id,
    currentUserName: currentUser.name,
    buildConfiguredSummaryMetrics: () => [],
    creationKind: kind,
    customFieldFilters: controller.customFieldFilters,
    customFields: controller.customFields,
    dateDimension: controller.dateDimension,
    extensionColumns: controller.extensionColumns,
    extensionFilters: controller.extensionFilters,
    favoriteArtifactIds: favoriteIds,
    filters: controller.filters,
    groupBy: controller.groupBy,
    groupOrder: controller.groupOrder,
    hierarchy: undefined,
    layout: controller.layout,
    mineIdentity: kind === ArtifactKind.Issue ? "owner" : "creator",
    page: controller.page,
    pageSize: controller.pageSize,
    secondaryGroupBy: controller.secondaryGroupBy,
    secondaryGroupOrder: controller.secondaryGroupOrder,
    setFilters: controller.setFilters,
    showEmptyGroups: controller.showEmptyGroups,
    showEmptySubgroups: controller.showEmptySubgroups,
    sortActive,
    sortBy: effectiveSort,
    sortDir,
    teamMembers: teamMemberOptions,
  });
  const facetLabels = useDocumentsKeysetFacetLabels({
    customFields: customFields.fields,
    facets: props.pagedSource?.facets ?? props.facets,
    groups: props.pagedSource?.groups,
    groupBy: controller.groupBy,
    secondaryGroupBy: controller.secondaryGroupBy,
    extensionFilters: controller.extensionFilters,
  });
  useDocumentsKeysetViewReport({
    artifactKind: kind,
    controller,
    currentUserId: currentUser.id,
    customFields: customFields.fields,
    peopleOptions: props.editHandlers.teamMembers,
    referenceOptions: facetLabels.references,
    resolvedReferenceValues: facetLabels.resolvedReferenceValues,
    selectedReferenceFieldIds: facetLabels.selectedReferenceFieldIds,
    resolutionPending: facetLabels.isLoading || props.teamMembersLoading,
    onChange: props.onKeysetStateChange,
    sortBy: sortActive ? effectiveSort : null,
    sortDir,
  });
  const serverGroups = useDocumentsKeysetGroupProjection({
    artifactKind: kind,
    artifacts,
    cells: cellStates,
    customFields: customFields.fields,
    documents: source,
    extensionColumns: controller.extensionColumns,
    groupBy: controller.groupBy,
    groupOrder: controller.groupOrder,
    headers: props.pagedSource?.groups,
    references: facetLabels.references,
    secondaryGroupBy: controller.secondaryGroupBy,
    secondaryGroupOrder: controller.secondaryGroupOrder,
    showEmptyGroups: controller.showEmptyGroups,
    showEmptySubgroups: controller.showEmptySubgroups,
    users: props.editHandlers.teamMembers,
  });
  const groupedArtifacts = serverGroups ?? derived.groupedArtifacts;
  const tree = useArtifactListRowHierarchy({
    documents: documentMap,
    flatPage: derived,
    groupBy: controller.groupBy,
    layout: controller.layout,
    nestedRows: props.nestedRows,
    rows: artifacts,
  });
  const { displayedArtifacts } = tree;
  const state = artifactListState({
    dateDimension: controller.dateDimension,
    filtersActive: controller.filtersActive,
    isServerPaged: true,
    keysetTotal: props.pagedSource?.total,
    localMatchCount: derived.sortedArtifacts.length,
    read,
  });
  const selection = useArtifactListGridSelection({
    displayedArtifacts,
    listResultsRef: controller.listResultsRef,
    selectedArtifactIds: controller.selectedArtifactIds,
    selectionAnchorId: controller.selectionAnchorId,
    setSelectedArtifactIds: controller.setSelectedArtifactIds,
  });
  const batchColumns = usePagedBatchColumns({
    rows: artifacts,
    rowId: artifactRowId,
    columns: props.pagedSource?.batchColumns ?? ARTIFACT_PAGED_BATCH_COLUMNS,
    layout: controller.layout,
    visibleColumnIds: controller.visibleColumnIds,
  });
  const collaborators = useArtifactCollaborators({
    artifactType: CollaboratorArtifactType.Document,
    artifactIds: batchColumns.rowIds,
    enabled:
      batchColumns.enabled("interactions") && !read.isLoading && !read.isError,
  });
  const related = useRelatedSessionsPage(
    batchColumns.rowIds,
    batchColumns.enabled("relatedSessions")
  );

  const linkedBranches = useArtifactLinkedBranches(
    batchColumns.rowIds,
    batchColumns.enabled(ISSUE_BRANCH_COLUMN_ID) &&
      controller.configuredColumns.some(
        (column) => column.id === ISSUE_BRANCH_COLUMN_ID
      ) &&
      !read.isLoading &&
      !read.isError
  );
  const actions = useArtifactListActions(
    documentMap,
    props,
    () => controller.selectedArtifactIds
  );
  const rowPlacement = useDocumentRowPlacement(
    source,
    sortActive,
    actions.mixedSelection,
    tree.expand
  );
  // PRD-798 L-15 (ISS-13111 C1); every kind since ISS-14491.
  const rowActions = useDocumentListRowActions({
    actions,
    documentMap,
    props,
    selection: artifactListMenuSelection(controller, displayedArtifacts),
  });
  const sortTransaction = useRef({
    column: effectiveSort,
    direction: sortDir,
    active: sortActive,
  });
  sortTransaction.current = {
    column: effectiveSort,
    direction: sortDir,
    active: sortActive,
  };
  const baseFilterViewModel = artifactListBaseFilterViewModel({
    artifacts,
    controller,
    currentUser,
    derivedViewModel: derived.filterViewModel,
    facetsPending: props.facetsPending === true,
  });
  const filterViewModel = documentsKeysetFacetViewModel({
    artifactKind: kind,
    base: baseFilterViewModel,
    customFields: customFields.fields,
    extensionColumns: controller.extensionColumns,
    facets: props.pagedSource?.facets ?? props.facets,
    projects: facetLabels.projects,
    references: facetLabels.references,
    tags: facetLabels.tags,
    users: props.editHandlers.teamMembers ?? [],
  });
  const viewController: ArtifactListShellController = {
    ...controller,
    ...derived,
    ...selection,
    artifacts,
    displayedArtifacts,
    groupedArtifacts: withBoardCommentCounts(
      groupedArtifacts,
      collaborators.data
    ),
    sortActive,
    sortBy: effectiveSort,
    sortDir,
    filterViewModel,
    columnFilterGroups: buildBaseColumnFilterGroups(
      controller.filterController,
      filterViewModel
    ).concat(filterViewModel.additionalFacetGroups),
    onOpenArtifact: actions.open,
    onOpenArtifactHref: actions.href,
    updateArtifactTitle: actions.rename,
    updateArtifact: actions.update,
    changeArtifactStatus: actions.changeStatus,
    applyGroupDrop: actions.groupDrop,
    setAddArtifactOpen: (open) => {
      if (open) {
        props.onRequestCreate?.();
      }
    },
    setArtifactFavorite: actions.favorite,
    applySavedView: (id) => applyProductionSavedView(controller, sort, id),
    saveCurrentView: (name) =>
      controller.saveCurrentView(name, {
        sortActive,
        sortBy: effectiveSort,
        sortDir,
      }),
    ...artifactListSortHandlers(controller, sort, sortTransaction, sortActive),
    ...tree.controller,
  };
  const pagedSource = artifactListPagedSource(
    props.pagedSource,
    artifacts,
    read.isFetching,
    cellCollection
  );
  const onColumnFilterOpenChange = useReportFilterSurfaceOpen(
    props.onFilterSurfaceOpenChange,
    controller.filterMenuOpen
  );
  const host: ArtifactListHostRendering = {
    collapsePinnedLead: props.collapsePinnedLead,
    pagedSource,
    onColumnFilterOpenChange,
    rowPlacement,
    hierarchyGrid: tree.active,
    onCellNearEnd,
    groupedContinuation: cellCollection.groupedContinuation,
    loadBoardLanePagesOnMount: cellCollection.groupedContinuation !== undefined,
    onRequestBoardCreate: (status) => props.onRequestCreate?.(status),
    renderSharedToolbar: (shell) => (
      <ArtifactListSharedToolbar controller={shell} />
    ),
    summary: (
      <FeatureFlagged flag={ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY}>
        <ArtifactSummary
          artifactKind={kind}
          controller={controller}
          currentUserId={currentUser.id}
          customFields={customFields.fields}
          isUnsettled={Boolean(props.isSummaryUnsettled)}
          listQueryRequest={props.summaryListQuery}
          listTotal={props.pagedSource?.total}
          readError={read.isError}
          readLoading={read.isLoading}
          searchParams={props.searchParams}
        />
      </FeatureFlagged>
    ),
    resultsRef: props.setScrollContainer,
    scrollRestoreKey: props.scrollRestoreKey,
    resultsNotice:
      state === DocumentsIndexState.StaleAfterFailedRefresh ? (
        <DocumentsStaleRefreshNotice noun={noun} onRetry={read.refetch} />
      ) : null,
    canGroupDrop: actions.canGroupDrop,
    canGroupDropField: actions.canGroupDropField,
    renderBoardTitle: documentPrototypeBoardTitle,
    renderBoardStatusMenu: (artifact) => {
      const document = documentMap.get(artifact.id);
      return document ? (
        <ArtifactListStatusMenu
          document={document}
          editHandlers={props.editHandlers}
          surface={ArtifactStatusEditSurface.Board}
        />
      ) : null;
    },
    ...rowActions.host,
    creation: (
      <>
        {props.creation}
        {rowActions.dialogs}
        {customFields.renderDialog(
          controller.addFieldOpen,
          controller.setAddFieldOpen,
          (id) => {
            controller.setColumnOrder((current) => [
              ...current.filter((column) => column !== id),
              id,
            ]);
            controller.setVisibleColumnIds(
              (current) => new Set([...current, id])
            );
          }
        )}
      </>
    ),

    bulkActionsNoun: ARTIFACT_NOUN,
    bulkActions:
      props.renderBulkActions?.(
        selectedDocuments(controller.selectedArtifactIds, documentMap),
        () => controller.setSelectedArtifactIds(new Set()),
        (ids) => controller.setSelectedArtifactIds(new Set(ids))
      ) ?? null,
    renderCell: (columnId, artifact) => {
      const document = documentMap.get(artifact.id);
      if (!document) {
        return <GridEmptyValue title="Unavailable" />;
      }
      const customCell = customFields.renderCell(document, columnId);
      if (customCell !== undefined) {
        return customCell;
      }
      if (columnId === "updated") {
        return (
          <span className="text-muted-foreground text-xs">
            {formatRelativeTimeOrFallback(document.updatedAt)}
          </span>
        );
      }
      if (columnId === ISSUE_BRANCH_COLUMN_ID) {
        return (
          <IssueLinkedBranchesCell
            branches={linkedBranches.data?.get(document.id)}
            isLoading={
              linkedBranches.isFetching &&
              !linkedBranches.data?.has(document.id) &&
              !linkedBranches.hasSettledRead(document.id)
            }
          />
        );
      }
      return (
        <ArtifactListCell
          collaborators={collaborators.data?.get(document.id)?.collaborators}
          collaboratorsLoading={
            collaborators.isFetching && !collaborators.data?.has(document.id)
          }
          columnId={columnId}
          commentCount={collaborators.data?.get(document.id)?.commentCount}
          dependencyCount={readDocumentDependencyCount(document)}
          document={document}
          editHandlers={props.editHandlers}
          relatedLoading={
            related.isFetching && !related.data?.results[document.id]
          }
          relatedSessions={related.data?.results[document.id]}
        />
      );
    },
    renderLead: (artifact, context) => {
      const lead = (
        <EditableArtifactLead
          artifact={artifact}
          collapseOnScroll={context.collapseOnScroll}
          linkComponent={Link}
          narrow={context.isNarrowList}
          onCommit={actions.rename}
          onOpenArtifact={actions.open}
          openHref={actions.href(artifact)}
          // ISS-13634 for Documents; ISS-14032 AC-1 for Issues.
          preferTitleSpace
        />
      );
      const document = documentMap.get(artifact.id);
      if (!(context.isNarrowList && document)) {
        return lead;
      }
      return (
        <div className="flex min-w-0 items-center gap-2">
          <ArtifactListCell
            columnId="status"
            document={document}
            editHandlers={props.editHandlers}
            statusTriggerVariant={ArtifactStatusVariant.Icon}
          />
          <div className="min-w-0 flex-1">{lead}</div>
        </div>
      );
    },
  };
  host.pagination = props.pagination ?? null;
  host.pagedFooter = pagedSource
    ? props.renderPagedFooter?.(pagedSource.rows.length, pagedSource.total)
    : undefined;
  applyArtifactListState(host, state, noun, read.refetch, viewController);
  return (
    <>
      {actions.mixedDropDialog}
      <GenericArtifactListView controller={viewController} host={host} />
    </>
  );
}

function selectedDocuments(
  ids: ReadonlySet<string>,
  documents: ReadonlyMap<string, DocumentWithProject>
): DocumentWithProject[] {
  return [...ids].flatMap((id) => {
    const document = documents.get(id);
    return document ? [document] : [];
  });
}

const EMPTY_SESSION_TRACE = {
  endAt: "",
  startDate: "",
  startAt: "",
  wallClock: "",
  sessions: [],
} as const;

function applyProductionSavedView(
  controller: ArtifactListShellController,
  sort: ReturnType<typeof useSortParams>,
  id: string
) {
  controller.applySavedView(id);
  const view = controller.savedViews.find((candidate) => candidate.id === id);
  if (!view) {
    return;
  }
  if (view.state.sortActive) {
    sort.setSort(productionSortColumn(view.state.sortBy), view.state.sortDir);
  } else {
    sort.clearSort();
  }
}

function documentPrototypeBoardTitle(artifact: GenericArtifact, href: string) {
  return (
    <Link
      className={`mt-0.5 block hover:no-underline ${ARTIFACT_BOARD_CARD_TITLE_CLASS}`}
      href={href}
      onClick={(event) => event.stopPropagation()}
    >
      <ArtifactBoardCardTitleText>{artifact.title}</ArtifactBoardCardTitleText>
    </Link>
  );
}

function artifactRowId(artifact: { id: string }): string {
  return artifact.id;
}

function groupedPopulationProps<GroupRequest>(
  props: ArtifactListProps<GroupRequest>,
  cells: ReturnType<
    typeof usePagedListGroupCollection<DocumentWithProject, unknown>
  >,
  refetch: () => void
): ArtifactListProps<GroupRequest> {
  if (props.pagedSource && cells.groupedContinuation !== undefined) {
    return {
      ...props,
      pagedSource: {
        ...props.pagedSource,
        rows: cells.rows,
        isFetchingNextPage: cells.isFetchingNextPage,
        loadingCellIds: cells.loadingCellIds,
      },
      isLoading: props.isLoading || cells.isLoading,
      isFetching: props.isFetching || cells.isFetching,
      isError: props.isError || cells.isError,
      refetch,
    };
  }
  return props;
}

const DOCUMENTS_IDENTITY_COLUMN_WIDTH_PX = 512;
