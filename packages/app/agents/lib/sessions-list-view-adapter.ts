import {
  EMPTY_TABLE_GROUPING,
  type TableFieldOption,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { DateRange } from "../../shared/lib/format-utils";
import type {
  SessionsListSortField,
  SessionsListSortRule,
  SessionsListViewState,
} from "../components/sessions/sessions-list-view-state";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  isSessionsCustomFieldColumnId,
  resolveSessionsSearchTerm,
  SESSIONS_LEAD_SORT_FIELD,
} from "../components/sessions/sessions-list-view-state";
import type { SessionFacetFilters } from "./session-filter-adapter";
import { coerceSessionGroupBy, SessionGroupBy } from "./session-grouping";
import {
  columnIdToSessionSortKey,
  type SessionSortDir,
  SessionSortKey,
  type SessionSortRule,
  sessionSortKeyToColumnId,
} from "./session-sort-group";
import {
  SESSIONS_COLUMN_SPECS,
  SESSIONS_PRIORITY_COLUMN_ID,
} from "./sessions-table-columns";

export type SessionsHostViewState = {
  sortKey: SessionSortKey | null;
  sortDir: SessionSortDir;
  secondarySorts: readonly SessionSortRule[];
  groupBy: SessionGroupBy;
  facets: SessionFacetFilters;
  dateRange: DateRange;
  visibleColumns: Set<string>;
  page: number;
  scopeUserId: string | null;
  search: string;
};

export const SESSIONS_HOST_GROUP_OPTION_IDS: readonly string[] = [
  SessionGroupBy.Status,
  SessionGroupBy.Owner,
  SessionGroupBy.Harness,
  SessionGroupBy.Priority,
];

export const SESSIONS_HOST_GROUP_OPTIONS: readonly TableFieldOption[] =
  SESSIONS_COLUMN_SPECS.filter((spec) =>
    SESSIONS_HOST_GROUP_OPTION_IDS.includes(spec.id)
  ).map((spec) => ({ id: spec.id, label: spec.label }));

export const SESSIONS_HOST_GROUP_OPTIONS_WITHOUT_PRIORITY: readonly TableFieldOption[] =
  SESSIONS_HOST_GROUP_OPTIONS.filter(
    (option) => option.id !== SESSIONS_PRIORITY_COLUMN_ID
  );

const SESSIONS_LIST_SORT_FIELDS: ReadonlySet<SessionsListSortField> =
  new Set<SessionsListSortField>([
    SESSIONS_LEAD_SORT_FIELD,
    ...SESSIONS_COLUMN_SPECS.map((spec) => spec.id),
  ]);

function isSessionsListSortField(
  columnId: string
): columnId is SessionsListSortField {
  return (SESSIONS_LIST_SORT_FIELDS as ReadonlySet<string>).has(columnId);
}

export function toSessionsListSortField(
  columnId: string | null
): SessionsListSortField | null {
  if (columnId === null || !isSessionsListSortField(columnId)) {
    return null;
  }
  return columnId;
}

export function toTableGroupingState(
  groupBy: SessionGroupBy
): TableGroupingState {
  if (groupBy === SessionGroupBy.None) {
    return EMPTY_TABLE_GROUPING;
  }
  return {
    ...EMPTY_TABLE_GROUPING,
    primary: { ...EMPTY_TABLE_GROUPING.primary, fieldId: groupBy },
  };
}

export function toSessionGroupBy(grouping: TableGroupingState): SessionGroupBy {
  return coerceSessionGroupBy(grouping.primary.fieldId ?? SessionGroupBy.None);
}

export function toSessionsListViewState(
  host: SessionsHostViewState
): SessionsListViewState {
  const sortBy = toSessionsListSortField(
    sessionSortKeyToColumnId(host.sortKey)
  );
  return {
    sortBy,
    sortDir: host.sortDir,
    sorts: sortBy
      ? [
          { direction: host.sortDir, fieldId: sortBy },
          ...toSurfaceSortRules(host.secondarySorts),
        ]
      : [],
    grouping: toTableGroupingState(host.groupBy),
    facets: host.facets,
    dateRange: host.dateRange,
    visibleColumnIds: host.visibleColumns,
    page: host.page,
    scopeUserId: host.scopeUserId,
    search: host.search,
  };
}

export function toSessionsHostViewState(
  next: SessionsListViewState
): SessionsHostViewState {
  const sorts = next.sorts ?? [];
  return {
    sortKey:
      next.sortBy === null
        ? null
        : (columnIdToSessionSortKey(next.sortBy) as SessionSortKey),
    sortDir: next.sortDir,
    secondarySorts: toHostSortRules(sorts.slice(1)),
    groupBy: toSessionGroupBy(next.grouping),
    facets: next.facets,
    dateRange: next.dateRange,
    visibleColumns: new Set(
      [...next.visibleColumnIds].filter(
        (columnId) => !isSessionsCustomFieldColumnId(columnId)
      )
    ),
    page: next.page,
    scopeUserId: next.scopeUserId,
    search: resolveSessionsSearchTerm(next.search),
  };
}

