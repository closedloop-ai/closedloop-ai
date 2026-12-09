import {
  GROUP_BY_REMEMBERED_VIEW,
  useGroupBy,
} from "@repo/app/documents/hooks/use-group-by";
import {
  TABLE_FILTERS_REMEMBERED_VIEW,
  type TableFilters,
  useTableFilters,
} from "@repo/app/documents/hooks/use-table-filters";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  rosterCoverage,
  rosterMember,
} from "@repo/app/shared/remembered-view/facet-list-field";
import type { RememberedUniverses } from "@repo/app/shared/remembered-view/remembered-view-policy";
import { contractHarness } from "@repo/app/shared/remembered-view/testing/contract-harness";
import type { RememberedViewContractHarness } from "@repo/app/shared/remembered-view/testing/remembered-view-contract";
import { useCallback } from "react";
import { myTasksViewMenuProbe } from "./my-tasks-view-menu-probe";

const FILTERS_KEY = "table:filters:contract";
const GROUP_BY_KEY = "table:groupBy:contract";
const NO_ITEMS = [] as const;

const VISIBLE_FILTERS: TableFilters = {
  assigneeIds: [],
  assignToMe: false,
  date: null,
  favoritesOnly: false,
  hideCompletedItems: false,
  priorities: [],
  statuses: [],
  tagIds: [],
};

export const TABLE_FILTERS_CONTRACT_HARNESS: RememberedViewContractHarness<
  (typeof TABLE_FILTERS_REMEMBERED_VIEW)["fields"]
> = contractHarness(TABLE_FILTERS_REMEMBERED_VIEW, FILTERS_KEY, {
  alternates: { filters: VISIBLE_FILTERS },
  corrupt: { filters: "everything" },
  samples: { filters: { ...VISIBLE_FILTERS, favoritesOnly: true } },
  universe: {
    expected: { ...VISIBLE_FILTERS, tagIds: ["tag-kept"] },
    field: "filters",
    members: new Set([
      rosterCoverage<TableFilters>("tagIds"),
      rosterMember<TableFilters>("tagIds", "tag-kept"),
    ]),
    stored: { ...VISIBLE_FILTERS, tagIds: ["tag-kept", "tag-gone"] },
  },
  useSurface: useTableFiltersSurface,
});

export const GROUP_BY_CONTRACT_HARNESS: RememberedViewContractHarness<
  (typeof GROUP_BY_REMEMBERED_VIEW)["fields"]
> = contractHarness(GROUP_BY_REMEMBERED_VIEW, GROUP_BY_KEY, {
  alternates: { groupBy: GroupByMode.Assignee },
  corrupt: { groupBy: 7 },
  optionsMenu: myTasksViewMenuProbe(GROUP_BY_KEY),
  samples: { groupBy: GroupByMode.Status },
  useSurface: useGroupBySurface,
});

function useTableFiltersSurface(
  universes?: RememberedUniverses<
    (typeof TABLE_FILTERS_REMEMBERED_VIEW)["fields"]
  >
) {
  const { filters, toggleFavoritesOnly, toggleHideCompletedItems } =
    useTableFilters({
      items: [...NO_ITEMS],
      persistenceKey: FILTERS_KEY,
      universes,
    });
  const set = useCallback(
    (_field: "filters", next: TableFilters) => {
      if (next.hideCompletedItems !== filters.hideCompletedItems) {
        toggleHideCompletedItems();
      }
      if (next.favoritesOnly !== filters.favoritesOnly) {
        toggleFavoritesOnly();
      }
    },
    [filters, toggleFavoritesOnly, toggleHideCompletedItems]
  );
  return { isReady: true, set, value: { filters } };
}

function useGroupBySurface() {
  const { groupBy, resetGroupBy, setGroupBy } = useGroupBy(GROUP_BY_KEY);
  const set = useCallback(
    (_field: "groupBy", next: GroupByMode) => setGroupBy(next),
    [setGroupBy]
  );
  return { isReady: true, reset: resetGroupBy, set, value: { groupBy } };
}
