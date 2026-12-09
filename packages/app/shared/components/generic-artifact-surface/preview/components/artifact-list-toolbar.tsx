"use client";

import { ActiveFiltersBar } from "@repo/design-system/components/ui/active-filters-bar";
import { Button } from "@repo/design-system/components/ui/button";
import { FilterPopover } from "@repo/design-system/components/ui/filter-popover";
import { RangeSubmenu } from "@repo/design-system/components/ui/filter-range-submenu";
import { TableResetViewMenuItem } from "@repo/design-system/components/ui/table-options-menu-v2";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { Columns3Icon, ListIcon, PlusIcon } from "lucide-react";
import {
  ArtifactGroupMenu,
  ArtifactOptionsMenu,
  ArtifactSavedViewsMenu,
  ArtifactSortMenu,
  ArtifactViewMenu,
} from "./artifact-list-control-adapters";
import { DATE_RANGES } from "./artifact-list-model";
import type { ArtifactListHostRendering } from "./artifact-list-shell-content";
import type { useGenericArtifactListController } from "./artifact-list-shell-controller";

type ArtifactListShellController = ReturnType<
  typeof useGenericArtifactListController
> & { host?: ArtifactListHostRendering };

export function ArtifactListToolbar({
  controller,
}: Readonly<{ controller: ArtifactListShellController }>) {
  const {
    activeSavedViewId,
    applySavedView,
    customFields,
    configuredColumns,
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
    setGroupBy,
    setGrouping,
    setGroupOrder,
    setPage,
    setSecondaryGroupBy,
    setSecondaryGroupOrder,
    setShowEmptyGroups,
    setShowEmptySubgroups,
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
  if (controller.host?.renderSharedToolbar) {
    return controller.host.renderSharedToolbar(controller);
  }
  return (
    <div className="border-b px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        {dateDimension.present ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <ToggleGroup
                aria-label={dateFilterLabel}
                onValueChange={(value) => {
                  if (value) {
                    dateDimension.setRange(value);
                    setPage(0);
                  }
                }}
                type="single"
                value={dateDimension.range}
                variant="outline"
              >
                {DATE_RANGES.map((range) => (
                  <ToggleGroupItem
                    aria-label={range.label}
                    className="px-2.5 data-[variant=outline]:h-[26px]"
                    key={range.value}
                    value={range.value}
                  >
                    {range.value === "all" ? "All" : range.value}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </TooltipTrigger>
            <TooltipContent>{dateFilterLabel}</TooltipContent>
          </Tooltip>
        ) : null}
        <FilterPopover
          controller={filterController}
          onClear={() => {
            filterController.clearAllFilters();
            setCustomFieldFilters({});
            setExtensionFilters({});
          }}
          onOpenChange={setFilterMenuOpen}
          open={filterMenuOpen}
          renderRangeSubmenu={(group, clearLabel) => (
            <RangeSubmenu clearLabel={clearLabel} group={group} />
          )}
          viewModel={filterViewModel}
        />
        <div className="ml-auto hidden flex-wrap items-center justify-end gap-2 md:flex">
          {variant === "page" ? (
            <ToggleGroup
              aria-label="Artifact layout"
              onValueChange={(value) => {
                if (value === "list" || value === "board") {
                  setArtifactListLayout(value);
                }
              }}
              type="single"
              value={layout}
              variant="outline"
            >
              <ToggleGroupItem
                aria-label="List view"
                className="px-2 data-[variant=outline]:h-[26px]"
                value="list"
              >
                <ListIcon />
                List
              </ToggleGroupItem>
              <ToggleGroupItem
                aria-label="Board view"
                className="px-2 data-[variant=outline]:h-[26px]"
                value="board"
              >
                <Columns3Icon />
                Board
              </ToggleGroupItem>
            </ToggleGroup>
          ) : null}
          <ArtifactSortMenu
            active={sortActive}
            columns={configuredColumns}
            customFields={customFields}
            onClear={() => {
              setSortActive(false);
              setSortBy("name");
              setSortDir("asc");
            }}
            onSort={(column, direction) => {
              setSortActive(true);
              setSortBy(column);
              setSortDir(direction);
            }}
            sortBy={sortBy}
            sortDirection={sortDir}
          />
          <ArtifactGroupMenu
            columns={configuredColumns}
            customFields={customFields}
            groupBy={groupBy}
            groupOrder={groupOrder}
            onGroupingChange={setGrouping}
            secondaryGroupBy={secondaryGroupBy}
            secondaryGroupOrder={secondaryGroupOrder}
            setGroupBy={setGroupBy}
            setGroupOrder={setGroupOrder}
            setSecondaryGroupBy={setSecondaryGroupBy}
            setSecondaryGroupOrder={setSecondaryGroupOrder}
            setShowEmptyGroups={setShowEmptyGroups}
            setShowEmptySubgroups={setShowEmptySubgroups}
            showEmptyGroups={showEmptyGroups}
            showEmptySubgroups={showEmptySubgroups}
          />
          <ArtifactOptionsMenu
            columnIds={visibleColumnIds}
            columns={configuredColumns}
            customFields={customFields}
            metricDefinitions={summaryMetricDefinitions}
            metricKeys={visibleMetricKeys}
            setColumnIds={setVisibleColumnIds}
            setMetricKeys={setVisibleMetricKeys}
            trailing={<TableResetViewMenuItem onSelect={resetView} />}
          />
          <ArtifactSavedViewsMenu
            activeViewId={activeSavedViewId}
            onApply={applySavedView}
            onSave={saveCurrentView}
            views={savedViews}
          />
          {showAddFieldButton ? (
            <Button
              onClick={() => setAddFieldOpen(true)}
              size="sm"
              variant="outline"
            >
              <PlusIcon />
              Add field
            </Button>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 md:hidden">
          {variant === "page" ? (
            <ToggleGroup
              aria-label="Artifact layout"
              className="shrink-0"
              onValueChange={(value) => {
                if (value === "list" || value === "board") {
                  setArtifactListLayout(value);
                }
              }}
              type="single"
              value={layout}
              variant="outline"
            >
              <ToggleGroupItem aria-label="List view" value="list">
                <ListIcon />
              </ToggleGroupItem>
              <ToggleGroupItem aria-label="Board view" value="board">
                <Columns3Icon />
              </ToggleGroupItem>
            </ToggleGroup>
          ) : null}
          <ArtifactSavedViewsMenu
            activeViewId={activeSavedViewId}
            onApply={applySavedView}
            onSave={saveCurrentView}
            views={savedViews}
          />
          <ArtifactViewMenu
            columnIds={visibleColumnIds}
            columns={configuredColumns}
            customFields={customFields}
            groupBy={groupBy}
            metricDefinitions={summaryMetricDefinitions}
            metricKeys={visibleMetricKeys}
            onAddField={() => setAddFieldOpen(true)}
            onClearSort={() => {
              setSortActive(false);
              setSortBy("name");
              setSortDir("asc");
            }}
            onSort={(column) => {
              setSortActive(true);
              setSortBy(column);
              setSortDir("asc");
            }}
            secondaryGroupBy={secondaryGroupBy}
            setColumnIds={setVisibleColumnIds}
            setGroupBy={setGroupBy}
            setMetricKeys={setVisibleMetricKeys}
            setSecondaryGroupBy={setSecondaryGroupBy}
            showAddFieldButton={showAddFieldButton}
            sortBy={sortActive ? sortBy : "none"}
            trailing={<TableResetViewMenuItem onSelect={resetView} />}
          />
        </div>
        {showAddArtifactButton ? (
          <Button onClick={() => setAddArtifactOpen(true)} size="sm">
            <PlusIcon />
            Add artifact
          </Button>
        ) : null}
      </div>
      {filtersActive ? (
        <div className="-mx-4 pt-2">
          <ActiveFiltersBar
            controller={filterController}
            renderRangeSubmenu={(group, clearLabel) => (
              <RangeSubmenu clearLabel={clearLabel} group={group} />
            )}
            viewModel={filterViewModel}
          />
        </div>
      ) : null}
    </div>
  );
}
