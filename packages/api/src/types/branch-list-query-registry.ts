import type { BranchQueryFilters } from "./branch.ts";
import {
  BranchListPullRequestPresence,
  type BranchServerPageQuery,
} from "./branch-list-contract.ts";
import {
  type ListFieldSpec,
  ListNonFieldParamReason,
  ListSortRank,
} from "./list-query-expression.ts";
import { BranchListField } from "./list-query-fields.ts";
import {
  type ListQueryLegacyVocabulary,
  listQueryCompanionParams,
  listQueryFieldByLegacyParam,
} from "./list-query-legacy-params.ts";
import { PRIORITY_UNSET_VALUE, PRIORITY_VALUES } from "./search-query.ts";

export const BRANCH_LIST_NON_FIELD_PARAMS = {
  pageMode: ListNonFieldParamReason.Paging,
  limit: ListNonFieldParamReason.Paging,
  offset: ListNonFieldParamReason.Paging,
  offsetCursor: ListNonFieldParamReason.Paging,
  listSnapshot: ListNonFieldParamReason.Paging,
  sortKey: ListNonFieldParamReason.LegacySort,
  sortDir: ListNonFieldParamReason.LegacySort,
  search: ListNonFieldParamReason.Search,
  userId: ListNonFieldParamReason.Scope,
  teamId: ListNonFieldParamReason.Scope,
  contributorUserId: ListNonFieldParamReason.Scope,
  projectId: ListNonFieldParamReason.Scope,
  sessionPresence: ListNonFieldParamReason.Unmodeled,
} as const satisfies Partial<
  Record<keyof BranchQueryFilters, ListNonFieldParamReason>
>;

export type BranchListLegacyFilterParam = Exclude<
  keyof BranchServerPageQuery,
  keyof typeof BRANCH_LIST_NON_FIELD_PARAMS
>;

type BranchFieldSpec = ListFieldSpec<BranchListLegacyFilterParam>;

export const BRANCH_LIST_QUERY_FIELDS: Readonly<
  Record<BranchListField, BranchFieldSpec>
> = {
  [BranchListField.Name]: {
    anyOf: { param: "names", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [BranchListField.Owner]: {
    anyOf: { param: "owners", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [BranchListField.Sessions]: {
    anyOf: null,
    between: null,
    sortRank: ListSortRank.Value,
  },
  [BranchListField.Changes]: {
    anyOf: null,
    between: {
      minParam: "locMin",
      maxParam: "locMax",
      includeEmptyByDefault: false,
    },
    sortRank: ListSortRank.Value,
  },
  [BranchListField.Status]: {
    anyOf: { param: "statuses", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: ListSortRank.BranchStatusOrdering,
  },
  [BranchListField.PullRequest]: {
    anyOf: {
      param: "pullRequests",
      aliases: [],
      includeEmptyByDefault: false,
      emptyToken: BranchListPullRequestPresence.None,
    },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [BranchListField.LastActivity]: {
    anyOf: {
      param: "lastActiveRanges",
      aliases: [],
      includeEmptyByDefault: false,
    },
    between: {
      minParam: "startDate",
      maxParam: "endDate",
      includeEmptyByDefault: true,
    },
    sortRank: ListSortRank.Value,
  },
  [BranchListField.Repo]: {
    anyOf: { param: "repositories", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: ListSortRank.Value,
  },
  [BranchListField.Priority]: {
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
  [BranchListField.Tags]: {
    anyOf: { param: "tags", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: null,
  },
};

export const BRANCH_LIST_LEGACY_MODE_FIELD_ALIASES: Readonly<
  Record<string, BranchListField>
> = {
  repo: BranchListField.Repo,
  repository: BranchListField.Repo,
  owner: BranchListField.Owner,
  status: BranchListField.Status,
};

export const BRANCH_LIST_FIELD_BY_LEGACY_PARAM: ReadonlyMap<
  string,
  BranchListField
> = listQueryFieldByLegacyParam(
  Object.values(BranchListField),
  BRANCH_LIST_QUERY_FIELDS,
  BRANCH_LIST_LEGACY_MODE_FIELD_ALIASES
);

export const BRANCH_LIST_QUERY_COMPANION_PARAMS: ReadonlySet<string> =
  listQueryCompanionParams(BRANCH_LIST_NON_FIELD_PARAMS);

export const BRANCH_LIST_QUERY_VOCABULARY: ListQueryLegacyVocabulary<BranchListField> =
  {
    fields: BRANCH_LIST_QUERY_FIELDS,
    fieldByLegacyParam: BRANCH_LIST_FIELD_BY_LEGACY_PARAM,
    nonFieldParams: BRANCH_LIST_NON_FIELD_PARAMS,
    companionParams: BRANCH_LIST_QUERY_COMPANION_PARAMS,
  };

export const BRANCH_LIST_SET_PARAMS: ReadonlySet<string> = new Set(
  Object.values(BRANCH_LIST_QUERY_FIELDS).flatMap((spec) =>
    spec.anyOf ? [spec.anyOf.param] : []
  )
);
