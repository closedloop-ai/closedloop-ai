"use client";

import { ListSurfaceToolbar } from "@repo/app/shared/components/list-surface-toolbar";
import {
  buildColumnOptions,
  buildMetricOptions,
  buildToolbarSortGrouping,
  toggleSetValue,
} from "@repo/app/shared/components/table-toolbar-controls";
import { Button } from "@repo/design-system/components/ui/button";
import { RangeSubmenu } from "@repo/design-system/components/ui/filter-range-submenu";
import type { GridTableListSurfaceMode } from "@repo/design-system/components/ui/grid-table-list-surface";
import { TableResetViewMenuItem } from "@repo/design-system/components/ui/table-options-menu-v2";
import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useFoldWhenCrowded } from "../../../../hooks/use-fold-when-crowded";
import { ARTIFACT_DATE_RANGE_OPTIONS } from "./artifact-date-dimension";
import {
  ARTIFACT_CUSTOM_FIELD_CAPABILITIES,
  ArtifactSavedViewsMenu,
} from "./artifact-list-control-adapters";
import type { ArtifactListHostRendering } from "./artifact-list-shell-content";
import type { useGenericArtifactListController } from "./artifact-list-shell-controller";

type ArtifactListShellController = ReturnType<
  typeof useGenericArtifactListController
> & { host?: ArtifactListHostRendering };

/**
 * ISS-13007: the Documents / Issues / project-detail list toolbar, handed to
 * the one shared list toolbar. This maps the
 * artifact controller onto that toolbar's fields and callbacks; it owns no
 * layout of its own.
 */
export function ArtifactListSharedToolbar({
  controller,
  foldWhenCrowded = false,
  leading,
  toolbarAddField = true,
}: Readonly<{
  controller: ArtifactListShellController;

  foldWhenCrowded?: boolean;

  leading?: ReactNode;

  toolbarAddField?: boolean;
}>) {
  const fold = useFoldWhenCrowded<HTMLDivElement>(foldWhenCrowded);
  const {
    activeSavedViewId,
    applySavedView,
    configuredColumns,
    customFields,
    dateDimension,
    dateFilterLabel,
    filterController,
    filterMenuOpen,
    filterViewModel,
    filtersActive,
    groupBy,
    groupOrder,
    layout,
    resetView,
    saveCurrentView,
    savedViews,
    secondaryGroupBy,
    secondaryGroupOrder,
    setAddArtifactOpen,
    setAddFieldOpen,
    setArtifactListLayout,
    setCustomFieldFilters,
    setExtensionFilters,
    setFilterMenuOpen,
    setGrouping,
    setPage,
    setSortActive,
    setSortBy,
    setSortDir,
    setVisibleColumnIds,
    setVisibleMetricKeys,
    showAddArtifactButton,
    showAddFieldButton,
    showEmptyGroups,
    showEmptySubgroups,
    sortActive,
    sortBy,
    sortDir,
    summaryMetricDefinitions,
    variant,
    visibleColumnIds,
    visibleMetricKeys,
  } = controller;
  const renderRangeSubmenu = (
    group: Parameters<typeof RangeSubmenu>[0]["group"],
    clearLabel: string
  ) => <RangeSubmenu clearLabel={clearLabel} group={group} />;
  const toolbar = (
    <ListSurfaceToolbar
      columns={buildColumnOptions(configuredColumns, customFields)}
      dateRange={dateDimension.present ? dateDimension.range : undefined}
      dateRangeLabel={dateFilterLabel}
      dateRangeOptions={ARTIFACT_DATE_RANGE_OPTIONS}
      filterController={filterController}
      filterMenu={{
        onOpenChange: setFilterMenuOpen,
        open: filterMenuOpen,
        renderRangeSubmenu,
      }}
      filtersActive={filtersActive}
      filterViewModel={filterViewModel}
      framed
      layoutToggle={
        variant === "page"
          ? { onChange: setArtifactListLayout, value: layout }
          : undefined
      }
      leadingTrailing={leading}
      metrics={buildMetricOptions(summaryMetricDefinitions)}
      mode={foldWhenCrowded ? foldMode(fold.folded) : undefined}
      onAddField={
        showAddFieldButton && toolbarAddField
          ? () => setAddFieldOpen(true)
          : undefined
      }
      onClearFilters={() => {
        filterController.clearAllFilters();
        setCustomFieldFilters({});
        setExtensionFilters({});
      }}
      onDateRangeChange={
        dateDimension.present
          ? (value) => {
              dateDimension.setRange(value);
              setPage(0);
            }
          : undefined
      }
      onToggleColumn={(key) => toggleSetValue(setVisibleColumnIds, key)}
      onToggleMetric={(key) => toggleSetValue(setVisibleMetricKeys, key)}
      optionsTrailing={<TableResetViewMenuItem onSelect={resetView} />}
      savedViews={
        <ArtifactSavedViewsMenu
          activeViewId={activeSavedViewId}
          onApply={applySavedView}
          onSave={saveCurrentView}
          views={savedViews}
        />
      }
      sortGrouping={buildToolbarSortGrouping({
        columns: configuredColumns,
        customFieldCapabilities: ARTIFACT_CUSTOM_FIELD_CAPABILITIES,
        customFields,
        groupBy,
        groupOrder,
        onClearSort: () => {
          setSortActive(false);
          setSortBy("name");
          setSortDir("asc");
        },
        onSort: (column, direction) => {
          setSortActive(true);
          setSortBy(column);
          setSortDir(direction);
        },
        onGroupingChange: setGrouping,
        secondaryGroupBy,
        secondaryGroupOrder,
        showEmptyGroups,
        showEmptySubgroups,
        sortActive,
        sortBy,
        sortDirection: sortDir,
      })}
      trailing={
        showAddArtifactButton ? (
          <Button onClick={() => setAddArtifactOpen(true)} size="sm">
            <PlusIcon />
            Add artifact
          </Button>
        ) : null
      }
      visibleColumnIds={visibleColumnIds}
      visibleMetricKeys={visibleMetricKeys}
    />
  );
  return foldWhenCrowded ? <div ref={fold.ref}>{toolbar}</div> : toolbar;
}

function foldMode(folded: boolean): GridTableListSurfaceMode {
  return folded ? "compact" : "expanded";
}
