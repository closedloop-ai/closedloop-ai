"use client";

import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import { useRef, useState } from "react";
import { LIST_CUSTOM_FIELD_COLUMN_PREFIX } from "../../../custom-fields/lib/list-custom-field-columns";
import type { DateRange } from "../../../shared/lib/format-utils";
import type { SessionFacetFilters } from "../../lib/session-filter-adapter";
import type { SessionsListReadState } from "../../lib/sessions-list-read-state";
import type { SessionsColumnId } from "../../lib/sessions-table-columns";
import type { SessionsCustomFieldFilters } from "./sessions-list-custom-fields";

export const SESSIONS_LEAD_SORT_FIELD = "name";
export const SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX =
  LIST_CUSTOM_FIELD_COLUMN_PREFIX;
export type SessionsCustomFieldColumnId =
  `${typeof SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX}${string}`;

export function isSessionsCustomFieldColumnId(
  value: string
): value is SessionsCustomFieldColumnId {
  return value.startsWith(SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX);
}

export type SessionsListSortField =
  | SessionsColumnId
  | SessionsCustomFieldColumnId
  | typeof SESSIONS_LEAD_SORT_FIELD;

export type SessionsListSortRule = {
  fieldId: SessionsListSortField;
  direction: SortDirection;
};

export type SessionsListViewState = {
  sortBy: SessionsListSortField | null;
  sortDir: SortDirection;
  sorts?: readonly SessionsListSortRule[];
  grouping: TableGroupingState;
  facets: SessionFacetFilters;
  customFieldFilters?: SessionsCustomFieldFilters;
  dateRange: DateRange;
  visibleColumnIds: ReadonlySet<string>;
  hiddenSummaryCardIds?: ReadonlySet<string>;
  page: number;
  scopeUserId: string | null;
  search?: string;
};

export type SessionsListViewController = {
  value: SessionsListViewState;
  onChange: (next: SessionsListViewState) => void;
  totalRows?: number;
  readState?: SessionsListReadState;
};

export function useSessionsListView(
  controller: SessionsListViewController | undefined,
  createSeed: () => SessionsListViewState
): readonly [SessionsListViewState, (patch: SessionsListViewPatch) => void] {
  const [uncontrolled, setUncontrolled] = useState(createSeed);
  const staged = useRef<{
    against: SessionsListViewState;
    next: SessionsListViewState;
  } | null>(null);
  if (staged.current && !Object.is(staged.current.against, controller?.value)) {
    staged.current = null;
  }
  const view = controller?.value ?? uncontrolled;
  const update = (patch: SessionsListViewPatch) => {
    if (controller) {
      const base = staged.current?.next ?? controller.value;
      const next = { ...base, ...resolvePatch(patch, base) };
      staged.current = { against: controller.value, next };
      controller.onChange(next);
      return;
    }
    setUncontrolled((current) => ({
      ...current,
      ...resolvePatch(patch, current),
    }));
  };
  return [view, update] as const;
}

export type SessionsListViewPatch =
  | Partial<SessionsListViewState>
  | ((current: SessionsListViewState) => Partial<SessionsListViewState>);

function resolvePatch(
  patch: SessionsListViewPatch,
  current: SessionsListViewState
): Partial<SessionsListViewState> {
  return typeof patch === "function" ? patch(current) : patch;
}

export const UNASSIGNED_OWNER_ID = "";

export function resolveSessionsListSorts(
  view: Pick<SessionsListViewState, "sortBy" | "sortDir" | "sorts">
): readonly SessionsListSortRule[] {
  if (view.sorts) {
    return view.sorts;
  }
  if (view.sortBy === null) {
    return [];
  }
  return [{ direction: view.sortDir, fieldId: view.sortBy }];
}

export const EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS: SessionsCustomFieldFilters =
  new Map();

export function resolveSessionsSearchTerm(search: string | undefined): string {
  return search?.trim() ?? "";
}

export function sessionsListSortPatch(
  sorts: readonly SessionsListSortRule[]
): Pick<SessionsListViewState, "sortBy" | "sortDir" | "sorts"> {
  const primary = sorts[0];
  return {
    sortBy: primary?.fieldId ?? null,
    sortDir: primary?.direction ?? "asc",
    sorts,
  };
}
