"use client";

import { ActiveFiltersBar } from "@repo/design-system/components/ui/active-filters-bar";
import { Button } from "@repo/design-system/components/ui/button";
import { FilterPopover } from "@repo/design-system/components/ui/filter-popover";
import type { FilterMenuGroup } from "@repo/design-system/components/ui/table-filters";
import { cn } from "@repo/design-system/lib/utils";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import {
  buildFacetOnlyFiltersViewModel,
  NOOP_TABLE_FILTERS_CONTROLLER,
} from "../../../shared/lib/facet-filter";
import { toggleListValue } from "../../../shared/lib/toggle-list-value";
import {
  InboxArtifactType,
  inboxPeople,
  inboxProjects,
  NotificationCategory,
  NotificationType,
} from "./inbox-notifications-fixtures";
import {
  inboxArtifactTypeLabels,
  inboxLabels,
  notificationCategoryLabels,
  notificationTypeLabels,
} from "./inbox-notifications-labels";
import {
  EMPTY_INBOX_FILTERS,
  type InboxFilters,
  InboxPreset,
  isFacetFilterActive,
  isFilterActive,
} from "./inbox-notifications-model";

type ToggleKey = "unread" | "bookmarked" | "archived";

const stateToggles: readonly { key: ToggleKey; label: string }[] = [
  { key: "unread", label: inboxLabels.unread },
  { key: "bookmarked", label: inboxLabels.bookmarked },
  { key: "archived", label: inboxLabels.archived },
];

const presetToggles: readonly { preset: InboxPreset; label: string }[] = [
  { preset: InboxPreset.OwnedByMe, label: inboxLabels.ownedByMe },
  { preset: InboxPreset.DirectMentions, label: inboxLabels.directMentions },
];

export function InboxNotificationsToolbar({
  filters,
  onChange,
}: {
  filters: InboxFilters;
  onChange: Dispatch<SetStateAction<InboxFilters>>;
}) {
  const viewModel = buildFacetOnlyFiltersViewModel(
    facetGroups(filters, onChange)
  );
  const facetActive = viewModel.facetGroups?.some(
    (group) => group.kind !== "range" && group.selectedValues.length > 0
  );
  return (
    <div className="shrink-0 border-b">
      <div className="flex min-h-11 flex-wrap items-center gap-1.5 px-3 py-1.5">
        {stateToggles.map(({ key, label }) => (
          <ToggleFilter
            active={filters[key]}
            key={key}
            label={label}
            onClick={() => onChange({ ...filters, [key]: !filters[key] })}
          />
        ))}
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
        {presetToggles.map(({ preset, label }) => (
          <ToggleFilter
            active={filters.presets.includes(preset)}
            key={preset}
            label={label}
            onClick={() =>
              onChange({
                ...filters,
                presets: toggleListValue(filters.presets, preset),
              })
            }
          />
        ))}
        <span className="ml-auto">
          <FilterPopover
            controller={NOOP_TABLE_FILTERS_CONTROLLER}
            onClear={
              isFilterActive(filters)
                ? () => onChange(EMPTY_INBOX_FILTERS)
                : undefined
            }
            viewModel={viewModel}
          />
        </span>
      </div>
      {facetActive ? (
        <ActiveFiltersBar
          controller={NOOP_TABLE_FILTERS_CONTROLLER}
          showFilterControls={false}
          viewModel={viewModel}
        />
      ) : null}
    </div>
  );
}

export function inboxFilterSlots({
  filters,
  onChange,
}: {
  filters: InboxFilters;
  onChange: Dispatch<SetStateAction<InboxFilters>>;
}): FilterSlots {
  const viewModel = buildFacetOnlyFiltersViewModel(
    facetGroups(filters, onChange)
  );
  const facetActive = viewModel.facetGroups?.some(
    (group) => group.kind !== "range" && group.selectedValues.length > 0
  );
  return {
    filterPopover: (
      <FilterPopover
        controller={NOOP_TABLE_FILTERS_CONTROLLER}
        onClear={
          isFacetFilterActive(filters)
            ? () =>
                onChange((current) => ({
                  ...EMPTY_INBOX_FILTERS,
                  presets: current.presets,
                  bookmarked: current.bookmarked,
                  archived: current.archived,
                }))
            : undefined
        }
        viewModel={viewModel}
      />
    ),
    activeFilters: facetActive ? (
      <ActiveFiltersBar
        controller={NOOP_TABLE_FILTERS_CONTROLLER}
        showFilterControls={false}
        viewModel={viewModel}
      />
    ) : null,
  };
}

export type FilterSlots = {
  filterPopover: ReactNode;
  activeFilters: ReactNode;
};

function ToggleFilter({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      aria-pressed={active}
      className={cn(active && "border-primary/40 bg-primary/10")}
      onClick={onClick}
      size="sm"
      variant="outline"
    >
      {label}
    </Button>
  );
}

function facetGroups(
  filters: InboxFilters,
  onChange: Dispatch<SetStateAction<InboxFilters>>
): FilterMenuGroup[] {
  function toggle<T extends string>(
    allowed: readonly T[],
    read: (current: InboxFilters) => readonly T[],
    apply: (next: T[]) => Partial<InboxFilters>
  ) {
    return (value: string) => {
      const member = allowed.find((candidate) => candidate === value);
      if (member !== undefined) {
        onChange((current) => ({
          ...current,
          ...apply(toggleListValue(read(current), member)),
        }));
      }
    };
  }
  const personIds = inboxPeople.map((person) => person.id);
  const projectIds = inboxProjects.map((project) => project.id);
  return [
    {
      id: "category",
      label: inboxLabels.category,
      options: Object.values(NotificationCategory).map((category) => ({
        id: category,
        label: notificationCategoryLabels[category],
      })),
      selectedValues: filters.categories,
      onToggle: toggle(
        Object.values(NotificationCategory),
        (current) => current.categories,
        (categories) => ({ categories })
      ),
    },
    {
      id: "type",
      label: inboxLabels.type,
      options: Object.values(NotificationType).map((type) => ({
        id: type,
        label: notificationTypeLabels[type],
      })),
      selectedValues: filters.types,
      onToggle: toggle(
        Object.values(NotificationType),
        (current) => current.types,
        (types) => ({
          types,
        })
      ),
    },
    {
      id: "from",
      label: inboxLabels.from,
      options: inboxPeople.map((person) => ({
        id: person.id,
        label: person.name,
      })),
      selectedValues: filters.fromIds,
      onToggle: toggle(
        personIds,
        (current) => current.fromIds,
        (fromIds) => ({ fromIds })
      ),
    },
    {
      id: "project",
      label: inboxLabels.project,
      options: inboxProjects.map((project) => ({
        id: project.id,
        label: project.name,
      })),
      selectedValues: filters.projectIds,
      onToggle: toggle(
        projectIds,
        (current) => current.projectIds,
        (ids) => ({
          projectIds: ids,
        })
      ),
    },
    {
      id: "artifact-type",
      label: inboxLabels.artifactType,
      options: Object.values(InboxArtifactType).map((type) => ({
        id: type,
        label: inboxArtifactTypeLabels[type],
      })),
      selectedValues: filters.artifactTypes,
      onToggle: toggle(
        Object.values(InboxArtifactType),
        (current) => current.artifactTypes,
        (artifactTypes) => ({ artifactTypes })
      ),
    },
  ];
}
