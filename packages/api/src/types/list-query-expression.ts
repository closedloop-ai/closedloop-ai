import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import {
  CUSTOM_FIELD_FILTER_MAX_FACETS,
  CUSTOM_FIELD_FILTER_MAX_VALUES,
  CustomFieldFilterOperator,
  CustomFieldSortDirection,
} from "./custom-field-list-query.ts";

export const LIST_QUERY_EXPRESSION_VERSION = 1;

export const LIST_QUERY_EXPRESSION_PARAM = "listQuery";

export const LIST_QUERY_EXPRESSION_MAX_LENGTH = 16_384;

export const ListFilterOperator = {
  ...CustomFieldFilterOperator,
  IsBetween: "isBetween",
} as const;
export type ListFilterOperator =
  (typeof ListFilterOperator)[keyof typeof ListFilterOperator];

export const ListSortDirection = CustomFieldSortDirection;
export type ListSortDirection = CustomFieldSortDirection;

export type ListFilterScalar = string | number;

export type ListIsAnyOfClause = {
  field: string;
  operator: typeof ListFilterOperator.IsAnyOf;
  values: ListFilterScalar[];
  includeEmpty?: boolean;
};

export type ListIsBetweenClause = {
  field: string;
  operator: typeof ListFilterOperator.IsBetween;
  min?: ListFilterScalar;
  max?: ListFilterScalar;
  includeEmpty?: boolean;
};

export type ListEmptinessClause = {
  field: string;
  operator:
    | typeof ListFilterOperator.IsEmpty
    | typeof ListFilterOperator.IsNotEmpty;
};

export type ListFilterClause =
  | ListIsAnyOfClause
  | ListIsBetweenClause
  | ListEmptinessClause;

export type ListSortRule = {
  field: string;
  direction: ListSortDirection;
};

export type ListQueryExpression = {
  version: typeof LIST_QUERY_EXPRESSION_VERSION;
  filters?: ListFilterClause[];
  sorts?: ListSortRule[];
};

const WIDEST_BUILT_IN_FILTER_FIELD_SET = 13;
export const LIST_QUERY_MAX_CLAUSES =
  WIDEST_BUILT_IN_FILTER_FIELD_SET + CUSTOM_FIELD_FILTER_MAX_FACETS;
export const LIST_QUERY_MAX_VALUES_PER_CLAUSE = CUSTOM_FIELD_FILTER_MAX_VALUES;
export const LIST_QUERY_MAX_SORT_RULES = 12;

export const ListQueryRefusal = {
  UnsupportedVersion: "list_query_version_unsupported",
  UnsupportedField: "list_query_field_unsupported",
  UnsupportedOperator: "list_query_operator_unsupported",
  TooManyClauses: "list_query_too_many_clauses",
  TooManyValues: "list_query_too_many_values",
  TooManySortRules: "list_query_too_many_sort_rules",
  Malformed: "list_query_malformed",
} as const;
export type ListQueryRefusal =
  (typeof ListQueryRefusal)[keyof typeof ListQueryRefusal];

export type ListQueryRefusalDetails = {
  field?: string;
  operator?: string;
};

export type ListQueryRefused = {
  code: ListQueryRefusal;
  details: ListQueryRefusalDetails;
};

export const ListSortRank = {
  Value: "value",
  PriorityOrdinal: "priorityOrdinal",
  BranchStatusOrdering: "branchStatusOrdering",
} as const;
export type ListSortRank = (typeof ListSortRank)[keyof typeof ListSortRank];

export const ListNonFieldParamReason = {
  Paging: "paging",
  Scope: "scope",
  Search: "search",
  LegacySort: "legacySort",
  Unmodeled: "unmodeled",
} as const;
export type ListNonFieldParamReason =
  (typeof ListNonFieldParamReason)[keyof typeof ListNonFieldParamReason];

export type ListFieldSetLowering<TParam extends string> = {
  param: TParam;
  aliases: readonly TParam[];
  includeEmptyByDefault: boolean;
  emptyToken?: string;
  nonEmptyValues?: readonly string[];
};

export type ListFieldRangeLowering<TParam extends string> = {
  minParam: TParam;
  maxParam: TParam;
  includeEmptyByDefault: boolean;
};

export type ListFieldSpec<TParam extends string> = {
  anyOf: ListFieldSetLowering<TParam> | null;
  between: ListFieldRangeLowering<TParam> | null;
  sortRank: ListSortRank | null;
};

export function serializeListQueryExpression(
  expression: ListQueryExpression
): string {
  const canonical: ListQueryExpression = {
    version: expression.version,
  };
  if (expression.filters && expression.filters.length > 0) {
    canonical.filters = expression.filters.map(canonicalClause);
  }
  if (expression.sorts && expression.sorts.length > 0) {
    canonical.sorts = expression.sorts.map((rule) => ({
      field: rule.field,
      direction: rule.direction,
    }));
  }
  return stableStringify(canonical);
}

function canonicalClause(clause: ListFilterClause): ListFilterClause {
  switch (clause.operator) {
    case ListFilterOperator.IsAnyOf:
      return {
        field: clause.field,
        operator: clause.operator,
        values: [...clause.values],
        ...(clause.includeEmpty === undefined
          ? {}
          : { includeEmpty: clause.includeEmpty }),
      };
    case ListFilterOperator.IsBetween:
      return {
        field: clause.field,
        operator: clause.operator,
        ...(clause.min === undefined ? {} : { min: clause.min }),
        ...(clause.max === undefined ? {} : { max: clause.max }),
        ...(clause.includeEmpty === undefined
          ? {}
          : { includeEmpty: clause.includeEmpty }),
      };
    case ListFilterOperator.IsEmpty:
    case ListFilterOperator.IsNotEmpty:
      return { field: clause.field, operator: clause.operator };
    default:
      return assertNeverClause(clause);
  }
}

function assertNeverClause(clause: never): never {
  throw new Error(`unhandled list filter clause: ${JSON.stringify(clause)}`);
}

export function listFieldLegacyParams<TParam extends string>(
  spec: ListFieldSpec<TParam>
): TParam[] {
  const params: TParam[] = [];
  if (spec.anyOf) {
    params.push(spec.anyOf.param, ...spec.anyOf.aliases);
  }
  if (spec.between) {
    params.push(spec.between.minParam, spec.between.maxParam);
  }
  return params;
}