export const SessionsViewAxisOwner = {
  Host: "host",
  HostProp: "host-prop",
  HostLocal: "host-local",
  Split: "split",
} as const;
export type SessionsViewAxisOwner =
  (typeof SessionsViewAxisOwner)[keyof typeof SessionsViewAxisOwner];

export const SESSIONS_VIEW_STATE_AXIS_OWNERS = {
  customFieldFilters: SessionsViewAxisOwner.HostLocal,
  dateRange: SessionsViewAxisOwner.Host,
  facets: SessionsViewAxisOwner.Host,
  grouping: SessionsViewAxisOwner.Split,
  hiddenSummaryCardIds: SessionsViewAxisOwner.HostProp,
  page: SessionsViewAxisOwner.Host,
  scopeUserId: SessionsViewAxisOwner.Host,
  search: SessionsViewAxisOwner.Host,
  sortBy: SessionsViewAxisOwner.Host,
  sortDir: SessionsViewAxisOwner.Host,
  sorts: SessionsViewAxisOwner.Host,
  visibleColumnIds: SessionsViewAxisOwner.Split,
} as const satisfies Record<keyof SessionsListViewState, SessionsViewAxisOwner>;

export type SessionsHostLocalAxis = {
  [K in keyof SessionsListViewState]-?: (typeof SESSIONS_VIEW_STATE_AXIS_OWNERS)[K] extends
    | typeof SessionsViewAxisOwner.Host
    | typeof SessionsViewAxisOwner.HostProp
    ? never
    : K;
}[keyof SessionsListViewState];

export type SessionsHostLocalView = Required<
  Pick<
    SessionsListViewState,
    Exclude<SessionsHostLocalAxis, "visibleColumnIds">
  >
> & {
  hiddenCustomFieldColumnIds: ReadonlySet<string>;
};

export const DEFAULT_SESSIONS_HOST_LOCAL_VIEW: SessionsHostLocalView = {
  customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  grouping: EMPTY_TABLE_GROUPING,
  hiddenCustomFieldColumnIds: new Set<string>(),
};

export function reconcileSessionsGrouping(
  hostGroupBy: SessionGroupBy,
  localGrouping: TableGroupingState
): TableGroupingState {
  if (toSessionGroupBy(localGrouping) === hostGroupBy) {
    return localGrouping;
  }
  return toTableGroupingState(hostGroupBy);
}

export function reconcileSessionsVisibleColumns(
  persistedVisibleColumnIds: ReadonlySet<string>,
  customFieldColumnIds: readonly string[],
  hiddenCustomFieldColumnIds: ReadonlySet<string>
): ReadonlySet<string> {
  return new Set([
    ...persistedVisibleColumnIds,
    ...customFieldColumnIds.filter(
      (columnId) => !hiddenCustomFieldColumnIds.has(columnId)
    ),
  ]);
}

export function toHiddenCustomFieldColumnIds(
  nextVisibleColumnIds: ReadonlySet<string>,
  customFieldColumnIds: readonly string[]
): ReadonlySet<string> {
  return new Set(
    customFieldColumnIds.filter(
      (columnId) => !nextVisibleColumnIds.has(columnId)
    )
  );
}

export function toSurfaceSortRules(
  rules: readonly SessionSortRule[]
): SessionsListSortRule[] {
  const surfaceRules: SessionsListSortRule[] = [];
  for (const rule of rules) {
    const fieldId = toSessionsListSortField(
      sessionSortKeyToColumnId(rule.fieldId)
    );
    if (fieldId) {
      surfaceRules.push({ direction: rule.direction, fieldId });
    }
  }
  return surfaceRules;
}

export function toHostSortRules(
  rules: readonly SessionsListSortRule[]
): SessionSortRule[] {
  const hostRules: SessionSortRule[] = [];
  for (const rule of rules) {
    const fieldId = columnIdToSessionSortKey(rule.fieldId);
    if (isSessionSortKey(fieldId)) {
      hostRules.push({ direction: rule.direction, fieldId });
    }
  }
  return hostRules;
}

export function isSessionSortKey(value: string): value is SessionSortKey {
  return (SESSION_SORT_KEYS as ReadonlySet<string>).has(value);
}

const SESSION_SORT_KEYS: ReadonlySet<SessionSortKey> = new Set(
  Object.values(SessionSortKey)
);
