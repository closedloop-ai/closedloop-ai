import {
  BranchListFilterFacet,
  BranchListSortKey,
} from "./branch-list-contract.ts";
import { branchStatusOrderingFor } from "./branch-status-order.ts";
import { ListSortRank } from "./list-query-expression.ts";
import { PRIORITY_ORDINAL } from "./search-query.ts";

export const SessionListField = {
  User: "user",
  Status: "status",
  Repo: "repo",
  Harness: "harness",
  Model: "model",
  Autonomy: "autonomy",
  Duration: "duration",
  Cost: "cost",
  Started: "started",
  Priority: "priority",
  Updated: "updated",
  LastActivity: "lastActivity",
  ChangePresence: "changePresence",
  PrAssociation: "prAssociation",
  Quality: "quality",
  ProjectIds: "projectIds",
  Assignee: "assignee",
} as const;
export type SessionListField =
  (typeof SessionListField)[keyof typeof SessionListField];

export const BranchListField = {
  ...BranchListSortKey,
  Tags: BranchListFilterFacet.Tags,
} as const;
export type BranchListField =
  (typeof BranchListField)[keyof typeof BranchListField];

export const BRANCH_LIST_FIELD_BY_FILTER_FACET = {
  [BranchListFilterFacet.Name]: BranchListField.Name,
  [BranchListFilterFacet.Owner]: BranchListField.Owner,
  [BranchListFilterFacet.Changes]: BranchListField.Changes,
  [BranchListFilterFacet.Status]: BranchListField.Status,
  [BranchListFilterFacet.PullRequest]: BranchListField.PullRequest,
  [BranchListFilterFacet.LastActive]: BranchListField.LastActivity,
  [BranchListFilterFacet.Repository]: BranchListField.Repo,
  [BranchListFilterFacet.Tags]: BranchListField.Tags,
  [BranchListFilterFacet.Priority]: BranchListField.Priority,
} as const satisfies Record<BranchListFilterFacet, BranchListField>;

export const LIST_QUERY_CUSTOM_FIELD_PREFIX = "customField:";

export const LIST_QUERY_SEMANTIC_SORT_RANKS = {
  [ListSortRank.PriorityOrdinal]: PRIORITY_ORDINAL,
  [ListSortRank.BranchStatusOrdering]: branchStatusOrderingFor,
} as const satisfies Record<
  Exclude<ListSortRank, typeof ListSortRank.Value>,
  unknown
>;
