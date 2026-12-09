"use client";

import { ARTIFACT_IDENTITY_COLUMN_WIDTH_PX } from "@repo/app/shared/lib/column-width";
import {
  EMPTY_TABLE_COLLAPSED_GROUPS,
  overlayLinkedCollapsedGroups,
} from "@repo/app/shared/lib/table-collapsed-groups";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type GroupingLevels,
  groupingLevels,
} from "../../../../remembered-view/grouping-levels";
import type { RememberedValues } from "../../../../remembered-view/remembered-view-field";
import { useRememberedSetter } from "../../../../remembered-view/use-remembered-setter";
import { buildGrouping } from "../../../table-toolbar-controls";
import { genericArtifactStatusKey } from "../../generic-artifact-status";
import { ArtifactKind, ArtifactStatus } from "../fixtures";
import {
  DEFAULT_ARTIFACT_DATE_RANGE,
  useArtifactDateDimension,
} from "./artifact-date-dimension";
import { clearSelection } from "./artifact-list-bulk-actions";
import type {
  ArtifactListColumn,
  ArtifactListLayout,
  ArtifactListSummaryMetric,
  GenericArtifactListShellProps,
} from "./artifact-list-model";
import { initialArtifactFilters } from "./artifact-list-model";
import { useArtifactListPageSize } from "./artifact-list-page-size";
import {
  type ArtifactListRememberedFields,
  artifactListSandboxView,
  useArtifactListRememberedView,
  useRememberedIdSet,
} from "./artifact-list-remembered-view";
import { useRetiredColumnMask } from "./artifact-retired-columns";
import {
  buildInitialSavedViews,
  type SavedViewRecord,
} from "./artifact-saved-views";
import { shouldClearArtifactSelectionFromPointerTarget } from "./artifact-selection-dismissal";
import {
  useArtifactListLinkedForm,
  useArtifactListUrlWriter,
} from "./use-artifact-list-links";
import {
  useArtifactListRouteOptions,
  useArtifactListShellSort,
} from "./use-artifact-list-route-options";

type ArtifactListShellStateOptions = Readonly<{
  persistenceKey?: string | null;
  rememberedView?: GenericArtifactListShellProps["rememberedView"];
  configuredColumns: readonly ArtifactListColumn[];
  controlledAddArtifactOpen?: boolean;
  dateDimensionPresent: boolean;
  defaultDateRange?: string;
  namesFirstWindow?: boolean;
  defaultGroupBy: string;
  defaultIdentityColumnWidth?: number;
  defaultVisibleColumnIds?: readonly string[];
  allowedExtensionFilterIds?: GenericArtifactListShellProps["allowedExtensionFilterIds"];
  allowedVisibleColumnIds?: GenericArtifactListShellProps["allowedVisibleColumnIds"];
  allowedSortColumnIds?: GenericArtifactListShellProps["allowedSortColumnIds"];
  allowedGroupColumnIds?: GenericArtifactListShellProps["allowedGroupColumnIds"];
  filterStateMask?: GenericArtifactListShellProps["filterStateMask"];
  introducedColumnIds?: GenericArtifactListShellProps["introducedColumnIds"];
  legacyColumnAliases?: GenericArtifactListShellProps["legacyColumnAliases"];
  legacyMetricAliases?: GenericArtifactListShellProps["legacyMetricAliases"];
  onAddArtifactOpenChange?: (open: boolean) => void;
  retiredColumnIds?: GenericArtifactListShellProps["retiredColumnIds"];
  summaryMetricDefinitions: readonly Omit<ArtifactListSummaryMetric, "value">[];
  tableQuickFilters?: boolean;
  hideCompletedByDefault?: boolean;
}>;

