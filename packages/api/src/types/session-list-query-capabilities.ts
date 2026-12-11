import {
  DEFAULT_SESSION_QUALITY,
  SESSION_COST_FILTER_OPTIONS,
  SESSION_QUALITY_VALUES,
  SESSION_STATUS_FILTER_VALUES,
  SessionChangePresenceId,
  SessionPrAssociationId,
  type SessionQuality,
} from "../agent-session-filters.ts";
import { SESSION_AUTONOMY_TIER_FILTER_OPTIONS } from "../session-autonomy-tiers.ts";
import {
  SESSION_LIST_MAX_FILTER_VALUES,
  SESSION_LIST_MAX_LIMIT,
  SESSION_LIST_MAX_OFFSET,
} from "./agent-session-list-limits.ts";
import {
  type ListFieldCapability,
  ListFieldValueFormat,
  type ListQueryCapability,
} from "./list-query-capability.ts";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  LIST_QUERY_MAX_CLAUSES,
  LIST_QUERY_MAX_VALUES_PER_CLAUSE,
  ListFilterOperator,
} from "./list-query-expression.ts";
import { SessionListField } from "./list-query-fields.ts";
import { PRIORITY_FILTER_VALUES } from "./priority-filter.ts";
import { TABLE_PAGE_SIZE_MAX } from "./table-page-size-limits.ts";

type FilterCapability = Pick<
  ListFieldCapability,
  "operators" | "includeEmpty" | "values" | "valueFormat"
>;

const EXCLUDE_EMPTY = [false] as const;
const EITHER_EMPTINESS = [false, true] as const;

const ANY_OF: FilterCapability = {
  operators: [ListFilterOperator.IsAnyOf],
  includeEmpty: { [ListFilterOperator.IsAnyOf]: EXCLUDE_EMPTY },
};
const ANY_OF_OR_EMPTY: FilterCapability = {
  operators: [ListFilterOperator.IsAnyOf, ListFilterOperator.IsEmpty],
  includeEmpty: { [ListFilterOperator.IsAnyOf]: EITHER_EMPTINESS },
};
const PRIORITY: FilterCapability = {
  operators: [
    ListFilterOperator.IsAnyOf,
    ListFilterOperator.IsEmpty,
    ListFilterOperator.IsNotEmpty,
  ],
  includeEmpty: { [ListFilterOperator.IsAnyOf]: EITHER_EMPTINESS },
  values: PRIORITY_FILTER_VALUES,
};
const BETWEEN: FilterCapability = {
  operators: [ListFilterOperator.IsBetween],
  includeEmpty: { [ListFilterOperator.IsBetween]: EXCLUDE_EMPTY },
};
const NO_FILTER: FilterCapability = { operators: [] };

const CLOUD_UUID: FilterCapability = {
  ...ANY_OF,
  valueFormat: ListFieldValueFormat.Uuid,
};
const CLOUD_LAST_ACTIVITY: FilterCapability = {
  ...BETWEEN,
  valueFormat: ListFieldValueFormat.PgTimestamp,
};
const CLOUD_TEXT: FilterCapability = {
  ...ANY_OF,
  valueFormat: ListFieldValueFormat.NonBlankString,
};

const STATUS: FilterCapability = {
  ...ANY_OF,
  values: SESSION_STATUS_FILTER_VALUES,
};
const AUTONOMY: FilterCapability = {
  ...ANY_OF_OR_EMPTY,
  values: SESSION_AUTONOMY_TIER_FILTER_OPTIONS.map((option) => option.value),
};
const COST: FilterCapability = {
  ...ANY_OF_OR_EMPTY,
  values: SESSION_COST_FILTER_OPTIONS.map((option) => option.id),
};
const CHANGE_PRESENCE: FilterCapability = {
  ...ANY_OF,
  values: Object.values(SessionChangePresenceId),
};
const PR_ASSOCIATION: FilterCapability = {
  ...ANY_OF,
  values: Object.values(SessionPrAssociationId),
};

const QUALITY: FilterCapability & Pick<ListFieldCapability, "maxValues"> = {
  ...ANY_OF,
  maxValues: 1,
  values: SESSION_QUALITY_VALUES,
};

const DESKTOP_MODEL: FilterCapability = {
  operators: [ListFilterOperator.IsAnyOf],
  includeEmpty: { [ListFilterOperator.IsAnyOf]: [] },
  valueFormat: ListFieldValueFormat.NonBlankString,
};
const DESKTOP_LAST_ACTIVITY: FilterCapability = {
  operators: [ListFilterOperator.IsBetween],
  includeEmpty: { [ListFilterOperator.IsBetween]: [] },
  valueFormat: ListFieldValueFormat.Timestamp,
};
const DESKTOP_TEXT: FilterCapability = {
  ...ANY_OF,
  valueFormat: ListFieldValueFormat.NonBlankString,
};

const CLOUD_SESSION_FIELDS: Readonly<
  Record<SessionListField, ListFieldCapability>
