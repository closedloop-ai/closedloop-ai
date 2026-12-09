import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/document-list-query-capabilities";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { documentCustomFieldIdFromColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import { genericArtifactFacetForKey } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  type ArtifactFilters,
  type CustomFieldFilter,
  updatedPresetMinutes,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import type { TableCollapsedGroups } from "@repo/app/shared/lib/table-collapsed-groups";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";

export type DocumentsKeysetViewState = {
  artifactKind?: KeysetArtifactKind;
  filters: ArtifactFilters;
  extensionFilters: Record<string, CustomFieldFilter>;
  customFieldTypes?: Readonly<Record<string, CustomFieldType>>;
  customFieldOptions?: Readonly<
    Record<string, readonly { id: string; name: string }[]>
  >;
  peopleOptions?: readonly { id: string; name: string }[];
  referenceOptions?: readonly { id: string; name: string }[];
  resolvedReferenceValues?: Readonly<
    Record<string, Readonly<Record<string, string>>>
  >;
  selectedReferenceFieldIds?: readonly string[];
  resolutionPending?: boolean;
  groupBy: string;
  secondaryGroupBy: string;
  sortBy: string | null;
  sortDir: "asc" | "desc";
  currentUserId: string;
  facetFields: readonly string[];
  collapsedGroups: TableCollapsedGroups;
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
  groupOrder: "asc" | "custom" | "desc";
  secondaryGroupOrder: "asc" | "custom" | "desc";
  layout: "list" | "board";
};

export function documentsKeysetQuery(
  state: DocumentsKeysetViewState,
  now: Date
): {
  expression: ListQueryExpression;
  groupBy?: string;
  secondaryGroupBy?: string;
  createdById?: string;
  assigneeId?: string;
  hideCompletedItems?: true;
  unresolved?: boolean;
} {
  const kind = state.artifactKind ?? ArtifactKind.Document;
  const extension = extensionFilterClauses(state);
  const filters = [
    ...builtInFilters(state.filters, kind, now),
    ...extension.filters,
  ];
  const sortField = serverSortField(state.sortBy);
  const expression: ListQueryExpression = {
    version: LIST_QUERY_EXPRESSION_VERSION,
    ...(filters.length === 0 ? {} : { filters }),
    ...(sortField === undefined
      ? {}
      : {
          sorts: [
            {
              field: sortField,
              direction:
                state.sortDir === "desc"
                  ? ListSortDirection.Desc
                  : ListSortDirection.Asc,
            },
          ],
        }),
  };
  return {
    expression,
    ...(extension.unresolved ? { unresolved: true } : {}),
    ...(state.filters.hideCompleted === true
      ? { hideCompletedItems: true }
      : {}),
    ...(state.groupBy === "none"
      ? {}
      : { groupBy: keysetField(state.groupBy) }),
    ...(state.groupBy === "none" || state.secondaryGroupBy === "none"
      ? {}
      : { secondaryGroupBy: keysetField(state.secondaryGroupBy) }),
    ...mineScope(state, kind),
  };
}

function mineScope(
  state: DocumentsKeysetViewState,
  kind: KeysetArtifactKind
): { createdById?: string; assigneeId?: string } {
  if (!(state.filters.mineOnly && state.currentUserId)) {
    return {};
  }
  return kind === ArtifactKind.Issue
    ? { assigneeId: state.currentUserId }
    : { createdById: state.currentUserId };
}

function keysetField(columnId: string): string {
  const customFieldId = documentCustomFieldIdFromColumnId(columnId);
  if (customFieldId !== null) {
    return `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${customFieldId}`;
  }
  switch (columnId) {
    case "name":
    case "title":
      return DocumentListField.Title;
    case "owner":
    case "assignee":
      return DocumentListField.Owner;
    case "status":
      return DocumentListField.StatusRoot;
    case "updated":
      return DocumentListField.Updated;
    case "slug":
      return DocumentListField.Slug;
    case "currentVersion":
      return DocumentListField.CurrentVersion;
    case "stackRank":
      return DocumentListField.StackRank;
    default:
      return columnId;
  }
}

function builtInFilters(
  selected: ArtifactFilters,
  kind: KeysetArtifactKind,
  now: Date
): ListFilterClause[] {
  const filters: ListFilterClause[] = [];
  if (selected.owners.length > 0) {
    const ids = selected.owners.filter(
      (owner) =>
        owner !== ARTIFACT_GROUP_NO_VALUE && owner !== UNASSIGNED_ASSIGNEE_LABEL
    );
    const includeEmpty = ids.length !== selected.owners.length;
    filters.push(
      ids.length === 0
        ? {
            field: DocumentListField.Owner,
            operator: ListFilterOperator.IsEmpty,
          }
        : {
            field: DocumentListField.Owner,
            operator: ListFilterOperator.IsAnyOf,
            values: ids,
            ...(includeEmpty ? { includeEmpty: true } : {}),
          }
    );
  }
  const statuses = selected.statuses.filter((status) =>
    genericArtifactFacetForKey([kind], status)
  );
  if (statuses.length > 0) {
    filters.push({
      field: DocumentListField.StatusKey,
      operator: ListFilterOperator.IsAnyOf,
      values: statuses,
    });
  }
  if (selected.tags.length > 0) {
    filters.push({
      field: DocumentListField.Tags,
      operator: ListFilterOperator.IsAnyOf,
      values: selected.tags,
    });
  }
  if (selected.favoritesOnly) {
    filters.push({
      field: DocumentListField.Favorites,
      operator: ListFilterOperator.IsNotEmpty,
    });
  }
  const updatedMinutes = updatedPresetMinutes(selected.updatedPreset);
  if (updatedMinutes !== null) {
    filters.push({
      field: DocumentListField.Updated,
      operator: ListFilterOperator.IsBetween,
      min: new Date(now.getTime() - updatedMinutes * 60_000).toISOString(),
    });
  }
  return filters;
}

