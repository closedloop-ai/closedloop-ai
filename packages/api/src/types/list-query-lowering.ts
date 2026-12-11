import {
  type ListQueryCapability,
  resolveListQueryCapability,
} from "./list-query-capability.ts";
import {
  type ListFieldRangeLowering,
  type ListFieldSetLowering,
  type ListFieldSpec,
  type ListFilterClause,
  ListFilterOperator,
  type ListFilterScalar,
  type ListIsAnyOfClause,
  type ListIsBetweenClause,
  type ListQueryExpression,
  ListQueryRefusal,
  type ListQueryRefusalDetails,
  type ListQueryRefused,
  type ListSortRule,
} from "./list-query-expression.ts";

export type ListQueryLoweringTarget = {
  acceptedParams: ReadonlySet<string>;
  repeatableParams: ReadonlySet<string>;
};

export type ListQueryLoweredValues = Record<
  string,
  ListFilterScalar | string[]
>;

export type ListQueryLoweringList<TParam extends string> = {
  fields: Readonly<Record<string, ListFieldSpec<TParam>>>;
  writeBound: (bound: ListFilterScalar) => ListFilterScalar;
  writeSorts: (
    sorts: readonly ListSortRule[],
    target: ListQueryLoweringTarget,
    params: ListQueryLoweredValues
  ) => ListQueryRefused | null;
};

export type ListQueryLoweringResult<TParams> =
  | { ok: true; params: TParams }
  | { ok: false; refused: ListQueryRefused };

export function lowerListQueryExpression<TParam extends string>(
  expression: ListQueryExpression,
  capability: ListQueryCapability,
  target: ListQueryLoweringTarget,
  list: ListQueryLoweringList<TParam>
): ListQueryLoweringResult<ListQueryLoweredValues> {
  const resolved = resolveListQueryCapability(expression, capability);
  if (!resolved.ok) {
    return resolved;
  }
  const params: ListQueryLoweredValues = {};
  const lowered = new Set<string>();
  for (const clause of expression.filters ?? []) {
    if (lowered.has(clause.field)) {
      return { ok: false, refused: malformed({ field: clause.field }) };
    }
    lowered.add(clause.field);
    const refused = lowerClause(clause, target, params, list);
    if (refused) {
      return { ok: false, refused };
    }
  }
  const refused = list.writeSorts(expression.sorts ?? [], target, params);
  return refused ? { ok: false, refused } : { ok: true, params };
}

export function malformed(details: ListQueryRefusalDetails): ListQueryRefused {
  return { code: ListQueryRefusal.Malformed, details };
}

export function unsupportedField(field: string): ListQueryRefused {
  return { code: ListQueryRefusal.UnsupportedField, details: { field } };
}

function lowerClause<TParam extends string>(
  clause: ListFilterClause,
  target: ListQueryLoweringTarget,
  params: ListQueryLoweredValues,
  list: ListQueryLoweringList<TParam>
): ListQueryRefused | null {
  if (!Object.hasOwn(list.fields, clause.field)) {
    return unsupportedField(clause.field);
  }
  const spec = list.fields[clause.field];
  if (!spec) {
    return unsupportedField(clause.field);
  }
  switch (clause.operator) {
    case ListFilterOperator.IsAnyOf:
      return lowerAnyOf(clause, spec.anyOf, target, params);
    case ListFilterOperator.IsEmpty:
      return writeSet(
        clause,
        spec.anyOf,
        spec.anyOf?.emptyToken === undefined ? null : [spec.anyOf.emptyToken],
        target,
        params
      );
    case ListFilterOperator.IsNotEmpty:
      return writeSet(
        clause,
        spec.anyOf,
        spec.anyOf?.nonEmptyValues ? [...spec.anyOf.nonEmptyValues] : null,
        target,
        params
      );
    case ListFilterOperator.IsBetween:
      return lowerBetween(clause, spec.between, target, params, list);
    default:
      return assertNeverClause(clause);
  }
}

function lowerAnyOf<TParam extends string>(
  clause: ListIsAnyOfClause,
  lowering: ListFieldSetLowering<TParam> | null,
  target: ListQueryLoweringTarget,
  params: ListQueryLoweredValues
): ListQueryRefused | null {
  const values = clause.values.map(String);
  const emptyToken = lowering?.emptyToken;
  if (clause.includeEmpty === undefined) {
    return writeSet(clause, lowering, values, target, params);
  }
  if (emptyToken === undefined) {
    return clause.includeEmpty
      ? unservedIncludeEmpty(clause)
      : writeSet(clause, lowering, values, target, params);
  }
  const namesEmptyToken = values.includes(emptyToken);
  if (clause.includeEmpty) {
    const withEmpty = namesEmptyToken ? values : [...values, emptyToken];
    return writeSet(clause, lowering, withEmpty, target, params);
  }
  if (namesEmptyToken) {
    return malformed({ field: clause.field, operator: clause.operator });
  }
  return writeSet(clause, lowering, values, target, params);
}

function writeSet<TParam extends string>(
  clause: ListFilterClause,
  lowering: ListFieldSetLowering<TParam> | null,
  values: string[] | null,
  target: ListQueryLoweringTarget,
  params: ListQueryLoweredValues
): ListQueryRefused | null {
  if (!lowering || values === null) {
    return unsupportedOperator(clause);
  }
  const { param } = lowering;
  if (!target.acceptedParams.has(param)) {
    return unsupportedField(clause.field);
  }
  if (target.repeatableParams.has(param)) {
    params[param] = values;
    return null;
  }
  const [only] = values;
  if (only === undefined || values.length > 1) {
    return {
      code: ListQueryRefusal.TooManyValues,
      details: { field: clause.field, operator: clause.operator },
    };
  }
  params[param] = only;
  return null;
}

function lowerBetween<TParam extends string>(
  clause: ListIsBetweenClause,
  lowering: ListFieldRangeLowering<TParam> | null,
  target: ListQueryLoweringTarget,
  params: ListQueryLoweredValues,
  list: ListQueryLoweringList<TParam>
): ListQueryRefused | null {
  if (!lowering) {
    return unsupportedOperator(clause);
  }
  if (
    clause.includeEmpty !== undefined &&
    clause.includeEmpty !== lowering.includeEmptyByDefault
  ) {
    return clause.includeEmpty
      ? unservedIncludeEmpty(clause)
      : {
          code: ListQueryRefusal.UnsupportedOperator,
          details: {
            field: clause.field,
            operator: ListFilterOperator.IsNotEmpty,
          },
        };
  }
  const { minParam, maxParam } = lowering;
  if (
    !(
      target.acceptedParams.has(minParam) && target.acceptedParams.has(maxParam)
    )
  ) {
    return unsupportedField(clause.field);
  }
  if (clause.min === undefined && clause.max === undefined) {
    return malformed({ field: clause.field, operator: clause.operator });
  }
  if (clause.min !== undefined) {
    params[minParam] = list.writeBound(clause.min);
  }
  if (clause.max !== undefined) {
    params[maxParam] = list.writeBound(clause.max);
  }
  return null;
}

function unsupportedOperator(clause: ListFilterClause): ListQueryRefused {
  return {
    code: ListQueryRefusal.UnsupportedOperator,
    details: { field: clause.field, operator: clause.operator },
  };
}

function unservedIncludeEmpty(clause: ListFilterClause): ListQueryRefused {
  return {
    code: ListQueryRefusal.UnsupportedOperator,
    details: { field: clause.field, operator: ListFilterOperator.IsEmpty },
  };
}

function assertNeverClause(clause: never): never {
  throw new Error(`unhandled list filter clause: ${JSON.stringify(clause)}`);
}
