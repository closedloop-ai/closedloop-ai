import { BranchStatus } from "./branch.ts";
import {
  BRANCH_LIST_MAX_FILTER_VALUES,
  BranchListLastActiveRange,
  BranchListPullRequestPresence,
} from "./branch-list-contract.ts";
import {
  type ListFieldCapability,
  ListFieldValueFormat,
  type ListQueryCapability,
} from "./list-query-capability.ts";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  LIST_QUERY_MAX_CLAUSES,
  LIST_QUERY_MAX_SORT_RULES,
  LIST_QUERY_MAX_VALUES_PER_CLAUSE,
  ListFilterOperator,
} from "./list-query-expression.ts";
import { BranchListField } from "./list-query-fields.ts";
import { PRIORITY_FILTER_VALUES } from "./priority-filter.ts";

type FilterCapability = Omit<ListFieldCapability, "sortable">;

const EXCLUDE_EMPTY = [false] as const;
const KEEP_EMPTY = [true] as const;
const EITHER_EMPTINESS = [false, true] as const;

const TEXT: FilterCapability = {
  operators: [ListFilterOperator.IsAnyOf],
  includeEmpty: { [ListFilterOperator.IsAnyOf]: EXCLUDE_EMPTY },
  valueFormat: ListFieldValueFormat.NonBlankString,
};

const STATUS: FilterCapability = {
  operators: [ListFilterOperator.IsAnyOf],
  includeEmpty: { [ListFilterOperator.IsAnyOf]: EXCLUDE_EMPTY },
  values: Object.values(BranchStatus),
};

const PULL_REQUEST: FilterCapability = {
  operators: [ListFilterOperator.IsAnyOf, ListFilterOperator.IsEmpty],
  includeEmpty: { [ListFilterOperator.IsAnyOf]: EITHER_EMPTINESS },
  values: Object.values(BranchListPullRequestPresence),
};

const LAST_ACTIVITY: FilterCapability = {
  operators: [ListFilterOperator.IsAnyOf, ListFilterOperator.IsBetween],
  includeEmpty: {
    [ListFilterOperator.IsAnyOf]: EXCLUDE_EMPTY,
    [ListFilterOperator.IsBetween]: KEEP_EMPTY,
  },
  values: Object.values(BranchListLastActiveRange),
};

const CHANGES: FilterCapability = {
  operators: [ListFilterOperator.IsBetween],
  includeEmpty: { [ListFilterOperator.IsBetween]: EXCLUDE_EMPTY },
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

const NO_FILTER: FilterCapability = { operators: [] };

const BRANCH_FIELDS: Readonly<Record<BranchListField, ListFieldCapability>> = {
  [BranchListField.Name]: { ...TEXT, sortable: true },
  [BranchListField.Owner]: { ...TEXT, sortable: true },
  [BranchListField.Sessions]: { ...NO_FILTER, sortable: true },
  [BranchListField.Changes]: { ...CHANGES, sortable: true },
  [BranchListField.Status]: { ...STATUS, sortable: true },
  [BranchListField.PullRequest]: { ...PULL_REQUEST, sortable: true },
  [BranchListField.LastActivity]: { ...LAST_ACTIVITY, sortable: true },
  [BranchListField.Repo]: { ...TEXT, sortable: true },
  [BranchListField.Priority]: { ...PRIORITY, sortable: true },
  [BranchListField.Tags]: { ...TEXT, sortable: false },
};

const BRANCH_LIST_CAPS = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  maxClauses: LIST_QUERY_MAX_CLAUSES,
  maxValuesPerClause: Math.min(
    BRANCH_LIST_MAX_FILTER_VALUES,
    LIST_QUERY_MAX_VALUES_PER_CLAUSE
  ),
  maxSortRules: 1,
} as const;

export const CLOUD_BRANCH_LIST_QUERY_CAPABILITY: ListQueryCapability = {
  ...BRANCH_LIST_CAPS,
  fields: BRANCH_FIELDS,
};

export const DESKTOP_BRANCH_LIST_QUERY_CAPABILITY: ListQueryCapability = {
  ...BRANCH_LIST_CAPS,
  fields: BRANCH_FIELDS,
};

export const CLOUD_BRANCH_KEYSET_LIST_QUERY_CAPABILITY: ListQueryCapability = {
  ...BRANCH_LIST_CAPS,
  maxSortRules: LIST_QUERY_MAX_SORT_RULES,
  fields: BRANCH_FIELDS,
};
