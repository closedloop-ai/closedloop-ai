"use client";

import { useCallback, useMemo } from "react";
import {
  type RememberedSort,
  type TableSortRememberedViewOptions,
  tableSortRememberedView,
} from "../lib/table-sort-remembered-view";
import type { SortDirection } from "../lib/table-utils";
import { storedValue } from "../remembered-view/remembered-view-policy";
import { useOwnRecordStore } from "../remembered-view/remembered-view-stores";
import { useRememberedView } from "../remembered-view/use-remembered-view";
import { useRememberedViewListWriter } from "../remembered-view/use-remembered-view-list-writer";

type UseSortParamsConfig<TColumn extends string> = {
  defaultColumn: TColumn | null;
  defaultDirection?: SortDirection;
  paramPrefix?: string;
  validColumns: readonly TColumn[] | ((column: string) => boolean) | null;
  rememberedKey?: string | null;
  linkAliases?: TableSortRememberedViewOptions["linkAliases"];
  route?: string;
  mirrorUrl?: boolean;
};

type UseSortParamsResult<TColumn extends string> = {
  sortBy: TColumn | null;
  sortDir: SortDirection;
  setSort: (column: TColumn, direction: SortDirection) => void;
  clearSort: () => void;
};

export function useSortParams<TColumn extends string = string>(
  config: UseSortParamsConfig<TColumn>
): UseSortParamsResult<TColumn> {
  const defaultDirection = config.defaultDirection ?? "desc";
  const { linkAliases, paramPrefix, route } = config;
  const declaration = useMemo(
    () =>
      tableSortRememberedView({
        defaultDirection,
        linkAliases,
        paramPrefix,
        route,
      }),
    [defaultDirection, linkAliases, paramPrefix, route]
  );
  const store = useOwnRecordStore(declaration, config.rememberedKey ?? "");
  const { validColumns } = config;
  const storedSort = store.stored.sort;
  const applicable = useCallback(
    (sort: RememberedSort): RememberedSort => {
      const fits = (
        candidate: RememberedSort
      ): candidate is NonNullable<RememberedSort> =>
        candidate !== null &&
        (validColumns === null ||
          (typeof validColumns === "function"
            ? validColumns(candidate.column)
            : validColumns.some((column) => column === candidate.column)));
      if (fits(sort)) {
        return sort;
      }
      const stored =
        storedValue(declaration.fields.sort, storedSort, undefined) ?? null;
      return fits(stored) ? stored : null;
    },
    [declaration, storedSort, validColumns]
  );
  const linked = useCallback(
    (value: { readonly sort: RememberedSort }) => {
      const shown = value.sort === null ? null : applicable(value.sort);
      return shown === value.sort ? {} : { sort: shown };
    },
    [applicable]
  );
  const view = useRememberedView(declaration, { linked, store });
  const { setSort: rememberSort } = view;
  const linkedOrStored = view.value.sort;
  const chosen = useMemo(
    () => applicable(linkedOrStored),
    [applicable, linkedOrStored]
  );
  const valid = chosen === null ? null : (chosen.column as TColumn);
  const sortBy = valid ?? config.defaultColumn ?? null;
  const sortDir: SortDirection =
    chosen === null ? defaultDirection : chosen.direction;

  const writeSortParams = useRememberedViewListWriter(view, {
    mirrorUrl: config.mirrorUrl === true,
  });

  const setSort = useCallback(
    (column: TColumn, direction: SortDirection) => {
      rememberSort({ column, direction });
      writeSortParams();
    },
    [rememberSort, writeSortParams]
  );
  const clearSort = useCallback(() => {
    rememberSort(null);
    writeSortParams();
  }, [rememberSort, writeSortParams]);

  return { sortBy, sortDir, setSort, clearSort };
}