export function useArtifactListShellState({
  persistenceKey,
  rememberedView,
  configuredColumns,
  controlledAddArtifactOpen,
  dateDimensionPresent,
  defaultDateRange,
  namesFirstWindow = false,
  defaultGroupBy,
  defaultIdentityColumnWidth = ARTIFACT_IDENTITY_COLUMN_WIDTH_PX,
  defaultVisibleColumnIds,
  allowedExtensionFilterIds,
  allowedVisibleColumnIds,
  allowedSortColumnIds,
  allowedGroupColumnIds,
  filterStateMask,
  introducedColumnIds,
  legacyColumnAliases,
  legacyMetricAliases,
  onAddArtifactOpenChange,
  retiredColumnIds = NO_RETIRED_COLUMN_IDS,
  summaryMetricDefinitions,
  tableQuickFilters = false,
  hideCompletedByDefault = tableQuickFilters,
}: ArtifactListShellStateOptions) {
  const sandbox = useMemo(
    () => artifactListSandboxView(defaultGroupBy),
    [defaultGroupBy]
  );
  const declaration = rememberedView?.declaration ?? sandbox;
  const restingGroupBy = groupingLevels(declaration.defaults.grouping).groupBy;
  const rememberedKey = rememberedView ? rememberedView.key : persistenceKey;
  const firstWindow = defaultDateRange ?? DEFAULT_ARTIFACT_DATE_RANGE;
  const { linked, shown } = useArtifactListLinkedForm({
    dateDimensionPresent,
    firstWindow,
    hideCompletedByDefault,
    namesFirstWindow,
    tableQuickFilters,
  });
  const remembered = useArtifactListRememberedView({
    declaration,
    introducedColumnIds,
    legacyPageSizeKey: rememberedView?.legacyPageSizeKey,
    legacyPreferenceKey: persistenceKey,
    linked,
    rememberedViewKey: rememberedKey,
    universes: rememberedView?.universes,
  });
  const { value: rememberedValue } = remembered;
  const [selectedArtifactIds, setSelectedArtifactIds] = useState<Set<string>>(
    () => new Set()
  );
  const selectionAnchorId = useRef<string | null>(null);
  const hasSelection = selectedArtifactIds.size > 0;
  useEffect(() => {
    if (!hasSelection) {
      return;
    }
    const clearOnOrdinaryPointerDown = (event: PointerEvent) => {
      if (
        event.button !== 0 ||
        !shouldClearArtifactSelectionFromPointerTarget(event.target, event)
      ) {
        return;
      }
      clearSelection(setSelectedArtifactIds, selectionAnchorId);
    };
    globalThis.document.addEventListener(
      "pointerdown",
      clearOnOrdinaryPointerDown,
      true
    );
    return () =>
      globalThis.document.removeEventListener(
        "pointerdown",
        clearOnOrdinaryPointerDown,
        true
      );
  }, [hasSelection]);
  const [favoriteArtifactIds, setFavoriteArtifactIds] = useState<Set<string>>(
    () => new Set(["artifact-1"])
  );
  const [addFieldOpen, setAddFieldOpen] = useState(false);
  const [inlineDraftContext, setInlineDraftContext] = useState<{
    afterArtifactId?: string;
    groupKey?: string;
  } | null>(null);
  const [internalAddArtifactOpen, setInternalAddArtifactOpen] = useState(false);
  const [boardCreationStatus, setBoardCreationStatus] =
    useState<ArtifactStatus | null>(null);
  const addArtifactOpen = controlledAddArtifactOpen ?? internalAddArtifactOpen;
  const setAddArtifactOpen =
    onAddArtifactOpenChange ?? setInternalAddArtifactOpen;
  const columnOrder = useMemo(
    () => [
      ...(rememberedValue.columnOrder ??
        configuredColumns.map((column) => column.id)),
    ],
    [configuredColumns, rememberedValue.columnOrder]
  );
  const setColumnOrder = useRememberedSetter<string[]>(
    columnOrder,
    remembered.setColumnOrder
  );
  const columnWidths = rememberedValue.columnWidths;
  const setColumnWidths = useRememberedSetter<Record<string, number>>(
    columnWidths,
    remembered.setColumnWidths
  );
  const storedArtifactColumnWidth = rememberedValue.leadingWidth;
  const artifactColumnWidth =
    storedArtifactColumnWidth ?? defaultIdentityColumnWidth;
  const artifactColumnWidthFixed = storedArtifactColumnWidth !== null;
  const setArtifactColumnWidth = useRememberedSetter<number>(
    artifactColumnWidth,
    remembered.setLeadingWidth
  );
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [page, setPage] = useState(0);
  const { pageSize, setPageSize } = useArtifactListPageSize({
    remembered: rememberedValue.pageSize,
    scopeKey: rememberedKey ?? null,
    setRemembered: remembered.setPageSize,
  });
  const writeList = useArtifactListUrlWriter(remembered, tableQuickFilters);
  const { apply } = remembered;
  const change = useCallback(
    (changes: Partial<RememberedValues<ArtifactListRememberedFields>>) => {
      if (apply(changes)) {
        writeList();
      }
    },
    [apply, writeList]
  );
  const route = useArtifactListRouteOptions({
    change,
    hideCompletedByDefault,
    tableQuickFilters,
    value: rememberedValue,
  });
  const sort = useArtifactListShellSort({
    allowedSortColumnIds,
    ownsSort: rememberedView?.sortOwnedExternally !== true,
    rememberedKey,
    retiredColumnIds,
    route: declaration.route,
  });
  const filters = useMemo(
    () => filterStateMask?.(route.filters) ?? route.filters,
    [filterStateMask, route.filters]
  );
  const dateDimension = useArtifactDateDimension(
    dateDimensionPresent,
    firstWindow,
    { range: rememberedValue.dateRange, setRange: remembered.setDateRange }
  );
  const [visibleMetricKeys, setVisibleMetricKeys] = useRememberedIdSet(
    rememberedValue.metrics,
    summaryMetricDefinitions.map((metric) => metric.key),
    legacyMetricAliases,
    useCallback((metrics: readonly string[]) => change({ metrics }), [change])
  );
  const [storedVisibleColumnIds, setVisibleColumnIds] = useRememberedIdSet(
    rememberedValue.columns,
    defaultVisibleColumnIds ??
      configuredColumns
        .filter((column) => column.defaultHidden !== true)
        .map((column) => column.id),
    legacyColumnAliases,
    useCallback((columns: readonly string[]) => change({ columns }), [change])
  );
  const {
    extensionFilters,
    groupBy,
    secondaryGroupBy,
    sortActive,
    sortBy,
    visibleColumnIds,
  } = useRetiredColumnMask({
    retiredColumnIds,
    allowedExtensionFilterIds,
    allowedVisibleColumnIds,
    allowedSortColumnIds,
    allowedGroupColumnIds,
    defaultGroupBy: restingGroupBy,
    layout: route.layout,
    groupBy: route.groupBy,
    secondaryGroupBy: route.secondaryGroupBy,
    sortActive: sort.sortActive,
    sortBy: sort.sortBy,
    extensionFilters: route.extensionFilters,
    visibleColumnIds: storedVisibleColumnIds,
  });
  const levels: GroupingLevels = {
    ...route,
    groupBy,
    secondaryGroupBy,
  };
  shown.current = {
    at: rememberedValue,
    differs: {
      ...(rememberedValue.columns === null
        ? {}
        : { columns: [...visibleColumnIds] }),
      ...(rememberedValue.metrics === null
        ? {}
        : { metrics: [...visibleMetricKeys] }),
      ...(groupBy === route.groupBy &&
      secondaryGroupBy === route.secondaryGroupBy
        ? {}
        : { grouping: buildGrouping(levels) }),
      ...(extensionFilters === route.extensionFilters
        ? {}
        : { extensionFilters }),
    },
  };
  const initialSavedViews = useMemo(
    () =>
      buildInitialSavedViews({
        columnIds: [...visibleColumnIds],
        dateDimension,
        defaultDateRange: namesFirstWindow
          ? firstWindow
          : DEFAULT_ARTIFACT_DATE_RANGE,
        initialFilters: initialArtifactFilters,
        metricKeys: summaryMetricDefinitions.map((metric) => metric.key),
        statuses: {
          active: genericArtifactStatusKey({
            kind: ArtifactKind.Issue,
            status: ArtifactStatus.InProgress,
          }),
          inReview: genericArtifactStatusKey({
            kind: ArtifactKind.Issue,
            status: ArtifactStatus.InReview,
          }),
        },
      }),
    [
      visibleColumnIds,
      summaryMetricDefinitions,
      dateDimension,
      firstWindow,
      namesFirstWindow,
    ]
  );
  const savedViews = useMemo(
    () =>
      rememberedValue.savedViews
        ? [...rememberedValue.savedViews]
        : initialSavedViews,
    [initialSavedViews, rememberedValue.savedViews]
  );
  const setSavedViews = useRememberedSetter<SavedViewRecord[]>(
    savedViews,
    remembered.setSavedViews
  );
  const applySavedView = (viewId: string) => {
    const view = savedViews.find((candidate) => candidate.id === viewId);
    if (!view) {
      return;
    }
    const { state } = view;
    change({
      activeSavedViewId: viewId,
      ...(state.collapsedGroups === undefined
        ? {}
        : {
            collapsedGroups: overlayLinkedCollapsedGroups(
              route.collapsedGroups,
              {
                collapsedGroups: state.collapsedGroups,
                grouping: buildGrouping(state),
              }
            ),
          }),
      columns: [...state.columnIds],
      customFieldFilters: state.customFieldFilters ?? {},
      extensionFilters: state.extensionFilters ?? {},
      grouping: buildGrouping(state),
      layout: state.layout,
      metrics: [...state.metricKeys],
      ...(dateDimension.present && state.dateRange !== undefined
        ? { dateRange: state.dateRange }
        : {}),
    });
    route.setFilters(state.filters);
    sort.setSortActive(state.sortActive);
    sort.setSortBy(state.sortBy);
    sort.setSortDir(state.sortDir);
    setPage(0);
  };
  const saveCurrentView = (
    name: string,
    shownSort?: Pick<
      SavedViewRecord["state"],
      "sortActive" | "sortBy" | "sortDir"
    >
  ) => {
    const view: SavedViewRecord = {
      id: `personal-${Date.now()}`,
      name,
      scope: "personal",
      state: {
        collapsedGroups: overlayLinkedCollapsedGroups(
          EMPTY_TABLE_COLLAPSED_GROUPS,
          {
            collapsedGroups: route.collapsedGroups,
            grouping: buildGrouping(levels),
          }
        ),
        columnIds: [...visibleColumnIds],
        ...(dateDimension.present ? { dateRange: dateDimension.range } : {}),
        filters,
        customFieldFilters: route.customFieldFilters,
        extensionFilters,
        groupBy,
        groupOrder: route.groupOrder,
        secondaryGroupBy,
        secondaryGroupOrder: route.secondaryGroupOrder,
        showEmptyGroups: route.showEmptyGroups,
        showEmptySubgroups: route.showEmptySubgroups,
        layout: route.layout,
        metricKeys: [...visibleMetricKeys],
        sortActive,
        sortBy,
        sortDir: sort.sortDir,
        ...shownSort,
      },
    };
    setSavedViews((current) => [...current, view]);
    route.setActiveSavedViewId(view.id);
    toast.success(`Saved view “${name}”`);
  };
  const setArtifactListLayout = (nextLayout: ArtifactListLayout) =>
    change({
      layout: nextLayout,
      ...(nextLayout === "board" && groupBy === "none"
        ? { grouping: buildGrouping({ ...levels, groupBy: "status" }) }
        : {}),
    });

  return {
    activeSavedViewId: route.activeSavedViewId,
    routeRestored: remembered.isReady,
    collapsedGroups: route.collapsedGroups,
    setCollapsedGroups: route.setCollapsedGroups,
    addArtifactOpen,
    addFieldOpen,
    applySavedView,
    artifactColumnWidth,
    artifactColumnWidthFixed,
    boardCreationStatus,
    columnOrder,
    columnWidths,
    customFieldFilters: route.customFieldFilters,
    dateDimension,
    extensionFilters,
    favoriteArtifactIds,
    filterMenuOpen,
    filters,
    groupBy,
    groupOrder: route.groupOrder,
    inlineDraftContext,
    layout: route.layout,
    page,
    pageSize,
    rememberedView: remembered,
    resetView: remembered.reset,
    saveCurrentView,
    savedViews,
    secondaryGroupBy,
    secondaryGroupOrder: route.secondaryGroupOrder,
    selectedArtifactIds,
    selectionAnchorId,
    setActiveSavedViewId: route.setActiveSavedViewId,
    setAddArtifactOpen,
    setAddFieldOpen,
    setArtifactColumnWidth,
    setArtifactListLayout,
    setBoardCreationStatus,
    setColumnOrder,
    setColumnWidths,
    setCustomFieldFilters: route.setCustomFieldFilters,
    setExtensionFilters: route.setExtensionFilters,
    setFavoriteArtifactIds,
    setFilterMenuOpen,
    setFilters: route.setFilters,
    setGroupBy: route.setGroupBy,
    setGrouping: route.setGrouping,
    setGroupOrder: route.setGroupOrder,
    setInlineDraftContext,
    setLayout: route.setLayout,
    setPage,
    setPageSize,
    setSecondaryGroupBy: route.setSecondaryGroupBy,
    setSecondaryGroupOrder: route.setSecondaryGroupOrder,
    setSelectedArtifactIds,
    setShowEmptyGroups: route.setShowEmptyGroups,
    setShowEmptySubgroups: route.setShowEmptySubgroups,
    setSortActive: sort.setSortActive,
    setSortBy: sort.setSortBy,
    setSortDir: sort.setSortDir,
    setVisibleColumnIds,
    setVisibleMetricKeys,
    showEmptyGroups: route.showEmptyGroups,
    showEmptySubgroups: route.showEmptySubgroups,
    sortActive,
    sortBy,
    sortDir: sort.sortDir,
    visibleColumnIds,
    visibleMetricKeys,
  };
}

const NO_RETIRED_COLUMN_IDS: readonly string[] = [];
