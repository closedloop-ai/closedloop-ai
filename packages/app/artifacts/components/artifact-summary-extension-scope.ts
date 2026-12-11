import {
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CUSTOM_FIELD_FILTER_MAX_FACETS,
  CUSTOM_FIELD_FILTER_MAX_VALUES,
  CustomFieldFilterOperator,
  type CustomFieldFilter as CustomFieldQueryFilter,
} from "@repo/api/src/types/custom-field-list-query";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  type ListFilterClause,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { isPriority } from "@repo/api/src/types/priority-contract";
import { ISSUE_PRIORITY_COLUMN_ID } from "@repo/app/artifacts/components/artifact-list-model";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import type {
  ArtifactListColumnExtension,
  CustomFieldFilter,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";

export function artifactExtensionFilterScope(
  extensionFilters: Readonly<Record<string, CustomFieldFilter>>,
  extensionColumns: readonly ArtifactListColumnExtension[],
  customFields: readonly CustomFieldWithOptions[]
): ExtensionFilterScope {
  const scope: ExtensionFilterScope = {
    expressible: true,
    customFieldFilters: [],
    listQueryFilters: [],
  };
  for (const [columnId, filter] of Object.entries(extensionFilters)) {
    if (
      !(
        isActive(filter) &&
        extensionColumns.some((column) => column.id === columnId)
      )
    ) {
      continue;
    }
    if (columnId === ISSUE_PRIORITY_COLUMN_ID) {
      const clause = priorityClause(filter);
      if (clause) {
        scope.listQueryFilters.push(clause);
      } else {
        scope.expressible = false;
      }
      continue;
    }
    const field = customFields.find(
      (candidate) => documentCustomFieldColumnId(candidate.id) === columnId
    );
    const facet = field ? customFieldFacet(field, filter) : undefined;
    if (facet) {
      scope.customFieldFilters.push(facet);
    } else {
      scope.expressible = false;
    }
  }
  if (scope.customFieldFilters.length > CUSTOM_FIELD_FILTER_MAX_FACETS) {
    scope.expressible = false;
  }
  return scope;
}

export type ExtensionFilterScope = {
  expressible: boolean;
  customFieldFilters: CustomFieldQueryFilter[];
  listQueryFilters: ListFilterClause[];
};

function priorityClause(
  filter: CustomFieldFilter
): ListFilterClause | undefined {
  const selected = filter.selectedValues ?? [];
  const members = [
    ...new Set(selected.filter((value) => value !== ARTIFACT_GROUP_NO_VALUE)),
  ].sort();
  const includeEmpty = members.length !== selected.length;
  if (hasRange(filter) || !members.every(isPriority)) {
    return undefined;
  }
  if (members.length === 0) {
    return includeEmpty
      ? {
          field: DocumentListField.Priority,
          operator: ListFilterOperator.IsEmpty,
        }
      : undefined;
  }
  return {
    field: DocumentListField.Priority,
    operator: ListFilterOperator.IsAnyOf,
    values: members,
    ...(includeEmpty ? { includeEmpty: true } : {}),
  };
}

function isActive(filter: CustomFieldFilter): boolean {
  return Boolean(
    filter.selectedValues?.length ||
      filter.min !== undefined ||
      filter.max !== undefined
  );
}

function hasRange(filter: CustomFieldFilter): boolean {
  return filter.min !== undefined || filter.max !== undefined;
}

function customFieldFacet(
  field: CustomFieldWithOptions,
  filter: CustomFieldFilter
): CustomFieldQueryFilter | undefined {
  const selected = filter.selectedValues ?? [];
  const served =
    field.filterOperators?.includes(CustomFieldFilterOperator.IsAnyOf) ?? true;
  if (
    !(field.isSearchable && served) ||
    hasRange(filter) ||
    selected.length === 0
  ) {
    return undefined;
  }
  const values = facetOperands(field, selected);
  if (values.length === 0 || values.length > CUSTOM_FIELD_FILTER_MAX_VALUES) {
    return undefined;
  }
  return {
    fieldId: field.id,
    operator: CustomFieldFilterOperator.IsAnyOf,
    values,
  };
}

function facetOperands(
  field: CustomFieldWithOptions,
  selected: readonly string[]
): string[] {
  if (field.fieldType === CustomFieldType.Text) {
    return [...new Set(selected)].sort();
  }
  if (
    field.fieldType === CustomFieldType.Enum ||
    field.fieldType === CustomFieldType.MultiEnum
  ) {
    return field.enumOptions
      .filter((option) => selected.includes(option.name))
      .map((option) => option.id)
      .sort();
  }
  return [];
}
