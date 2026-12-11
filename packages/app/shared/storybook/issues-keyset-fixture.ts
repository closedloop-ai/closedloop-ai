import { toArtifactStatusFromIssue } from "@repo/api/src/types/artifact-status-mapping";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";

export function issuesKeysetFixtureRead(
  issues: readonly DocumentWithProject[],
  searchParams: URLSearchParams,
  now: string
): unknown {
  if (searchParams.get("pageMode") !== ListPageMode.Keyset) {
    return issues;
  }
  const pageInfo = {
    capability: LIST_PAGE_CAPABILITY,
    limit: Number(searchParams.get("limit")),
    now,
  };
  const groupBy = searchParams.get("groupBy");
  if (searchParams.get("view") === ListPageView.Groups) {
    return {
      groups: groupHeaders(issues, groupBy),
      total: issues.length,
      pageInfo,
    };
  }
  const groupKey = searchParams.get("groupKey");
  const items =
    groupKey === null
      ? issues
      : issues.filter(
          (row) =>
            (issueGroupKey(row, groupBy) ?? LIST_PAGE_EMPTY_GROUP_KEY) ===
            groupKey
        );
  return { items, total: items.length, hasMore: false, pageInfo };
}

function issueGroupKey(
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
      return toArtifactStatusFromIssue(issue.status).root;
  }
}

type GroupHeader = { key: string | null; count: number; label?: string };

function groupHeaders(
  issues: readonly DocumentWithProject[],
  groupBy: string | null
): GroupHeader[] {
  const byProject = groupBy === DocumentListField.Project;
  const groups = new Map<string | null, GroupHeader>();
  for (const row of issues) {
    const key = issueGroupKey(row, groupBy);
    const group = groups.get(key) ?? { key, count: 0 };
    group.count += 1;
    if (byProject && group.label === undefined && row.project) {
      group.label = row.project.name;
    }
    groups.set(key, group);
  }
  const headers = [...groups.values()];
  return byProject ? headers.sort(compareProjectHeaders) : headers;
}

function compareProjectHeaders(a: GroupHeader, b: GroupHeader): number {
  if (a.key === null || b.key === null) {
    return Number(a.key === null) - Number(b.key === null);
  }
  return (
    (a.label ?? a.key).localeCompare(b.label ?? b.key) ||
    a.key.localeCompare(b.key)
  );
}
