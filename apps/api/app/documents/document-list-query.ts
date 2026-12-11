import {
  ArtifactSubtypeInput,
  normalizeArtifactSubtype,
} from "@repo/api/src/types/artifact";
import {
  type ArtifactDateWindow,
  type ArtifactDateWindowParams,
  resolveArtifactDateWindow,
} from "@repo/api/src/types/artifact-date-filter";
import { ArtifactGroupByMode } from "@repo/api/src/types/artifact-group-by-mode";
import {
  type AssignedTreeSort,
  AssignedTreeSortDirection,
  type AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import {
  DOCUMENT_LIST_MAX_LIMIT,
  DOCUMENT_LIST_MAX_RECENCY_DAYS,
  DOCUMENT_LIST_MIN_RECENCY_DAYS,
  DocumentListRecency,
  DocumentType,
  type DocumentWithProject,
  type FindDocumentsOptions,
  normalizeDocumentType,
} from "@repo/api/src/types/document";
import type { DocumentMetricScopeFilters } from "@repo/api/src/types/document-metric-scope";
import type { Prisma } from "@repo/database";

export function resolveDocumentListTake(
  limit: number | undefined
): number | undefined {
  if (limit === undefined) {
    return undefined;
  }
  return Math.max(1, Math.min(limit, DOCUMENT_LIST_MAX_LIMIT));
}

export function resolveDocumentListSkip(
  take: number | undefined,
  offset: number | undefined
): number | undefined {
  if (take === undefined) {
    return undefined;
  }
  if (offset === undefined) {
    return 0;
  }
  return Math.max(0, offset);
}

export function resolveDocumentListHasMore(
  offset: number,
  pageCount: number,
  total: number
): boolean {
  return offset + pageCount < total;
}

export function resolveDocumentListRecencyDays(
  options: Pick<FindDocumentsOptions, "recencyDays">
): number | undefined {
  const { recencyDays } = options;
  if (recencyDays === undefined || recencyDays === DocumentListRecency.All) {
    return undefined;
  }
  return Math.max(
    DOCUMENT_LIST_MIN_RECENCY_DAYS,
    Math.min(recencyDays, DOCUMENT_LIST_MAX_RECENCY_DAYS)
  );
}

export function attachCustomFieldValues(
  documents: DocumentWithProject[],
  values: CustomFieldValueDetail[]
): DocumentWithProject[] {
  const valuesByEntityId = new Map<string, CustomFieldValueDetail[]>();
  for (const value of values) {
    const list = valuesByEntityId.get(value.entityId);
    if (list) {
      list.push(value);
    } else {
      valuesByEntityId.set(value.entityId, [value]);
    }
  }
  return documents.map((document) => ({
    ...document,
    customFields: valuesByEntityId.get(document.id) ?? [],
  }));
}

type AssertTrue<T extends true> = T;

export type RecencyAnchorIsNonNullable = AssertTrue<
  [Prisma.ArtifactModel["updatedAt"]] extends [Date] ? true : false
>;
export type CreatedAtIsNonNullable = AssertTrue<
  [Prisma.ArtifactModel["createdAt"]] extends [Date] ? true : false
>;
export type ArtifactHasNoSoftDeleteColumn = AssertTrue<
  "deletedAt" extends keyof Prisma.ArtifactModel ? false : true
>;

export function buildDocumentTypeFilter(
  options: Pick<FindDocumentsOptions, "type" | "types">
) {
  const types = resolveRequestedDocumentTypes(options);
  if (types === undefined) {
    return {};
  }
  if (options.types && options.types.length > 0) {
    return { subtype: { in: storedSubtypesFor(types) } };
  }
  const stored = storedSubtypesFor(types);
  return { subtype: stored.length === 1 ? stored[0] : { in: stored } };
}

export function resolveRequestedDocumentTypes(
  options: Pick<FindDocumentsOptions, "type" | "types">
): string[] | undefined {
  const type =
    options.type === undefined
      ? undefined
      : normalizeDocumentType(options.type);
  if (options.types && options.types.length > 0) {
    const types = [...new Set(options.types.map(normalizeDocumentType))];
    return type === undefined ? types : types.filter((value) => value === type);
  }
  return type === undefined ? undefined : [type];
}

function storedSubtypesFor(types: readonly string[]): ArtifactSubtypeInput[] {
  const requested = new Set<string>(types);
  return Object.values(ArtifactSubtypeInput).filter((spelling) =>
    requested.has(normalizeArtifactSubtype(spelling))
  );
}

export type DocumentListScopeConstraints = Pick<
  DocumentMetricScopeFilters,
  "assigneeIds" | "includeUnassigned"
> & { viewerUserId?: string };

export function withResolvedSort<T extends ArtifactListSortParams>(
  query: T
): Omit<T, keyof ArtifactListSortParams> & { sort?: AssignedTreeSort } {
  const { sortBy: _by, sortDir: _dir, ...rest } = query;
  if (query.sortBy === undefined) {
    return rest;
  }
  return {
    ...rest,
    sort: {
      direction: query.sortDir ?? AssignedTreeSortDirection.Asc,
      key: query.sortBy,
    },
  };
}

export function withResolvedGrouping<
  T extends { groupBy?: ArtifactGroupByMode },
>(
  query: T
): Omit<T, "groupBy"> & {
  groupBy?: Exclude<ArtifactGroupByMode, typeof ArtifactGroupByMode.None>;
} {
  const { groupBy, ...rest } = query;
  if (groupBy === undefined || groupBy === ArtifactGroupByMode.None) {
    return rest;
  }
  return { ...rest, groupBy };
}

export type ArtifactListSortParams = {
  sortBy?: AssignedTreeSortKey;
  sortDir?: AssignedTreeSortDirection;
};

export function withResolvedDateWindow<T extends ArtifactDateWindowParams>(
  query: T
): Omit<T, keyof ArtifactDateWindowParams> & {
  dateWindow?: ArtifactDateWindow;
} {
  const { dateField: _field, dateFrom: _from, dateTo: _to, ...rest } = query;
  const dateWindow = resolveArtifactDateWindow(query);
  return dateWindow === undefined ? rest : { ...rest, dateWindow };
}

export function readsOnlyIssues(
  options: Pick<FindDocumentsOptions, "type" | "types">
): boolean {
  const types = resolveRequestedDocumentTypes(options);
  return (
    types !== undefined &&
    types.length > 0 &&
    types.every((type) => type === DocumentType.Feature)
  );
}
