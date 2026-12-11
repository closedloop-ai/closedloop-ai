import { SESSION_UNKNOWN_COST_BUCKET_ID } from "../agent-session-filters.ts";
import type { AutonomyTier } from "../session-autonomy-tiers.ts";
import {
  type ListFieldSpec,
  ListNonFieldParamReason,
  ListSortRank,
} from "./list-query-expression.ts";
import { SessionListField } from "./list-query-fields.ts";
import {
  type ListQueryLegacyVocabulary,
  listQueryCompanionParams,
  listQueryFieldByLegacyParam,
} from "./list-query-legacy-params.ts";
import { PRIORITY_UNSET_VALUE, PRIORITY_VALUES } from "./search-query.ts";

export type SessionListLegacyFilterParam =
  | "statuses"
  | "status"
  | "userIds"
  | "repositories"
  | "harnesses"
  | "harness"
  | "models"
  | "autonomyTiers"
  | "costBuckets"
  | "changePresence"
  | "prAssociation"
  | "priorities"
  | "quality"
  | "projectIds"
  | "startDate"
  | "endDate";

export const SESSION_LIST_NON_FIELD_PARAMS = {
  limit: ListNonFieldParamReason.Paging,
  offset: ListNonFieldParamReason.Paging,
  viewerScope: ListNonFieldParamReason.Scope,
  teamId: ListNonFieldParamReason.Scope,
  componentSlug: ListNonFieldParamReason.Scope,
  userId: ListNonFieldParamReason.Scope,
  projectId: ListNonFieldParamReason.Scope,
  search: ListNonFieldParamReason.Search,
  sortBy: ListNonFieldParamReason.LegacySort,
  sortDir: ListNonFieldParamReason.LegacySort,
  sorts: ListNonFieldParamReason.LegacySort,
  completedAfter: ListNonFieldParamReason.Unmodeled,
} as const satisfies Record<string, ListNonFieldParamReason>;
export type SessionListNonFieldParam =
  keyof typeof SESSION_LIST_NON_FIELD_PARAMS;

const AUTONOMY_UNKNOWN_TIER = "unknown" satisfies AutonomyTier;

type SessionFieldSpec = ListFieldSpec<SessionListLegacyFilterParam>;

const SORT_ONLY_BY_VALUE: SessionFieldSpec = {
  anyOf: null,
  between: null,
  sortRank: ListSortRank.Value,
};

export const SESSION_LIST_QUERY_FIELDS: Readonly<
  Record<SessionListField, SessionFieldSpec>
> = {
  [SessionListField.User]: {
    anyOf: {
      param: "userIds",
      aliases: [],
      includeEmptyByDefault: false,
    },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [SessionListField.Status]: {
    anyOf: {
      param: "statuses",
      aliases: ["status"],
      includeEmptyByDefault: false,
    },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [SessionListField.Repo]: {
    anyOf: { param: "repositories", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [SessionListField.Harness]: {
    anyOf: {
      param: "harnesses",
      aliases: ["harness"],
      includeEmptyByDefault: false,
    },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [SessionListField.Model]: {
    anyOf: { param: "models", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [SessionListField.Autonomy]: {
    anyOf: {
      param: "autonomyTiers",
      aliases: [],
      includeEmptyByDefault: false,
      emptyToken: AUTONOMY_UNKNOWN_TIER,
    },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [SessionListField.Duration]: SORT_ONLY_BY_VALUE,
  [SessionListField.Cost]: {
    anyOf: {
      param: "costBuckets",
      aliases: [],
      includeEmptyByDefault: false,
      emptyToken: SESSION_UNKNOWN_COST_BUCKET_ID,
    },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [SessionListField.Started]: SORT_ONLY_BY_VALUE,
  [SessionListField.Priority]: {
    anyOf: {
      param: "priorities",
      aliases: [],
      includeEmptyByDefault: false,
      emptyToken: PRIORITY_UNSET_VALUE,
      nonEmptyValues: PRIORITY_VALUES,
    },
    between: null,
    sortRank: ListSortRank.PriorityOrdinal,
  },
  [SessionListField.Updated]: SORT_ONLY_BY_VALUE,
  [SessionListField.LastActivity]: {
    anyOf: null,
    between: {
      minParam: "startDate",
      maxParam: "endDate",
      includeEmptyByDefault: false,
    },
    sortRank: ListSortRank.Value,
  },
  [SessionListField.ChangePresence]: {
    anyOf: {
      param: "changePresence",
      aliases: [],
      includeEmptyByDefault: false,
    },
    between: null,
    sortRank: null,
  },
  [SessionListField.PrAssociation]: {
    anyOf: {
      param: "prAssociation",
      aliases: [],
      includeEmptyByDefault: false,
    },
    between: null,
    sortRank: null,
  },
  [SessionListField.Quality]: {
    anyOf: { param: "quality", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: null,
  },
  [SessionListField.ProjectIds]: {
    anyOf: { param: "projectIds", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: null,
  },
  [SessionListField.Assignee]: SORT_ONLY_BY_VALUE,
};

export const SESSION_LIST_FIELD_BY_LEGACY_PARAM: ReadonlyMap<
  string,
  SessionListField
> = listQueryFieldByLegacyParam(
  Object.values(SessionListField),
  SESSION_LIST_QUERY_FIELDS
);

export const SESSION_LIST_QUERY_COMPANION_PARAMS: ReadonlySet<string> =
  listQueryCompanionParams(SESSION_LIST_NON_FIELD_PARAMS);

export const SESSION_LIST_QUERY_VOCABULARY: ListQueryLegacyVocabulary<SessionListField> =
  {
    fields: SESSION_LIST_QUERY_FIELDS,
    fieldByLegacyParam: SESSION_LIST_FIELD_BY_LEGACY_PARAM,
    nonFieldParams: SESSION_LIST_NON_FIELD_PARAMS,
    companionParams: SESSION_LIST_QUERY_COMPANION_PARAMS,
  };
