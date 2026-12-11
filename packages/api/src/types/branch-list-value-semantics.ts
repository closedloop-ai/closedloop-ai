import {
  BranchListFilterFacet,
  BranchListSortKey,
} from "./branch-list-contract.ts";
import {
  type ListQueryFieldValueSemantics,
  ListQueryFilterDisposition,
  ListQueryOperandCase,
  ListQueryOperandDisposition,
  ListQuerySortDisposition,
} from "./list-query-value-semantics.ts";

export const BRANCH_LIST_OPERAND_SEMANTICS: Readonly<
  Record<
    Exclude<ListQueryOperandCase, typeof ListQueryOperandCase.Blank>,
    ListQueryOperandDisposition
  >
> = {
  [ListQueryOperandCase.Malformed]: ListQueryOperandDisposition.Refuse,
  [ListQueryOperandCase.Unknown]: ListQueryOperandDisposition.Refuse,
  [ListQueryOperandCase.Retired]: ListQueryOperandDisposition.Ignore,
};

export type BranchListBlankOperand =
  | "limit"
  | "offset"
  | "offsetCursor"
  | "listSnapshot"
  | "pageMode"
  | "names"
  | "owners"
  | "statuses"
  | "pullRequests"
  | "lastActiveRanges"
  | "repositories"
  | "tags"
  | "priorities"
  | "sortKey"
  | "sortDir"
  | "repo"
  | "repository"
  | "status"
  | "search"
  | "startDate"
  | "endDate"
  | "projectId"
  | "contributorUserId"
  | "sessionPresence"
  | "locMin"
  | "locMax";

export const BRANCH_LIST_BLANK_OPERAND_SEMANTICS: Readonly<
  Record<BranchListBlankOperand, ListQueryOperandDisposition>
> = {
  limit: ListQueryOperandDisposition.Refuse,
  offset: ListQueryOperandDisposition.TreatAsAbsent,
  offsetCursor: ListQueryOperandDisposition.Refuse,
  listSnapshot: ListQueryOperandDisposition.Refuse,
  pageMode: ListQueryOperandDisposition.Refuse,
  names: ListQueryOperandDisposition.Refuse,
  owners: ListQueryOperandDisposition.Refuse,
  statuses: ListQueryOperandDisposition.Refuse,
  pullRequests: ListQueryOperandDisposition.Refuse,
  lastActiveRanges: ListQueryOperandDisposition.Refuse,
  repositories: ListQueryOperandDisposition.Refuse,
  tags: ListQueryOperandDisposition.Refuse,
  priorities: ListQueryOperandDisposition.Refuse,
  sortKey: ListQueryOperandDisposition.Refuse,
  sortDir: ListQueryOperandDisposition.Refuse,
  repo: ListQueryOperandDisposition.Refuse,
  repository: ListQueryOperandDisposition.Refuse,
  status: ListQueryOperandDisposition.Refuse,
  search: ListQueryOperandDisposition.Refuse,
  startDate: ListQueryOperandDisposition.Refuse,
  endDate: ListQueryOperandDisposition.Refuse,
  projectId: ListQueryOperandDisposition.Refuse,
  contributorUserId: ListQueryOperandDisposition.Refuse,
  sessionPresence: ListQueryOperandDisposition.Refuse,
  locMin: ListQueryOperandDisposition.TreatAsAbsent,
  locMax: ListQueryOperandDisposition.TreatAsAbsent,
};

export const BRANCH_LIST_FILTER_VALUE_SEMANTICS: Readonly<
  Record<BranchListFilterFacet, ListQueryFieldValueSemantics>
> = {
  [BranchListFilterFacet.Name]: {
    missing: ListQueryFilterDisposition.Total,
    unavailable: ListQueryFilterDisposition.Total,
    evidence: "branch_detail.branch_name is NOT NULL",
  },
  [BranchListFilterFacet.Owner]: {
    missing: ListQueryFilterDisposition.Selectable,
    unavailable: ListQueryFilterDisposition.Selectable,
    evidence: "branchListIdentityColumnsSql coalesces to the unattributed key",
  },
  [BranchListFilterFacet.Changes]: {
    missing: ListQueryFilterDisposition.Exclude,
    unavailable: ListQueryFilterDisposition.Exclude,
    evidence: "branchListLocRangeSql requires loc_change IS NOT NULL",
  },
  [BranchListFilterFacet.Status]: {
    missing: ListQueryFilterDisposition.Total,
    unavailable: ListQueryFilterDisposition.Total,
    evidence: "branchListStatusSql ends in an ELSE arm",
  },
  [BranchListFilterFacet.PullRequest]: {
    missing: ListQueryFilterDisposition.Selectable,
    unavailable: ListQueryFilterDisposition.Selectable,
    evidence: "branchListPullRequestPresenceSql emits the none member",
  },
  [BranchListFilterFacet.LastActive]: {
    missing: ListQueryFilterDisposition.Exclude,
    unavailable: ListQueryFilterDisposition.Exclude,
    evidence: "last_active_range is NULL and no offered option matches it",
  },
  [BranchListFilterFacet.Repository]: {
    missing: ListQueryFilterDisposition.Selectable,
    unavailable: ListQueryFilterDisposition.Selectable,
    evidence:
      "branchListRepositorySql coalesces to the unknown-repository label",
  },
  [BranchListFilterFacet.Tags]: {
    missing: ListQueryFilterDisposition.Exclude,
    unavailable: ListQueryFilterDisposition.Exclude,
    evidence: "tag_ids coalesces to an empty array, which overlaps nothing",
  },
  [BranchListFilterFacet.Priority]: {
    missing: ListQueryFilterDisposition.Selectable,
    unavailable: ListQueryFilterDisposition.Selectable,
    evidence: "splitPriorityFilter offers the unset token as its own member",
  },
};

export const BRANCH_LIST_DATE_WINDOW_VALUE_SEMANTICS: ListQueryFieldValueSemantics =
  {
    missing: ListQueryFilterDisposition.Retain,
    unavailable: ListQueryFilterDisposition.Retain,
    evidence: "branchListDateWindowSql ORs last_active_at IS NULL",
  };

export const BRANCH_LIST_SORT_VALUE_SEMANTICS: Readonly<
  Record<BranchListSortKey, ListQuerySortDisposition>
> = {
  [BranchListSortKey.Name]: ListQuerySortDisposition.Last,
  [BranchListSortKey.Owner]: ListQuerySortDisposition.Last,
  [BranchListSortKey.Sessions]: ListQuerySortDisposition.Last,
  [BranchListSortKey.Changes]: ListQuerySortDisposition.Last,
  [BranchListSortKey.Status]: ListQuerySortDisposition.Last,
  [BranchListSortKey.PullRequest]: ListQuerySortDisposition.Last,
  [BranchListSortKey.LastActivity]: ListQuerySortDisposition.Last,
  [BranchListSortKey.Repo]: ListQuerySortDisposition.Last,
  [BranchListSortKey.Priority]: ListQuerySortDisposition.Last,
};
