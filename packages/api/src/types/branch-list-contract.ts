import type { BranchListResponse, BranchRow } from "./branch.ts";
import type { ListGroupHeader, ListPage } from "./list-page-contract.ts";
import type { PriorityFilterValue } from "./priority-filter.ts";

/** The numbered or cursor-backed window of a Branches list request. */
export type BranchListPageWindow = {
  limit?: number;
  offset?: number;
  /** Producer-issued continuation for the next server page of the same read. */
  offsetCursor?: string;
  /** Omission preserves the complete-corpus path. */
  pageMode?: BranchListPageMode;
};

export const BRANCH_LIST_SERVER_PAGE_SIZE = 20;
export const BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS = [
  BRANCH_LIST_SERVER_PAGE_SIZE,
  25,
  50,
  100,
  250,
  500,
] as const;
export const BRANCH_LIST_SERVER_PAGE_SIZE_MAX = Math.max(
  ...BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS
);
export type BranchListServerPageSize =
  (typeof BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS)[number];
export const BRANCH_LIST_MAX_FILTER_VALUES = 100;
export const BRANCH_LIST_MAX_FILTER_VALUE_LENGTH = 200;
export const BRANCH_LIST_MAX_OFFSET = Number.MAX_SAFE_INTEGER;

/** Shape of the versioned offset continuation accepted by the bounded read. */
export const BRANCH_LIST_OFFSET_CURSOR_PATTERN =
  /^v1:[0-9a-f]{64}:[0-9]{1,16}:[0-9]{1,16}$/;
export const BRANCH_LIST_INVALID_PAGE_RESPONSE_CODE =
  "BRANCHES_INVALID_SERVER_PAGE_RESPONSE";

export const BranchListPageMode = {
  Server: "server",
} as const;
export type BranchListPageMode =
  (typeof BranchListPageMode)[keyof typeof BranchListPageMode];

export const BranchListCapability = {
  ServerPaginationV1: "server_pagination_v1",
} as const;
export type BranchListCapability =
  (typeof BranchListCapability)[keyof typeof BranchListCapability];

export const BranchListSortKey = {
  Name: "name",
  Owner: "owner",
  Sessions: "sessions",
  Changes: "changes",
  Status: "status",
  PullRequest: "pr",
  LastActivity: "lastActivity",
  Repo: "repo",
  Priority: "priority",
} as const;
export type BranchListSortKey =
  (typeof BranchListSortKey)[keyof typeof BranchListSortKey];

export const BranchListSortDirection = {
  Asc: "asc",
  Desc: "desc",
} as const;
export type BranchListSortDirection =
  (typeof BranchListSortDirection)[keyof typeof BranchListSortDirection];

export const BranchListFilterFacet = {
  Name: "name",
  Owner: "owner",
  Changes: "changes",
  Status: "status",
  PullRequest: "pullRequest",
  LastActive: "lastActive",
  Repository: "repository",
  Tags: "tags",
  Priority: "priority",
} as const;
export type BranchListFilterFacet =
  (typeof BranchListFilterFacet)[keyof typeof BranchListFilterFacet];

export const BranchListPullRequestPresence = {
  Linked: "linked",
  None: "none",
} as const;
export type BranchListPullRequestPresence =
  (typeof BranchListPullRequestPresence)[keyof typeof BranchListPullRequestPresence];

export const BranchListLastActiveRange = {
  WithinLastHour: "within-last-hour",
  OneToSixHours: "one-to-six-hours",
  SevenToTwentyFourHours: "seven-to-twenty-four-hours",
  OneDayOrMore: "one-day-or-more",
} as const;
export type BranchListLastActiveRange =
  (typeof BranchListLastActiveRange)[keyof typeof BranchListLastActiveRange];

export const BranchListFacetAvailability = {
  Complete: "complete",
  Incomplete: "incomplete",
  Unavailable: "unavailable",
} as const;
export type BranchListFacetAvailability =
  (typeof BranchListFacetAvailability)[keyof typeof BranchListFacetAvailability];

export type BranchListFacetOption = {
  id: string;
  label: string;
  count: number;
};

export type BranchListFacetResult = {
  availability: BranchListFacetAvailability;
  options: BranchListFacetOption[];
};

export type BranchListFacets = {
  names: BranchListFacetResult;
  owners: BranchListFacetResult;
  collaborators: BranchListFacetResult;
  statuses: BranchListFacetResult;
  pullRequests: BranchListFacetResult;
  lastActiveRanges: BranchListFacetResult;
  repositories: BranchListFacetResult;
  tags: BranchListFacetResult;
};

export type BranchListPageInfo = {
  capability: typeof BranchListCapability.ServerPaginationV1;
  limit: BranchListServerPageSize;
  offset: number;
  requestedOffset: number;
  now: string;
  /** Omitted by older producers. A current producer omits the cursor at the end. */
  continuation?: { nextCursor?: string };
};

export type BranchListEvaluationClockResponse = {
  evaluationNow: string;
  statusOrdering?: string;
};

export type BranchListStatusOrderingResponse = Pick<
  BranchListEvaluationClockResponse,
  "statusOrdering"
>;

export type BranchServerPageQuery = {
  pageMode: typeof BranchListPageMode.Server;
  limit: BranchListServerPageSize;
  offset: number;
  offsetCursor?: string;
  startDate?: string;
  endDate?: string;
  names?: string[];
  owners?: string[];
  statuses?: string[];
  pullRequests?: BranchListPullRequestPresence[];
  lastActiveRanges?: BranchListLastActiveRange[];
  repositories?: string[];
  tags?: string[];
  priorities?: PriorityFilterValue[];
  locMin?: number;
  locMax?: number;
  search?: string;
  sortKey: BranchListSortKey;
  sortDir: BranchListSortDirection;
};

export function isBranchListServerPageSize(
  value: number
): value is BranchListServerPageSize {
  return BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS.includes(
    value as BranchListServerPageSize
  );
}

export const BRANCH_LIST_MAX_SEARCH_LENGTH = 200;

export function normalizeBranchListSearch(
  raw: string | undefined
): string | undefined {
  const term = raw?.slice(0, BRANCH_LIST_MAX_SEARCH_LENGTH).trim();
  return term ? term : undefined;
}

export const RETIRED_BRANCH_LIST_COLLABORATORS_FILTER = "collaborators";

export function retiredBranchListCollaboratorsFacet(): BranchListFacetResult {
  return { availability: BranchListFacetAvailability.Unavailable, options: [] };
}

export const BranchListGroupField = {
  Owner: BranchListFilterFacet.Owner,
  Repository: BranchListFilterFacet.Repository,
  Status: BranchListFilterFacet.Status,
  Priority: BranchListFilterFacet.Priority,
} as const;
export type BranchListGroupField =
  (typeof BranchListGroupField)[keyof typeof BranchListGroupField];

export const BRANCH_LIST_GROUPS_PATH = "/branches/groups";

export type BranchListGrouping = {
  groupBy: BranchListGroupField;
  secondaryGroupBy?: BranchListGroupField;
};

export type BranchListGroupsResponse = {
  groups: ListGroupHeader[];
  total: number;
  pageInfo: { now: string };
};

export type BranchKeysetListPage = ListPage<BranchRow> &
  Partial<
    Pick<
      BranchListResponse,
      | "lastActiveCohort"
      | "lifetimeSessionCostUsd"
      | "sessionBranchCount"
      | "sessionCostUsd"
      | "viewerScope"
    >
  >;
