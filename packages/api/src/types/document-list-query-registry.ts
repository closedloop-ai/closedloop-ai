export const DocumentListField = {
  Title: "title",
  Slug: "slug",
  Type: "type",
  Status: "status",
  StatusKey: "statusKey",
  StatusRoot: "statusRoot",
  CurrentVersion: "currentVersion",
  Priority: "priority",
  Owner: "owner",
  CreatedBy: "createdBy",
  Updated: "updated",
  Created: "created",
  StackRank: "stackRank",
  Tags: "tags",
  Favorites: "favorites",
  Project: "project",
} as const;
export type DocumentListField =
  (typeof DocumentListField)[keyof typeof DocumentListField];

export const DOCUMENT_LIST_FIELD_BY_LEGACY_PARAM: ReadonlyMap<
  string,
  DocumentListField
> = new Map<string, DocumentListField>([
  ["status", DocumentListField.Status],
  ["priority", DocumentListField.Priority],
  ["assigneeIds", DocumentListField.Owner],
  ["includeUnassigned", DocumentListField.Owner],
  ["tagIds", DocumentListField.Tags],
  ["favoritesOnly", DocumentListField.Favorites],
]);

export const DOCUMENT_LIST_KEYSET_RETIRED_PARAMS: ReadonlySet<string> = new Set(
  [
    "offset",
    "includeTotal",
    "pageIndex",
    "sortBy",
    "sortDir",
    "customFieldSortId",
    "customFieldSortDir",
    "customFieldFilters",
    "dateField",
    "dateFrom",
    "dateTo",
  ]
);