function extensionFilterClauses(state: DocumentsKeysetViewState): {
  filters: ListFilterClause[];
  unresolved: boolean;
} {
  const filters: ListFilterClause[] = [];
  let unresolved = false;
  for (const [columnId, filter] of Object.entries(state.extensionFilters)) {
    const result = extensionFilterClause(columnId, filter, state);
    if (result.unresolved) {
      unresolved = true;
    }
    if (result.filter) {
      filters.push(result.filter);
    }
  }
  return { filters, unresolved };
}

function extensionFilterClause(
  columnId: string,
  filter: CustomFieldFilter,
  state: DocumentsKeysetViewState
): { filter?: ListFilterClause; unresolved?: boolean } {
  const field = keysetField(columnId);
  const values = (filter.selectedValues ?? []).filter(
    (value) => value !== ARTIFACT_GROUP_NO_VALUE
  );
  const includeEmpty = values.length !== (filter.selectedValues ?? []).length;
  if (values.length > 0) {
    const resolved =
      documentCustomFieldIdFromColumnId(columnId) === null
        ? [...values]
        : resolveSelectedValues(columnId, values, state);
    return resolved === null
      ? { unresolved: true }
      : {
          filter: {
            field,
            operator: ListFilterOperator.IsAnyOf,
            values: resolved,
            ...(includeEmpty ? { includeEmpty: true } : {}),
          },
        };
  }
  if (includeEmpty) {
    return { filter: { field, operator: ListFilterOperator.IsEmpty } };
  }
  if (filter.min === undefined && filter.max === undefined) {
    return {};
  }
  const fieldType = state.customFieldTypes?.[columnId];
  return {
    filter: {
      field,
      operator: ListFilterOperator.IsBetween,
      ...(filter.min === undefined
        ? {}
        : { min: customFieldRangeBound(filter.min, fieldType) }),
      ...(filter.max === undefined
        ? {}
        : { max: customFieldRangeBound(filter.max, fieldType) }),
      includeEmpty: true,
    },
  };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveSelectedValues(
  columnId: string,
  values: readonly string[],
  state: DocumentsKeysetViewState
): string[] | null {
  const type = state.customFieldTypes?.[columnId];
  if (type === CustomFieldType.Text) {
    return [...values];
  }
  if (
    type === CustomFieldType.Reference ||
    type === CustomFieldType.ReferenceMulti
  ) {
    const fieldId = documentCustomFieldIdFromColumnId(columnId) ?? "";
    if (state.selectedReferenceFieldIds?.includes(fieldId)) {
      return resolveKnownReferenceValues(
        values,
        state.resolvedReferenceValues?.[fieldId]
      );
    }
  }
  let options: readonly { id: string; name: string }[] | undefined;
  if (type === CustomFieldType.Enum || type === CustomFieldType.MultiEnum) {
    options = state.customFieldOptions?.[columnId];
  } else if (type === CustomFieldType.People) {
    options = state.peopleOptions;
  } else if (
    type === CustomFieldType.Reference ||
    type === CustomFieldType.ReferenceMulti
  ) {
    options = state.referenceOptions;
  }
  const ids: string[] = [];
  for (const value of values) {
    if (UUID_PATTERN.test(value)) {
      ids.push(value);
      continue;
    }
    const matches = options?.filter((option) => option.name === value) ?? [];
    const requiresUniqueName =
      type === CustomFieldType.People ||
      type === CustomFieldType.Reference ||
      type === CustomFieldType.ReferenceMulti;
    if (matches.length === 0 || (requiresUniqueName && matches.length !== 1)) {
      return null;
    }
    ids.push(...matches.map((option) => option.id));
  }
  return [...new Set(ids)];
}

function resolveKnownReferenceValues(
  values: readonly string[],
  resolvedValues: Readonly<Record<string, string>> | undefined
): string[] | null {
  if (resolvedValues === undefined) {
    return null;
  }
  const ids: string[] = [];
  for (const value of values) {
    if (!Object.hasOwn(resolvedValues, value)) {
      return null;
    }
    ids.push(resolvedValues[value]);
  }
  return [...new Set(ids)];
}

function customFieldRangeBound(
  bound: number,
  fieldType: CustomFieldType | undefined
): string {
  if (fieldType === CustomFieldType.Date && Number.isFinite(bound)) {
    const date = new Date(bound);
    if (Number.isFinite(date.getTime())) {
      return date.toISOString();
    }
  }
  return String(bound);
}

type KeysetArtifactKind =
  | typeof ArtifactKind.Document
  | typeof ArtifactKind.Issue;

function serverSortField(columnId: string | null): string | undefined {
  if (columnId === null) {
    return;
  }
  if (documentCustomFieldIdFromColumnId(columnId) !== null) {
    return keysetField(columnId);
  }
  const field = keysetField(columnId);
  const { fields } = CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY;
  return Object.hasOwn(fields, field) && fields[field].sortable
    ? field
    : undefined;
}
