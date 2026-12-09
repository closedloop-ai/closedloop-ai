import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import type { IssueStatus } from "@repo/api/src/types/document";

export type BoardRawSql = { sql: string; values: readonly unknown[] };

export function boardRawSqlKind(query: BoardRawSql) {
  if (query.sql.includes('AS "statusJson"')) {
    return "optional-status";
  }
  if (query.sql.includes("ordered AS")) {
    return "aggregate";
  }
  if (query.sql.includes("OFFSET")) {
    return "page";
  }
  return "descendants";
}

export function boardPageArtifact(
  id: string,
  status: IssueStatus,
  order: number,
  scope: { organizationId: string; projectId: string }
) {
  const timestamp = new Date(Date.UTC(2026, 9, 19, 0, 0, 0, order));
  return {
    assignee: null,
    assigneeId: null,
    createdAt: timestamp,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id,
    name: id,
    organizationId: scope.organizationId,
    priority: Priority.Medium,
    projectId: scope.projectId,
    slug: `ISS-${order}`,
    sortOrder: order * 1024,
    status,
    subtype: ArtifactSubtype.Feature,
    tagArtifacts: [],
    type: ArtifactType.Document,
    updatedAt: timestamp,
  };
}
