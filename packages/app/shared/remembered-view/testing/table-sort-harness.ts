import { useCallback, useMemo } from "react";
import { useSortParams } from "../../hooks/use-sort-params";
import type {
  RememberedSort,
  TableSortRememberedView,
  TableSortRememberedViewOptions,
} from "../../lib/table-sort-remembered-view";
import { contractHarness } from "./contract-harness";
import type { RememberedViewContractHarness } from "./remembered-view-contract";

type SortFields = TableSortRememberedView["fields"];

const SORT_KEY = "table:sort:contract";
const VALID_COLUMNS = ["title", "updated", "assignee"] as const;

export function tableSortContractHarness(
  declaration: TableSortRememberedView,
  calls: {
    readonly owner: TableSortRememberedViewOptions;
    readonly reader?: TableSortRememberedViewOptions;
    readonly oldLinks?: RememberedViewContractHarness<SortFields>["oldLinks"];
  }
): RememberedViewContractHarness<SortFields> {
  const oldLinks = calls.oldLinks ?? [];
  const validColumns = [
    ...VALID_COLUMNS,
    ...oldLinks.flatMap(({ values }) =>
      values.sort ? [values.sort.column] : []
    ),
  ];
  return contractHarness(declaration, SORT_KEY, {
    alternates: { sort: { column: "updated", direction: "desc" } },
    corrupt: { sort: { column: 5, direction: "sideways" } },
    links: [
      {
        search: "sortBy=assignee&sortDir=desc",
        values: { sort: { column: "assignee", direction: "desc" } },
      },
    ],
    oldLinks,
    samples: { sort: { column: "title", direction: "asc" } },
    useSurface() {
      const owner = useSortCall(calls.owner, true, validColumns);
      const reader = useSortCall(
        calls.reader ?? calls.owner,
        false,
        validColumns
      );
      const driven = calls.reader ? reader : owner;
      const { clearSort, setSort } = driven;
      const set = useCallback(
        (_field: "sort", value: RememberedSort) => {
          if (value) {
            setSort(value.column, value.direction);
          } else {
            clearSort();
          }
        },
        [clearSort, setSort]
      );
      const { sortBy, sortDir } = driven;
      const value = useMemo(
        () => ({
          sort: sortBy === null ? null : { column: sortBy, direction: sortDir },
        }),
        [sortBy, sortDir]
      );
      return { isReady: true, set, value };
    },
  });
}

function useSortCall(
  options: TableSortRememberedViewOptions,
  owner: boolean,
  validColumns: readonly string[]
) {
  return useSortParams<string>({
    defaultColumn: null,
    defaultDirection: options.defaultDirection,
    linkAliases: options.linkAliases,
    mirrorUrl: owner,
    paramPrefix: options.paramPrefix,
    rememberedKey: SORT_KEY,
    route: options.route,
    validColumns,
  });
}
