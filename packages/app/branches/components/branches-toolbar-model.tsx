"use client";

import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import type { BranchListFacets } from "@repo/api/src/types/branch-list-contract";
import type { PriorityFilterValue } from "@repo/api/src/types/priority-filter";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { usePriorityOptions } from "@repo/app/shared/hooks/use-priority-options";
import { artifactStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { type ReactNode, useMemo } from "react";
import type { TimezoneMode } from "../../shared/lib/date-window-timezone-mode";
import type { DateRange } from "../../shared/lib/format-utils";
import type { BranchColumnId } from "../hooks/use-branch-view-state";
import {
  branchFilterFacetGroups,
  branchServerFacetGroups,
  legacyBranchFilterFacetGroups,
} from "../lib/branch-filter-adapter";
import {
  BranchFilterFacet,
  type BranchFilters,
  type BranchRow,
} from "../lib/branch-row";

export type BranchesToolbarProps = {
  filters: BranchFilters;
  onFiltersChange: (next: BranchFilters) => void;
  rows: BranchRow[];
  dateRange: DateRange;
  onDateRangeChange: (range: DateRange) => void;
  timezoneMode?: TimezoneMode;
  onTimezoneModeChange?: (mode: TimezoneMode) => void;
  visibleColumns: Set<string>;
  onToggleColumn: (id: BranchColumnId) => void;
  onResetView?: () => void;
  trailing?: ReactNode;
  approved?: boolean;
  hiddenSummaryCards?: ReadonlySet<string>;
  onToggleSummaryCard?: (cardId: string) => void;
  now?: number;
  facets?: BranchListFacets;
};

export type BranchesPriorityColumnOptIn = {
  includePriorityColumn?: boolean;
};

export type BranchesTagsColumnOptIn = {
  includeTagsColumn?: boolean;
};

export type BranchesProjectColumnOptIn = {
  includeProjectColumn?: boolean;
};

export function resolveBranchToolbarFacetGroups({
  approved,
  facets,
  filters,
  now,
  onFiltersChange,
  priorityFacetValues,
  rows,
}: Pick<
  BranchesToolbarProps,
  "approved" | "facets" | "filters" | "now" | "onFiltersChange" | "rows"
> & {
  priorityFacetValues: readonly PriorityFilterValue[];
}) {
  if (approved && facets) {
    return branchServerFacetGroups(
      facets,
      filters,
      onFiltersChange,
      priorityFacetValues
    );
  }
  if (approved) {
    return branchFilterFacetGroups(
      rows,
      filters,
      onFiltersChange,
      priorityFacetValues,
      now
    );
  }
  return legacyBranchFilterFacetGroups(rows, filters, onFiltersChange);
}

export function useBranchToolbarFacetGroups({
  includePriorityColumn = false,
  includeTagsColumn = false,
  ...props
}: Pick<
  BranchesToolbarProps,
  "approved" | "facets" | "filters" | "now" | "onFiltersChange" | "rows"
> &
  BranchesPriorityColumnOptIn &
  BranchesTagsColumnOptIn) {
  const priorityOrder = usePriorityOptions();

  const priorityFacetValues = useMemo<readonly PriorityFilterValue[]>(
    () => [...priorityOrder, PRIORITY_UNSET_VALUE],
    [priorityOrder]
  );
  const resolvedGroups = resolveBranchToolbarFacetGroups({
    ...props,
    priorityFacetValues,
  });
  const groupsWithPriorityOptIn = includePriorityColumn
    ? resolvedGroups
    : resolvedGroups.filter((group) => group.id !== BranchFilterFacet.Priority);
  const groups = includeTagsColumn
    ? groupsWithPriorityOptIn
    : groupsWithPriorityOptIn.filter(
        (group) => group.id !== BranchFilterFacet.Tags
      );

  return groups.map((group) => {
    if (group.kind === "range" || group.id !== BranchFilterFacet.Status) {
      return group;
    }
    return {
      ...group,
      options: group.options.map((option) => {
        const facet = artifactStatusFacet(
          ArtifactStatusVocabulary.Branch,
          option.id
        );
        const label = artifactStatusLabel(facet);
        return {
          ...option,
          content: (
            <UniversalArtifactStatus
              facet={facet}
              variant={ArtifactStatusVariant.FilterOption}
            />
          ),
          label,
          searchText: label,
        };
      }),
    };
  });
}
