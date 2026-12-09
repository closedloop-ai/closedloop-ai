import type { DateRange } from "../../shared/lib/format-utils";
import type { SessionFacetFilters } from "./session-filter-adapter";
import type { SessionGroupBy } from "./session-grouping";
import type {
  SessionSortDir,
  SessionSortKey,
  SessionSortRule,
} from "./session-sort-group";
import type { SessionsHostViewState } from "./sessions-list-view-adapter";

export type SessionsScopeDelta = {
  clearScopeUser: boolean;
  dateRange: DateRange | null;
  facets: SessionFacetFilters;
  search: string | null;
};

export function resolveSessionsScopeDelta(
  next: {
    dateRange: DateRange;
    facets: SessionFacetFilters;
    scopeUserId: string | null;
    search?: string;
  },
  current: {
    dateRange: DateRange;
    facets: SessionFacetFilters;
    scopeUserId: string | null;
    search?: string;
  }
): SessionsScopeDelta | null {
  const windowMoved = next.dateRange !== current.dateRange;
  const facetsMoved = next.facets !== current.facets;
  const clearScopeUser =
    current.scopeUserId !== null && next.scopeUserId === null;
  const searchMoved = (next.search ?? "") !== (current.search ?? "");
  if (!(windowMoved || facetsMoved || clearScopeUser || searchMoved)) {
    return null;
  }
  return {
    clearScopeUser,
    dateRange: windowMoved ? next.dateRange : null,
    facets: facetsMoved ? next.facets : current.facets,
    search: searchMoved ? (next.search ?? "") : null,
  };
}

export function applySessionsColumnDiff(
  current: ReadonlySet<string>,
  next: ReadonlySet<string>,
  toggleColumn: (columnId: string) => void
): void {
  for (const id of new Set([...current, ...next])) {
    if (current.has(id) !== next.has(id)) {
      toggleColumn(id);
    }
  }
}

export function applySessionsHostViewChange(
  next: SessionsHostViewState,
  current: {
    dateRange: DateRange;
    facets: SessionFacetFilters;
    groupBy: SessionGroupBy;
    pageIndex: number;
    scopeUserId: string | null;
    search?: string;
    secondarySorts: readonly SessionSortRule[];
    sortDir: SessionSortDir;
    sortKey: SessionSortKey | null;
    visibleColumns: ReadonlySet<string>;
  },
  handlers: {
    markPageReset?: () => void;
    onScopeChange: (delta: SessionsScopeDelta) => void;
    replacePage: (page: number) => void;
    setGroupBy: (groupBy: SessionGroupBy) => void;
    setSecondarySorts: (next: readonly SessionSortRule[]) => void;
    setSort: (sortKey: SessionSortKey | null, sortDir: SessionSortDir) => void;
    toggleColumn: (columnId: string) => void;
  }
): void {
  const secondaryMoved = !areSecondarySortsEqual(
    next.secondarySorts,
    current.secondarySorts
  );
  const primaryMoved =
    next.sortKey !== current.sortKey || next.sortDir !== current.sortDir;
  if (primaryMoved || secondaryMoved) {
    handlers.markPageReset?.();
    if (primaryMoved) {
      handlers.setSort(next.sortKey, next.sortDir);
    }
    if (secondaryMoved) {
      handlers.setSecondarySorts(next.secondarySorts);
    }
    handlers.replacePage(0);
  }
  if (next.groupBy !== current.groupBy) {
    handlers.setGroupBy(next.groupBy);
  }
  const scopeDelta = resolveSessionsScopeDelta(next, current);
  if (scopeDelta) {
    handlers.onScopeChange(scopeDelta);
  }
  const wroteScope = scopeDelta !== null;
  applySessionsColumnDiff(
    current.visibleColumns,
    next.visibleColumns,
    handlers.toggleColumn
  );
  if (!wroteScope && next.page !== current.pageIndex) {
    if (next.page === 0) {
      handlers.markPageReset?.();
    }
    handlers.replacePage(next.page);
  }
}

function areSecondarySortsEqual(
  a: readonly SessionSortRule[],
  b: readonly SessionSortRule[]
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every(
    (rule, index) =>
      rule.fieldId === b[index]?.fieldId &&
      rule.direction === b[index]?.direction
  );
}
