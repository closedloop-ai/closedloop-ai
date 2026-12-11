"use client";

import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type {
  FilterMenuGroup,
  TableFiltersController,
  TableFiltersViewModel,
} from "@repo/design-system/components/ui/table-filters";
import { useMemo } from "react";
import { NOOP_TABLE_FILTERS_CONTROLLER } from "../../../shared/lib/facet-filter";
import {
  foldOwnerScopeIntoFacetGroups,
  foldSessionSearchIntoFacetGroups,
} from "../../lib/session-active-filter-chips";
import {
  type SessionFacetFilters,
  useSessionFilterFacetGroups,
  withoutOwnerFacetValue,
} from "../../lib/session-filter-adapter";
import {
  type buildSessionsCustomFieldColumns,
  hasActiveSessionsCustomFieldFilters,
  representableCustomFieldFilters,
} from "./sessions-list-custom-fields";
import { applyFacetToggle, reconcileFacetChange } from "./sessions-list-facets";
import { renderSessionsHeaderFilterContent } from "./sessions-list-surface-filter-content";
import {
  isSessionsListNarrowedOnlyByWindow,
  resolveSessionsCustomFieldFacetGroups,
  resolveSessionsCustomFieldFilterHandlers,
  resolveSessionsFiltersActive,
  resolveSessionsNonWindowFiltersActive,
} from "./sessions-list-surface-model";
import { collectOwners, collectStatuses } from "./sessions-list-surface-rows";
import type { SessionsListSurfaceV2Props } from "./sessions-list-surface-v2-props";
import type {
  SessionsListViewPatch,
  SessionsListViewState,
} from "./sessions-list-view-state";

export function useSessionsListFilterModel({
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
}: {
  clearAllFilters: () => void;
  customFieldColumns: ReturnType<typeof buildSessionsCustomFieldColumns>;
  customFieldFilters: NonNullable<SessionsListViewState["customFieldFilters"]>;
  customFields: SessionsListSurfaceV2Props["customFields"];
  dateRange: SessionsListViewState["dateRange"];
  facets: SessionsListViewState["facets"];
  hasSessionsOutsideWindow: SessionsListSurfaceV2Props["hasSessionsOutsideWindow"];
  includeProjectFilter: boolean;
  isServerDriven: boolean;
  resolveOwnerName: SessionsListSurfaceV2Props["resolveOwnerName"];
  resolveProjectName: SessionsListSurfaceV2Props["resolveProjectName"];
  rows: readonly SessionTableRow[];
  scopeUserId: SessionsListViewState["scopeUserId"];
  searchTerm: string;
  sorted: readonly SessionTableRow[];
  updateView: (patch: SessionsListViewPatch) => void;
  usage: SessionsListSurfaceV2Props["usage"];
}) {
  const statusOptions = useMemo(() => collectStatuses(rows), [rows]);
  const ownerOptions = useMemo(() => collectOwners(rows), [rows]);
  const toggleFacetValueFor = (key: "statuses" | "userIds", value: string) =>
    updateView((current) => ({
      facets: {
        ...current.facets,
        [key]: applyFacetToggle(current.facets[key], facets[key], value),
      },
      page: 0,
    }));
  const toggleStatusFilter = (value: string) =>
    toggleFacetValueFor("statuses", value);
  const clearSearch = () => updateView({ page: 0, search: "" });
  const removeOwnerScope = (userId: string) =>
    updateView((current) => ({
      facets: withoutOwnerFacetValue(current.facets, userId),
      page: 0,
      scopeUserId: null,
    }));
  const filterController: TableFiltersController = {
    ...NOOP_TABLE_FILTERS_CONTROLLER,
    clearAllFilters,
  };
  const serverFacetGroups = useSessionFilterFacetGroups(
    facets,
    (next: SessionFacetFilters) =>
      updateView((current) => ({
        facets: reconcileFacetChange(facets, next)(current.facets),
        page: 0,
      })),
    usage,
    {
      includeChangePrFilters: true,
      includeProjectFilter,
      resolveOwnerName,
      resolveProjectName,
      ...(isServerDriven ? {} : { statusOptions }),
    }
  );
  const presentedStatusOptions =
    serverFacetGroups.find((group) => group.id === "status")?.options ??
    statusOptions;
  const {
    onRangeChange: changeCustomFieldRange,
    onToggle: toggleCustomFieldFilter,
  } = resolveSessionsCustomFieldFilterHandlers(updateView, customFieldFilters);
  const clientFacetGroups = [
    {
      id: "status",
      label: "Status",
      options: presentedStatusOptions,
      selectedValues: [...facets.statuses],
      onToggle: toggleStatusFilter,
    },
    {
      id: "owner",
      label: "Owner",
      options: ownerOptions,
      selectedValues: [...facets.userIds],
      onToggle: (value: string) => toggleFacetValueFor("userIds", value),
    },
    ...resolveSessionsCustomFieldFacetGroups(
      customFields,
      customFieldFilters,
      toggleCustomFieldFilter,
      changeCustomFieldRange
    ),
  ];
  const withOwnerScope = (groups: FilterMenuGroup[]) =>
    scopeUserId === null
      ? groups
      : foldOwnerScopeIntoFacetGroups(
          groups,
          scopeUserId,
          () => removeOwnerScope(scopeUserId),
          resolveOwnerName
        );
  const withScopeChips = (groups: FilterMenuGroup[]) =>
    foldSessionSearchIntoFacetGroups(
      withOwnerScope(groups),
      searchTerm,
      clearSearch
    );
  const filterViewModel: TableFiltersViewModel = {
    teamMembers: [],
    statusOptions: [],
    priorityOptions: [],
    hideQuickToggles: true,
    facetGroups: withScopeChips(
      isServerDriven ? serverFacetGroups : clientFacetGroups
    ),
  };
  const getHeaderFilterContent = (columnId: string) =>
    renderSessionsHeaderFilterContent(filterViewModel, columnId);
  const activeFiltersViewModel: TableFiltersViewModel = isServerDriven
    ? {
        ...filterViewModel,
        facetGroups: withScopeChips(serverFacetGroups),
      }
    : filterViewModel;
  const customFieldFiltersActive = hasActiveSessionsCustomFieldFilters(
    representableCustomFieldFilters(customFieldFilters, customFieldColumns)
  );
  const nonWindowFilters = {
    facets,
    isServerDriven,
    scopeUserId,
    search: searchTerm,
  };
  const filtersActive =
    resolveSessionsFiltersActive({
      customWindowActive: false,
      dateRange,
      ...nonWindowFilters,
    }) || customFieldFiltersActive;
  const clientRowsNarrowedAway = rows.length > 0 && sorted.length === 0;
  const showAllTimeOffered =
    isSessionsListNarrowedOnlyByWindow({
      customWindowActive: false,
      dateRange,
      otherFiltersActive:
        customFieldFiltersActive ||
        resolveSessionsNonWindowFiltersActive(nonWindowFilters),
    }) &&
    (isServerDriven
      ? hasSessionsOutsideWindow === true
      : clientRowsNarrowedAway);

  const listNarrowed =
    filtersActive ||
    showAllTimeOffered ||
    (!isServerDriven && clientRowsNarrowedAway);

  return {
    activeFiltersViewModel,
    filterController,
    filterViewModel,
    filtersActive,
    getHeaderFilterContent,
    listNarrowed,
    showAllTimeOffered,
  };
}
