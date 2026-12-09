import {
  ARTIFACT_STATUS_KEY_VALUES,
  ARTIFACT_STATUS_ROOT_VALUES,
} from "./artifact-status-keys.ts";
import { DocumentStatus, IssueStatus } from "./document.ts";
import { DocumentListField } from "./document-list-query-registry.ts";
import {
  type ListFieldCapability,
  ListFieldValueFormat,
  type ListQueryCapability,
} from "./list-query-capability.ts";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  LIST_QUERY_MAX_CLAUSES,
  LIST_QUERY_MAX_SORT_RULES,
  LIST_QUERY_MAX_VALUES_PER_CLAUSE,
  ListFilterOperator,
  type ListQueryExpression,
} from "./list-query-expression.ts";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "./list-query-fields.ts";
import { PRIORITY_FILTER_VALUES } from "./priority-filter.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SORT_ONLY: ListFieldCapability = { operators: [], sortable: true };

const EITHER_EMPTINESS = [false, true] as const;

const ANY_OF_OR_EMPTINESS = [
  ListFilterOperator.IsAnyOf,
  ListFilterOperator.IsEmpty,
  ListFilterOperator.IsNotEmpty,
] as const;

function nullableUuid(sortable: boolean): ListFieldCapability {
  return {
    operators: ANY_OF_OR_EMPTINESS,
    sortable,
    valueFormat: ListFieldValueFormat.Uuid,
    includeEmpty: { [ListFilterOperator.IsAnyOf]: EITHER_EMPTINESS },
  };
}

const TIMESTAMP_RANGE: ListFieldCapability = {
  operators: [ListFilterOperator.IsBetween],
  sortable: true,
  valueFormat: ListFieldValueFormat.PgTimestamp,
};

const ANY_ARTIFACT_STATUS: readonly string[] = [
  ...new Set([...Object.values(DocumentStatus), ...Object.values(IssueStatus)]),
];

const CLOUD_DOCUMENT_FIELDS: Readonly<
  Record<DocumentListField, ListFieldCapability>
> = {
  [DocumentListField.Title]: SORT_ONLY,
  [DocumentListField.Slug]: SORT_ONLY,
  [DocumentListField.Type]: SORT_ONLY,
  [DocumentListField.Status]: {
    operators: [ListFilterOperator.IsAnyOf],
    sortable: true,
    values: ANY_ARTIFACT_STATUS,
  },
  [DocumentListField.StatusKey]: {
    operators: [ListFilterOperator.IsAnyOf],
    sortable: false,
    values: ARTIFACT_STATUS_KEY_VALUES,
  },
  [DocumentListField.StatusRoot]: {
    operators: [ListFilterOperator.IsAnyOf],
    sortable: true,
    values: ARTIFACT_STATUS_ROOT_VALUES,
  },
  [DocumentListField.CurrentVersion]: SORT_ONLY,
  [DocumentListField.Priority]: {
    operators: ANY_OF_OR_EMPTINESS,
    sortable: true,
    values: PRIORITY_FILTER_VALUES,
    includeEmpty: { [ListFilterOperator.IsAnyOf]: EITHER_EMPTINESS },
  },
  [DocumentListField.Owner]: nullableUuid(true),
  [DocumentListField.CreatedBy]: nullableUuid(false),
  [DocumentListField.Updated]: TIMESTAMP_RANGE,
  [DocumentListField.Created]: TIMESTAMP_RANGE,
  [DocumentListField.StackRank]: SORT_ONLY,
  [DocumentListField.Tags]: nullableUuid(true),
  [DocumentListField.Favorites]: {
    operators: [ListFilterOperator.IsEmpty, ListFilterOperator.IsNotEmpty],
    sortable: false,
  },
  [DocumentListField.Project]: nullableUuid(true),
};

const CUSTOM_FIELD_CAPABILITY: ListFieldCapability = {
  operators: [...ANY_OF_OR_EMPTINESS, ListFilterOperator.IsBetween],
  sortable: true,
  valueFormat: ListFieldValueFormat.NonBlankString,
  includeEmpty: {
    [ListFilterOperator.IsAnyOf]: EITHER_EMPTINESS,
    [ListFilterOperator.IsBetween]: EITHER_EMPTINESS,
  },
};

export const CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY: ListQueryCapability = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  fields: CLOUD_DOCUMENT_FIELDS,
  maxClauses: LIST_QUERY_MAX_CLAUSES,
  maxValuesPerClause: LIST_QUERY_MAX_VALUES_PER_CLAUSE,
  maxSortRules: LIST_QUERY_MAX_SORT_RULES,
};

export function documentListQueryCapabilityFor(
  expression: ListQueryExpression
): ListQueryCapability {
  const custom: Record<string, ListFieldCapability> = Object.create(null);
  const named = [
    ...(expression.filters ?? []).map((clause) => clause.field),
    ...(expression.sorts ?? []).map((rule) => rule.field),
  ];
  for (const field of named) {
    if (customFieldIdOf(field) !== undefined) {
      custom[field] = CUSTOM_FIELD_CAPABILITY;
    }
  }
  if (Object.keys(custom).length === 0) {
    return CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY;
  }
  return {
    ...CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY,
    fields: { ...CLOUD_DOCUMENT_FIELDS, ...custom },
  };
}

export function customFieldIdOf(field: string): string | undefined {
  if (!field.startsWith(LIST_QUERY_CUSTOM_FIELD_PREFIX)) {
    return undefined;
  }
  const id = field.slice(LIST_QUERY_CUSTOM_FIELD_PREFIX.length);
  return UUID_PATTERN.test(id) ? id : undefined;
}

export const DOCUMENT_LIST_FACET_FIELDS_PARAM = "facetFields";
