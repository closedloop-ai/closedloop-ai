"use client";

import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type {
  TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { useSortParams } from "../../../../hooks/use-sort-params";
import {
  distinctGrouping,
  groupingLevelSetters,
  groupingLevels,
} from "../../../../remembered-view/grouping-levels";
import type { RememberedValues } from "../../../../remembered-view/remembered-view-field";
import { useRememberedSetter } from "../../../../remembered-view/use-remembered-setter";
import { withOwnerSubgroupResting } from "./artifact-list-grouping";
import type { ArtifactFilters } from "./artifact-list-model";
import {
  ARTIFACT_LIST_SHELL_SORT_LINK_ALIASES,
  type ArtifactListRememberedFields,
} from "./artifact-list-remembered-view";
import type { ArtifactListFilters } from "./artifact-list-route-state";

type Values = RememberedValues<ArtifactListRememberedFields>;
type Change = (changes: Partial<Values>) => void;

export function useArtifactListRouteOptions({
  change,
  hideCompletedByDefault,
  tableQuickFilters,
  value,
}: {
  change: Change;
  hideCompletedByDefault: boolean;
  tableQuickFilters: boolean;
  value: Values;
}) {
  const hideCompleted = value.hideCompleted ?? hideCompletedByDefault;
  const filters: ArtifactFilters = useMemo(
    () =>
      tableQuickFilters ? { ...value.filters, hideCompleted } : value.filters,
    [hideCompleted, tableQuickFilters, value.filters]
  );
  const setStoredGrouping = useChange(value.grouping, "grouping", change);
  const pick = useRef<{
    order: TableGroupOrder;
    viewId: string | null | undefined;
  } | null>(null);
  const lastWritten = useRef<TableGroupingState | null>(null);
  const activeViewId = useRef(value.activeSavedViewId);
  activeViewId.current = value.activeSavedViewId;
  const setGrouping: Dispatch<SetStateAction<TableGroupingState>> = useCallback(
    (update) =>
      setStoredGrouping((current) => {
        const next = resolve(update, current);
        if (
          next.secondary.fieldId === null ||
          lastWritten.current === null ||
          !sameGrouping(current, lastWritten.current) ||
          pick.current?.viewId !== activeViewId.current
        ) {
          pick.current = null;
        }
        if (
          next.secondary.fieldId !== null &&
          isSecondaryOrderPick(current, next)
        ) {
          pick.current = {
            order: next.secondary.order,
            viewId: activeViewId.current,
          };
        }
        const written = withOwnerSubgroupResting(
          current,
          next,
          pick.current?.order === current.secondary.order
        );
        lastWritten.current = written;
        return written;
      }),
    [setStoredGrouping]
  );
  return {
    activeSavedViewId: value.activeSavedViewId,
    collapsedGroups: value.collapsedGroups,
    customFieldFilters: value.customFieldFilters,
    extensionFilters: value.extensionFilters,
    filters,
    layout: value.layout,
    ...groupingLevels(distinctGrouping(value.grouping)),
    ...useMemo(() => groupingLevelSetters(setGrouping), [setGrouping]),
    setActiveSavedViewId: useChange(
      value.activeSavedViewId,
      "activeSavedViewId",
      change
    ),
    setCollapsedGroups: useChange(
      value.collapsedGroups,
      "collapsedGroups",
      change
    ),
    setCustomFieldFilters: useChange(
      value.customFieldFilters,
      "customFieldFilters",
      change
    ),
    setExtensionFilters: useChange(
      value.extensionFilters,
      "extensionFilters",
      change
    ),
    setGrouping,
    setFilters: useRememberedSetter(
      filters,
      useCallback(
        (next: ArtifactFilters) =>
          change({
            filters: rememberedFilters(next),
            ...(tableQuickFilters && next.hideCompleted !== undefined
              ? { hideCompleted: next.hideCompleted }
              : {}),
          }),
        [change, tableQuickFilters]
      )
    ),
    setLayout: useChange(value.layout, "layout", change),
  };
}

export function useArtifactListShellSort({
  allowedSortColumnIds,
  ownsSort,
  rememberedKey,
  retiredColumnIds,
  route,
}: {
  allowedSortColumnIds: readonly string[] | undefined;
  ownsSort: boolean;
  rememberedKey: string | null | undefined;
  retiredColumnIds: readonly string[];
  route: string | undefined;
}) {
  const retiredKey = retiredColumnIds.join(ID_SEPARATOR);
  const allowedKey = allowedSortColumnIds?.join(ID_SEPARATOR);
  const sortable = useMemo(() => {
    const retired = new Set(retiredKey.split(ID_SEPARATOR));
    const allowed =
      allowedKey === undefined ? null : new Set(allowedKey.split(ID_SEPARATOR));
    return (column: string) =>
      !retired.has(column) && (allowed === null || allowed.has(column));
  }, [allowedKey, retiredKey]);
  const sort = useSortParams<string>({
    defaultColumn: null,
    defaultDirection: "asc",
    linkAliases: ARTIFACT_LIST_SHELL_SORT_LINK_ALIASES,
    mirrorUrl: ownsSort,
    rememberedKey:
      ownsSort && rememberedKey ? `${rememberedKey}${SORT_KEY_SUFFIX}` : null,
    route,
    validColumns: sortable,
  });
  const shown = {
    sortActive: sort.sortBy !== null,
    sortBy: sort.sortBy ?? DEFAULT_SORT_COLUMN,
    sortDir: sort.sortDir,
  };
  const latest = useRef(shown);
  latest.current = shown;
  const { clearSort, setSort } = sort;
  const commit = useCallback(
    (patch: Partial<typeof shown>) => {
      const next = { ...latest.current, ...patch };
      latest.current = next;
      if (next.sortActive) {
        setSort(next.sortBy, next.sortDir);
      } else {
        clearSort();
      }
    },
    [clearSort, setSort]
  );
  return {
    ...shown,
    setSortActive: useCallback<Dispatch<SetStateAction<boolean>>>(
      (update) =>
        commit({ sortActive: resolve(update, latest.current.sortActive) }),
      [commit]
    ),
    setSortBy: useCallback<Dispatch<SetStateAction<string>>>(
      (update) => commit({ sortBy: resolve(update, latest.current.sortBy) }),
      [commit]
    ),
    setSortDir: useCallback<Dispatch<SetStateAction<SortDirection>>>(
      (update) => commit({ sortDir: resolve(update, latest.current.sortDir) }),
      [commit]
    ),
  };
}

const DEFAULT_SORT_COLUMN = "name";
const SORT_KEY_SUFFIX = ":sort";
const ID_SEPARATOR = "\u0000";

function useChange<K extends keyof ArtifactListRememberedFields & string>(
  current: Values[K],
  field: K,
  change: Change
): Dispatch<SetStateAction<Values[K]>> {
  return useRememberedSetter(
    current,
    useCallback(
      (next: Values[K]) => change({ [field]: next } as Partial<Values>),
      [change, field]
    )
  );
}

function resolve<T>(update: SetStateAction<T>, current: T): T {
  return typeof update === "function"
    ? (update as (previous: T) => T)(current)
    : update;
}

function rememberedFilters(filters: ArtifactFilters): ArtifactListFilters {
  return {
    favoritesOnly: filters.favoritesOnly,
    kinds: filters.kinds,
    mineOnly: filters.mineOnly,
    owners: filters.owners,
    statuses: filters.statuses,
    tags: filters.tags,
    updatedPreset: filters.updatedPreset,
  };
}

function isSecondaryOrderPick(
  current: TableGroupingState,
  next: TableGroupingState
): boolean {
  return (
    next.secondary.order !== current.secondary.order &&
    sameGrouping(current, {
      ...next,
      secondary: { ...next.secondary, order: current.secondary.order },
    })
  );
}

function sameGrouping(
  left: TableGroupingState,
  right: TableGroupingState
): boolean {
  return (
    left.primary.fieldId === right.primary.fieldId &&
    left.primary.order === right.primary.order &&
    left.primary.showEmptyGroups === right.primary.showEmptyGroups &&
    left.secondary.fieldId === right.secondary.fieldId &&
    left.secondary.order === right.secondary.order &&
    left.secondary.showEmptyGroups === right.secondary.showEmptyGroups
  );
}
