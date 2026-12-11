import {
  type LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListFilterScalar,
  type ListIsBetweenClause,
  type ListQueryExpression,
  ListQueryRefusal,
  type ListQueryRefusalDetails,
  type ListQueryRefused,
} from "./list-query-expression.ts";
import { isBelowPgTimestampFloor } from "./pg-timestamp-floor.ts";

const UUID_PATTERN =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

export type ListIncludeEmptyOperator =
  | typeof ListFilterOperator.IsAnyOf
  | typeof ListFilterOperator.IsBetween;

export const ListFieldValueFormat = {
  Uuid: "uuid",
  NonBlankString: "nonBlankString",
  Timestamp: "timestamp",
  PgTimestamp: "pgTimestamp",
} as const;
export type ListFieldValueFormat =
  (typeof ListFieldValueFormat)[keyof typeof ListFieldValueFormat];

export type ListFieldCapability = {
  operators: readonly ListFilterOperator[];
  sortable: boolean;
  maxValues?: number;
  values?: readonly string[];
  valueFormat?: ListFieldValueFormat;
  includeEmpty?: Partial<Record<ListIncludeEmptyOperator, readonly boolean[]>>;
};

export type ListQueryCapability = {
  version: typeof LIST_QUERY_EXPRESSION_VERSION;
  fields: Readonly<Record<string, ListFieldCapability>>;
  maxClauses: number;
  maxValuesPerClause: number;
  maxSortRules: number;
};

export type ListQueryCapabilityResult =
  | { ok: true }
  | { ok: false; refused: ListQueryRefused };

export function resolveListQueryCapability(
  expression: ListQueryExpression,
  capability: ListQueryCapability
): ListQueryCapabilityResult {
  const filters = expression.filters ?? [];
  const sorts = expression.sorts ?? [];
  if (filters.length > capability.maxClauses) {
    return refused(ListQueryRefusal.TooManyClauses, {});
  }
  if (sorts.length > capability.maxSortRules) {
    return refused(ListQueryRefusal.TooManySortRules, {});
  }
  for (const clause of filters) {
    const clauseRefusal = refuseClause(clause, capability);
    if (clauseRefusal) {
      return { ok: false, refused: clauseRefusal };
    }
  }
  for (const rule of sorts) {
    if (!fieldCapability(capability, rule.field)?.sortable) {
      return refused(ListQueryRefusal.UnsupportedField, { field: rule.field });
    }
  }
  return { ok: true };
}

function refuseClause(
  clause: ListFilterClause,
  capability: ListQueryCapability
): ListQueryRefused | null {
  const { field, operator } = clause;
  const served = fieldCapability(capability, field);
  if (!served) {
    return { code: ListQueryRefusal.UnsupportedField, details: { field } };
  }
  if (!served.operators.includes(operator)) {
    return {
      code: ListQueryRefusal.UnsupportedOperator,
      details: { field, operator },
    };
  }
  const emptinessRefusal = refuseIncludeEmpty(clause, served);
  if (emptinessRefusal) {
    return emptinessRefusal;
  }
  if (clause.operator === ListFilterOperator.IsAnyOf) {
    return refuseValues(clause.values, served, capability, field);
  }
  if (clause.operator === ListFilterOperator.IsBetween) {
    return refuseBounds(clause, served);
  }
  return null;
}

function refuseValues(
  values: readonly ListFilterScalar[],
  served: ListFieldCapability,
  capability: ListQueryCapability,
  field: string
): ListQueryRefused | null {
  const operator = ListFilterOperator.IsAnyOf;
  if (values.length > valueCap(served, capability)) {
    return {
      code: ListQueryRefusal.TooManyValues,
      details: { field, operator },
    };
  }
  const { values: closed, valueFormat } = served;
  if (
    (closed && values.some((value) => !closed.includes(String(value)))) ||
    values.some((value) => !matchesValueFormat(value, valueFormat))
  ) {
    return {
      code: ListQueryRefusal.Malformed,
      details: { field, operator },
    };
  }
  return null;
}

function refuseBounds(
  clause: ListIsBetweenClause,
  served: ListFieldCapability
): ListQueryRefused | null {
  const bounds = [clause.min, clause.max].filter(
    (bound): bound is ListFilterScalar => bound !== undefined
  );
  if (bounds.every((bound) => matchesValueFormat(bound, served.valueFormat))) {
    return null;
  }
  return {
    code: ListQueryRefusal.Malformed,
    details: { field: clause.field, operator: ListFilterOperator.IsBetween },
  };
}

function matchesValueFormat(
  value: ListFilterScalar,
  format: ListFieldValueFormat | undefined
): boolean {
  switch (format) {
    case undefined:
      return true;
    case ListFieldValueFormat.Uuid:
      return typeof value === "string" && UUID_PATTERN.test(value);
    case ListFieldValueFormat.NonBlankString:
      return typeof value === "string" && value.trim().length > 0;
    case ListFieldValueFormat.Timestamp:
      return typeof value === "string" && Number.isFinite(Date.parse(value));
    case ListFieldValueFormat.PgTimestamp:
      return (
        typeof value === "string" &&
        Number.isFinite(Date.parse(value)) &&
        !isBelowPgTimestampFloor(Date.parse(value))
      );
    default:
      return assertNeverFormat(format);
  }
}

function assertNeverFormat(format: never): never {
  throw new Error(`Unhandled list field value format: ${String(format)}`);
}

function refuseIncludeEmpty(
  clause: ListFilterClause,
  served: ListFieldCapability
): ListQueryRefused | null {
  if (!("includeEmpty" in clause) || clause.includeEmpty === undefined) {
    return null;
  }
  const servedValues = served.includeEmpty?.[clause.operator] ?? [];
  if (servedValues.includes(clause.includeEmpty)) {
    return null;
  }
  return {
    code: ListQueryRefusal.UnsupportedOperator,
    details: {
      field: clause.field,
      operator: clause.includeEmpty
        ? ListFilterOperator.IsEmpty
        : ListFilterOperator.IsNotEmpty,
    },
  };
}

function valueCap(
  served: ListFieldCapability,
  capability: ListQueryCapability
): number {
  return Math.min(
    capability.maxValuesPerClause,
    served.maxValues ?? capability.maxValuesPerClause
  );
}

function fieldCapability(
  capability: ListQueryCapability,
  field: string
): ListFieldCapability | undefined {
  return Object.hasOwn(capability.fields, field)
    ? capability.fields[field]
    : undefined;
}

function refused(
  code: ListQueryRefusal,
  details: ListQueryRefusalDetails
): ListQueryCapabilityResult {
  return { ok: false, refused: { code, details } };
}
