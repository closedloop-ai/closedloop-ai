import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { DOCUMENT_LIST_DEFAULT_RECENCY_DAYS } from "@repo/api/src/types/document";
import type { TableFilters } from "@repo/app/documents/hooks/use-table-filters";
import { isArtifactStatus } from "@repo/app/documents/lib/artifact-status-facet-value";
import { tableFilterDateWindow } from "@repo/app/documents/lib/table-filter-date-window";
import type { AssignedTreeFacets } from "@repo/app/projects/hooks/use-assigned-artifact-tree";

const MS_PER_DAY = 86_400_000;

export function assignedTreeFacetParams(
  filters: TableFilters,
  isRecencyWindowActive: boolean,
  now: Date
): AssignedTreeFacets {
  const facets: AssignedTreeFacets = {};

  const statuses = filters.statuses.filter(isArtifactStatus);
  if (statuses.length > 0) {
    facets.status = statuses;
  }

  if (filters.priorities.length > 0) {
    facets.priority = filters.priorities;
  }

  if (filters.tagIds.length > 0) {
    facets.tagId = filters.tagIds;
  }

  if (filters.favoritesOnly) {
    facets.favoritesOnly = true;
  }
  if (filters.hideCompletedItems) {
    facets.hideCompletedItems = true;
  }

  const dateWindow =
    tableFilterDateWindow(filters, now) ??
    resolveRecencyDateWindow(isRecencyWindowActive, now);
  if (dateWindow) {
    facets.dateField = dateWindow.field;
    facets.dateFrom = dateWindow.from;
    facets.dateTo = dateWindow.to;
  }

  return facets;
}

function resolveRecencyDateWindow(
  isRecencyWindowActive: boolean,
  now: Date
): { field: ArtifactDateField; from: Date; to: Date } | null {
  if (!isRecencyWindowActive) {
    return null;
  }
  return {
    field: ArtifactDateField.UpdatedAt,
    from: new Date(
      now.getTime() - DOCUMENT_LIST_DEFAULT_RECENCY_DAYS * MS_PER_DAY
    ),
    to: now,
  };
}
