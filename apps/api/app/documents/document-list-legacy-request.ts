import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { AssignedTreeSortKey } from "@repo/api/src/types/assigned-tree-sort";
import {
  CustomFieldFilterOperator,
  CustomFieldSortDirection,
} from "@repo/api/src/types/custom-field-list-query";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import type { DocumentListScope } from "./document-list-definition";
import type { DocumentListQueryOptions } from "./document-list-options";

export type DocumentListLegacyRequest = {
  scope: DocumentListScope;
  expression: ListQueryExpression;
  search?: string;
};

export function documentListLegacyRequest(
  options: Omit<DocumentListQueryOptions, "limit" | "offset">
): DocumentListLegacyRequest {
  const filters = legacyFilterClauses(options);
  const sorts = legacySortRules(options);
  const search = options.search?.trim();
  return {
    scope: {
      organizationId: options.organizationId,
      viewerUserId: options.viewerUserId,
      artifactIds: options.artifactIds,
      type: options.type,
      types: options.types ? [...options.types] : undefined,
      projectId: options.projectId,
      unassignedProject: options.unassignedProject,
      assigneeId: options.assigneeId,
      createdById: options.createdById,
      recencyDays: options.recencyDays,
      includeArchivedProjects: options.includeArchivedProjects,
      hideCompletedItems: options.hideCompletedItems,
    },
    expression: {
      version: LIST_QUERY_EXPRESSION_VERSION,
      ...(filters.length > 0 ? { filters } : {}),
      ...(sorts.length > 0 ? { sorts } : {}),
    },
    ...(search ? { search } : {}),
  };
}

export const DOCUMENT_LIST_FIELD_BY_LEGACY_SORT_KEY: Readonly<
  Record<AssignedTreeSortKey, DocumentListField>
> = {
  [AssignedTreeSortKey.Title]: DocumentListField.Title,
  [AssignedTreeSortKey.Type]: DocumentListField.Type,
  [AssignedTreeSortKey.Updated]: DocumentListField.Updated,
  [AssignedTreeSortKey.Assignee]: DocumentListField.Owner,
  [AssignedTreeSortKey.Slug]: DocumentListField.Slug,
  [AssignedTreeSortKey.Status]: DocumentListField.Status,
  [AssignedTreeSortKey.Priority]: DocumentListField.Priority,
};

function legacyFilterClauses(
  options: Omit<DocumentListQueryOptions, "limit" | "offset">
): ListFilterClause[] {
  const filters: ListFilterClause[] = [];
  if (options.status && options.status.length > 0) {
    filters.push(anyOf(DocumentListField.Status, [...options.status]));
  }
  if (options.priority && options.priority.length > 0) {
    filters.push(anyOf(DocumentListField.Priority, [...options.priority]));
  }
  if (options.tagIds && options.tagIds.length > 0) {
    filters.push(anyOf(DocumentListField.Tags, [...options.tagIds]));
  }
  if (options.favoritesOnly) {
    filters.push({
      field: DocumentListField.Favorites,
      operator: ListFilterOperator.IsNotEmpty,
    });
  }
  const owner = ownerClause(options);
  if (owner) {
    filters.push(owner);
  }
  if (options.dateWindow) {
    filters.push({
      field:
        options.dateWindow.field === ArtifactDateField.CreatedAt
          ? DocumentListField.Created
          : DocumentListField.Updated,
      operator: ListFilterOperator.IsBetween,
      min: options.dateWindow.from.toISOString(),
      max: options.dateWindow.to.toISOString(),
    });
  }
  for (const facet of options.customFieldFilters ?? []) {
    const field = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${facet.fieldId}`;
    filters.push(
      facet.operator === CustomFieldFilterOperator.IsAnyOf
        ? anyOf(field, facet.values ?? [])
        : { field, operator: facet.operator }
    );
  }
  return filters;
}

function ownerClause(
  options: Pick<DocumentListQueryOptions, "assigneeIds" | "includeUnassigned">
): ListFilterClause | undefined {
  const owners = [...new Set(options.assigneeIds ?? [])];
  if (owners.length > 0) {
    return {
      ...anyOf(DocumentListField.Owner, owners),
      ...(options.includeUnassigned ? { includeEmpty: true } : {}),
    };
  }
  if (options.includeUnassigned) {
    return {
      field: DocumentListField.Owner,
      operator: ListFilterOperator.IsEmpty,
    };
  }
  return undefined;
}

function legacySortRules(
  options: Pick<DocumentListQueryOptions, "sort" | "customFieldSort">
): ListSortRule[] {
  if (options.customFieldSort) {
    return [
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${options.customFieldSort.fieldId}`,
        direction: options.customFieldSort.direction,
      },
    ];
  }
  if (options.sort) {
    return [
      {
        field: DOCUMENT_LIST_FIELD_BY_LEGACY_SORT_KEY[options.sort.key],
        direction: options.sort.direction,
      },
    ];
  }
  return [];
}

function anyOf(field: string, values: string[]): ListFilterClause {
  return { field, operator: ListFilterOperator.IsAnyOf, values };
}

export function legacyCustomFieldSort(
  fieldId: string | undefined,
  direction: CustomFieldSortDirection | undefined
): DocumentListQueryOptions["customFieldSort"] {
  return fieldId === undefined
    ? undefined
    : { fieldId, direction: direction ?? CustomFieldSortDirection.Asc };
}
