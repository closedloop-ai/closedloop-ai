import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  type ListFacetCounts,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  ISSUE_PRIORITY_COLUMN_ID,
  ISSUE_PROJECT_COLUMN_ID,
} from "@repo/app/artifacts/components/artifact-list-model";
import {
  createMockDocument,
  TEST_USER,
} from "@repo/app/shared/test-fixtures/documents";

/**
 * ISS-13931: a fake `GET /documents` for the grouped Issues list on both
 * shells. It answers the offset page, the keyset groups read, each cell's
 * keyset pages and (ISS-13707) the flat keyset walk, and records every
 * request so a test can prove that no read asked for the whole population.
 * `facets` answers the one-row facet read (ISS-14755).
 */
export function createIssuesGroupedPagingApi(facets?: ListFacetCounts) {
  const requests: URLSearchParams[] = [];
  const get = (path: string): Promise<unknown> => {
    const params = new URL(path, "https://api.test").searchParams;
    requests.push(params);
    return Promise.resolve(issuesResponse(params, facets));
  };
  return { get, requests };
}

export const ISSUES_GROUPINGS = [
  {
    column: "Status",
    field: DocumentListField.StatusRoot,
  },
  { column: "Owner", field: DocumentListField.Owner },
  { column: "Priority", field: DocumentListField.Priority },
  { column: "Project", field: DocumentListField.Project },
] as const;

export const ISSUES_GROUPING_COLUMNS_QUERY = `columns=${[
  DocumentListField.Owner,
  DocumentListField.Status,
  DocumentListField.Updated,
  ISSUE_PRIORITY_COLUMN_ID,
  ISSUE_PROJECT_COLUMN_ID,
].join(",")}`;

export function unboundedRequests(
  requests: readonly URLSearchParams[]
): string[] {
  return requests
    .filter((params) => {
      const limit = Number(params.get("limit"));
      return !(limit > 0 && limit <= ISSUES_PAGE_LIMIT_CEILING);
    })
    .map((params) => params.toString());
}

const ISSUES_PAGE_LIMIT_CEILING = 100;

export const ISSUES_GROUPED_PROJECT = {
  id: "project-apollo",
  name: "Apollo",
} as const;

const OWNED_ISSUE = createMockDocument({
  assignee: TEST_USER,
  assigneeId: TEST_USER.id,
  id: "issue-owned",
  priority: Priority.High,
  project: { ...ISSUES_GROUPED_PROJECT },
  projectId: ISSUES_GROUPED_PROJECT.id,
  slug: "ISS-1",
  status: IssueStatus.Todo,
  title: "Owned issue",
  type: DocumentType.Feature,
});
const UNSET_ISSUE = createMockDocument({
  assignee: null,
  assigneeId: null,
  id: "issue-unset",
  priority: null,
  slug: "ISS-2",
  status: IssueStatus.InProgress,
  title: "Unassigned issue",
  type: DocumentType.Feature,
});

export const FLAT_NEXT_CURSOR = "issues-flat-page-2";

const PAGE_INFO = {
  capability: LIST_PAGE_CAPABILITY,
  limit: 25,
  now: "2026-11-10T00:00:00.000Z",
};

function issuesResponse(
  params: URLSearchParams,
  facets: ListFacetCounts | undefined
): unknown {
  if (params.get("pageMode") !== ListPageMode.Keyset) {
    const items = [OWNED_ISSUE, UNSET_ISSUE];
    return params.has("limit")
      ? {
          items,
          total: items.length,
          limit: Number(params.get("limit")),
          offset: 0,
          hasMore: false,
          appliedTypes: params.getAll("types"),
        }
      : items;
  }
  const groupBy = params.get("groupBy");
  if (params.get("view") === ListPageView.Groups) {
    return {
      groups: [
        {
          key: groupKey(OWNED_ISSUE, groupBy),
          count: 6000,
          ...(groupBy === DocumentListField.Project
            ? { label: ISSUES_GROUPED_PROJECT.name }
            : {}),
        },
        { key: groupKey(UNSET_ISSUE, groupBy), count: 7384 },
      ],
      total: 13_384,
      pageInfo: PAGE_INFO,
    };
  }
  const requested = params.get("groupKey");

  if (requested === null && Number(params.get("limit")) > 1) {
    return params.get("cursor") === FLAT_NEXT_CURSOR
      ? { items: [UNSET_ISSUE], hasMore: false, pageInfo: PAGE_INFO }
      : {
          items: [OWNED_ISSUE],
          hasMore: true,
          nextCursor: FLAT_NEXT_CURSOR,
          total: 2,
          pageInfo: PAGE_INFO,
        };
  }
  if (requested === null) {
    return {
      items: [],
      hasMore: false,
      pageInfo: PAGE_INFO,
      ...(facets ? { facets } : {}),
    };
  }
  const items = [OWNED_ISSUE, UNSET_ISSUE].filter(
    (issue) =>
      (groupKey(issue, groupBy) ?? LIST_PAGE_EMPTY_GROUP_KEY) === requested
  );
  return { items, hasMore: false, pageInfo: PAGE_INFO };
}

function groupKey(
  issue: DocumentWithProject,
  groupBy: string | null
): string | null {
  switch (groupBy) {
    case DocumentListField.Owner:
      return issue.assigneeId ?? null;
    case DocumentListField.Priority:
      return issue.priority ?? null;
    case DocumentListField.Project:
      return issue.projectId ?? null;
    default:
      return issue === OWNED_ISSUE
        ? ARTIFACT_STATUS_ROOT.Todo
        : ARTIFACT_STATUS_ROOT.InProgress;
  }
}