> = {
  [SessionListField.User]: { ...CLOUD_UUID, sortable: true },
  [SessionListField.Status]: { ...STATUS, sortable: true },
  [SessionListField.Repo]: { ...CLOUD_TEXT, sortable: true },
  [SessionListField.Harness]: { ...CLOUD_TEXT, sortable: true },
  [SessionListField.Model]: { ...CLOUD_TEXT, sortable: true },
  [SessionListField.Autonomy]: { ...AUTONOMY, sortable: true },
  [SessionListField.Duration]: { ...NO_FILTER, sortable: true },
  [SessionListField.Cost]: { ...COST, sortable: true },
  [SessionListField.Started]: { ...NO_FILTER, sortable: true },
  [SessionListField.Priority]: { ...PRIORITY, sortable: true },
  [SessionListField.Updated]: { ...NO_FILTER, sortable: true },
  [SessionListField.LastActivity]: { ...CLOUD_LAST_ACTIVITY, sortable: true },
  [SessionListField.ChangePresence]: { ...CHANGE_PRESENCE, sortable: false },
  [SessionListField.PrAssociation]: { ...PR_ASSOCIATION, sortable: false },
  [SessionListField.Quality]: { ...QUALITY, sortable: false },
  [SessionListField.ProjectIds]: { ...CLOUD_UUID, sortable: false },
  [SessionListField.Assignee]: { ...NO_FILTER, sortable: true },
};

export const CLOUD_SESSION_LIST_QUERY_CAPABILITY: ListQueryCapability = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  fields: CLOUD_SESSION_FIELDS,
  maxClauses: LIST_QUERY_MAX_CLAUSES,
  maxValuesPerClause: SESSION_LIST_MAX_FILTER_VALUES,
  maxSortRules: countSortable(CLOUD_SESSION_FIELDS) - 1,
};

const DESKTOP_SESSION_FIELDS = {
  [SessionListField.User]: { ...DESKTOP_TEXT, sortable: true },
  [SessionListField.Status]: { ...STATUS, sortable: true },
  [SessionListField.Repo]: { ...DESKTOP_TEXT, sortable: true },
  [SessionListField.Harness]: { ...DESKTOP_TEXT, sortable: true },
  [SessionListField.Model]: { ...DESKTOP_MODEL, sortable: true },
  [SessionListField.Autonomy]: { ...AUTONOMY, sortable: true },
  [SessionListField.Duration]: { ...NO_FILTER, sortable: true },
  [SessionListField.Cost]: { ...COST, sortable: true },
  [SessionListField.Started]: { ...NO_FILTER, sortable: true },
  [SessionListField.Priority]: { ...PRIORITY, sortable: true },
  [SessionListField.Updated]: { ...NO_FILTER, sortable: true },
  [SessionListField.LastActivity]: { ...DESKTOP_LAST_ACTIVITY, sortable: true },
  [SessionListField.ChangePresence]: { ...CHANGE_PRESENCE, sortable: false },
  [SessionListField.PrAssociation]: { ...PR_ASSOCIATION, sortable: false },
  [SessionListField.Quality]: { ...QUALITY, sortable: false },
} as const satisfies Partial<Record<SessionListField, ListFieldCapability>>;

export const DESKTOP_SESSION_LIST_QUERY_CAPABILITY: ListQueryCapability = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  fields: DESKTOP_SESSION_FIELDS,
  maxClauses: LIST_QUERY_MAX_CLAUSES,
  maxValuesPerClause: LIST_QUERY_MAX_VALUES_PER_CLAUSE,
  maxSortRules: 2,
};

function countSortable(
  fields: Readonly<Record<string, ListFieldCapability>>
): number {
  return Object.values(fields).filter((field) => field.sortable).length;
}

export const SessionListOverLimit = {
  Clamp: "clamp",
  Refuse: "refuse",
} as const;
export type SessionListOverLimit =
  (typeof SessionListOverLimit)[keyof typeof SessionListOverLimit];

export type SessionListLegacyParamBehavior = {
  unsortedOrder: SessionListField;
  unknownSortBy: SessionListField | null;
  unknownQuality: SessionQuality | null;
  maxLimit: number;
  overLimit: SessionListOverLimit;
  maxOffset: number | null;
};

export const CLOUD_SESSION_LIST_LEGACY_PARAM_BEHAVIOR: SessionListLegacyParamBehavior =
  {
    unsortedOrder: SessionListField.LastActivity,
    unknownSortBy: null,
    unknownQuality: null,
    maxLimit: SESSION_LIST_MAX_LIMIT,
    overLimit: SessionListOverLimit.Refuse,
    maxOffset: SESSION_LIST_MAX_OFFSET,
  };

export const DESKTOP_SESSION_LIST_LEGACY_PARAM_BEHAVIOR: SessionListLegacyParamBehavior =
  {
    unsortedOrder: SessionListField.Updated,
    unknownSortBy: SessionListField.Started,
    unknownQuality: DEFAULT_SESSION_QUALITY,
    maxLimit: TABLE_PAGE_SIZE_MAX,
    overLimit: SessionListOverLimit.Clamp,
    maxOffset: null,
  };

export function sessionSortsNarrowLastActivity(
  fields: readonly string[]
): boolean {
  return (
    fields.at(-1) === SessionListField.LastActivity &&
    !fields.includes(SessionListField.Started)
  );
}
