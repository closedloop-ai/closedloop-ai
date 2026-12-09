"use client";

import { useMemo } from "react";
import type {
  ArtifactListLayout,
  CustomFieldFilter,
} from "./artifact-list-model";

export function useRetiredColumnMask({
  retiredColumnIds,
  allowedExtensionFilterIds,
  allowedVisibleColumnIds,
  allowedSortColumnIds,
  allowedGroupColumnIds,
  defaultGroupBy,
  layout,
  groupBy,
  secondaryGroupBy,
  sortActive,
  sortBy,
  extensionFilters,
  visibleColumnIds,
}: {
  retiredColumnIds: readonly string[];
  allowedExtensionFilterIds?: readonly string[];
  allowedVisibleColumnIds?: readonly string[];
  allowedSortColumnIds?: readonly string[];
  allowedGroupColumnIds?: readonly string[];
  defaultGroupBy: string;
  layout: ArtifactListLayout;
  groupBy: string;
  secondaryGroupBy: string;
  sortActive: boolean;
  sortBy: string;
  extensionFilters: Record<string, CustomFieldFilter>;
  visibleColumnIds: Set<string>;
}) {
  const retiredKey = retiredColumnIds.join("\u0000");
  const retired = useMemo(
    () => new Set(retiredKey === "" ? [] : retiredKey.split("\u0000")),
    [retiredKey]
  );
  const allowedExtensionKey = allowedExtensionFilterIds?.join("\u0000");
  const allowedVisibleKey = allowedVisibleColumnIds?.join("\u0000");
  const allowedSortKey = allowedSortColumnIds?.join("\u0000");
  const allowedGroupKey = allowedGroupColumnIds?.join("\u0000");
  const allowedSorts = useMemo(
    () =>
      allowedSortKey === undefined
        ? null
        : new Set(allowedSortKey.split("\u0000")),
    [allowedSortKey]
  );
  const allowedGroups = useMemo(
    () =>
      allowedGroupKey === undefined
        ? null
        : new Set(allowedGroupKey.split("\u0000")),
    [allowedGroupKey]
  );
  const allowedExtensions = useMemo(
    () =>
      allowedExtensionKey === undefined
        ? null
        : new Set(
            allowedExtensionKey === ""
              ? []
              : allowedExtensionKey.split("\u0000")
          ),
    [allowedExtensionKey]
  );
  const allowedVisible = useMemo(
    () =>
      allowedVisibleKey === undefined
        ? null
        : new Set(
            allowedVisibleKey === "" ? [] : allowedVisibleKey.split("\u0000")
          ),
    [allowedVisibleKey]
  );
  const maskedExtensionFilters = useMemo(
    () =>
      Object.keys(extensionFilters).some(
        (id) =>
          retired.has(id) || (allowedExtensions && !allowedExtensions.has(id))
      )
        ? Object.fromEntries(
            Object.entries(extensionFilters).filter(
              ([id]) =>
                !retired.has(id) &&
                (!allowedExtensions || allowedExtensions.has(id))
            )
          )
        : extensionFilters,
    [extensionFilters, retired, allowedExtensions]
  );
  const maskedVisibleColumnIds = useMemo(
    () =>
      [...visibleColumnIds].some(
        (id) => retired.has(id) || (allowedVisible && !allowedVisible.has(id))
      )
        ? new Set(
            [...visibleColumnIds].filter(
              (id) =>
                !retired.has(id) && (!allowedVisible || allowedVisible.has(id))
            )
          )
        : visibleColumnIds,
    [visibleColumnIds, retired, allowedVisible]
  );
  const sortRetired =
    retired.has(sortBy) || (allowedSorts !== null && !allowedSorts.has(sortBy));
  const maskedGroupBy =
    retired.has(groupBy) ||
    (allowedGroups !== null && !allowedGroups.has(groupBy))
      ? retiredGroupFallback(layout, defaultGroupBy)
      : groupBy;
  return {
    groupBy: maskedGroupBy,
    secondaryGroupBy:
      maskedGroupBy === "none" ||
      retired.has(secondaryGroupBy) ||
      (allowedGroups !== null && !allowedGroups.has(secondaryGroupBy))
        ? "none"
        : secondaryGroupBy,
    sortActive: sortActive && !sortRetired,
    sortBy: sortRetired ? DEFAULT_SORT_COLUMN : sortBy,
    extensionFilters: maskedExtensionFilters,
    visibleColumnIds: maskedVisibleColumnIds,
  };
}

const DEFAULT_SORT_COLUMN = "name";

function retiredGroupFallback(
  layout: ArtifactListLayout,
  defaultGroupBy: string
): string {
  return layout === "board" ? "status" : defaultGroupBy;
}
