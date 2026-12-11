import type { BranchListFacetAvailability } from "./branch-list-contract.ts";

export const ListPageMode = {
  Keyset: "keyset",
} as const;
export type ListPageMode = (typeof ListPageMode)[keyof typeof ListPageMode];

export const ListPageView = {
  Rows: "rows",
  Groups: "groups",
} as const;
export type ListPageView = (typeof ListPageView)[keyof typeof ListPageView];

export const LIST_PAGE_CAPABILITY = "keyset_pagination_v1";

export const LIST_PAGE_CURSOR_MAX_LENGTH = 4096;

export const LIST_PAGE_GROUP_PARAM_MAX_LENGTH = 256;

export const LIST_PAGE_GROUP_KEY_MAX_LENGTH = 512;

export const LIST_PAGE_EMPTY_GROUP_KEY = "__empty__";

export const ListPageRefusal = {
  CursorMalformed: "list_page_cursor_malformed",
  CursorVersionUnsupported: "list_page_cursor_version_unsupported",
  CursorQueryMismatch: "list_page_cursor_query_mismatch",
  CursorAnchorChanged: "list_page_cursor_anchor_changed",
} as const;
export type ListPageRefusal =
  (typeof ListPageRefusal)[keyof typeof ListPageRefusal];

export type ListFacetOption = {
  value: string | null;
  count: number;
};

export type ListFacetResult = {
  availability: BranchListFacetAvailability;
  options: ListFacetOption[];
};

export type ListFacetCounts = Record<string, ListFacetResult>;

export type ListPageInfo = {
  capability: typeof LIST_PAGE_CAPABILITY;
  limit: number;
  now: string;
};

export type ListPage<Row> = {
  items: Row[];
  total?: number;
  nextCursor?: string;
  hasMore: boolean;
  facets?: ListFacetCounts;
  pageInfo: ListPageInfo;
};

export type ListGroupHeader = {
  key: string | null;
  count: number;
  label?: string;
  subgroups?: ListGroupHeader[];
};

export type ListPageGroups = {
  groups: ListGroupHeader[];
  total: number;
  pageInfo: ListPageInfo;
};
