import {
  type ListQueryCapability,
  resolveListQueryCapability,
} from "./list-query-capability.ts";
import {
  LIST_QUERY_EXPRESSION_MAX_LENGTH,
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFieldSpec,
  type ListFilterClause,
  ListFilterOperator,
  type ListFilterScalar,
  ListNonFieldParamReason,
  type ListQueryExpression,
  type ListSortRule,
  listFieldLegacyParams,
  serializeListQueryExpression,
} from "./list-query-expression.ts";
import { anchorListQueryWindowBound } from "./list-query-ordering-semantics.ts";

const COMPANION_REASONS: ReadonlySet<ListNonFieldParamReason> = new Set([
  ListNonFieldParamReason.Paging,
  ListNonFieldParamReason.Scope,
  ListNonFieldParamReason.Search,
]);

export type ListQueryLegacyVocabulary<TField extends string> = {
  fields: Readonly<Record<TField, ListFieldSpec<string>>>;
  fieldByLegacyParam: ReadonlyMap<string, TField>;
  nonFieldParams: Readonly<Record<string, ListNonFieldParamReason>>;
  companionParams: ReadonlySet<string>;
};

export function listQueryFieldByLegacyParam<TField extends string>(
  fieldIds: readonly TField[],
  fields: Readonly<Record<TField, ListFieldSpec<string>>>,
  extraAliases: Readonly<Record<string, TField>> = {}
): ReadonlyMap<string, TField> {
  const entries: [string, TField][] = fieldIds.flatMap((field) =>
    listFieldLegacyParams(fields[field]).map((param): [string, TField] => [
      param,
      field,
    ])
  );
  entries.push(...Object.entries(extraAliases));
  return new Map(entries);
}

export function listQueryCompanionParams(
  nonFieldParams: Readonly<Record<string, ListNonFieldParamReason>>
): ReadonlySet<string> {
  return new Set(
    Object.entries(nonFieldParams)
      .filter(([, reason]) => COMPANION_REASONS.has(reason))
      .map(([param]) => param)
  );
}

export function isListQueryAxisParam<TField extends string>(
  name: string,
  vocabulary: ListQueryLegacyVocabulary<TField>
): boolean {
  if (vocabulary.fieldByLegacyParam.has(name)) {
    return true;
  }
  return (
    Object.hasOwn(vocabulary.nonFieldParams, name) &&
    !vocabulary.companionParams.has(name)
  );
}

export type ListQueryLegacyRequest = {
  params: Readonly<Record<string, unknown>>;
  sorts: readonly ListSortRule[] | null;
};

export type ListQueryCanonicalRequest = {
  expression: ListQueryExpression;
  companions: Record<string, unknown>;
};

export function buildListQueryFromLegacyParams<TField extends string>(
  vocabulary: ListQueryLegacyVocabulary<TField>,
  capability: ListQueryCapability,
  request: ListQueryLegacyRequest
): ListQueryCanonicalRequest | null {
  if (request.sorts === null) {
    return null;
  }
  const split = splitLegacyParams(vocabulary, request.params);
  if (split === null) {
    return null;
  }
  const filters: ListFilterClause[] = [];
  for (const [field, params] of split.byField) {
    const clause = clauseOf(field, vocabulary.fields[field], params);
    if (clause === null) {
      return null;
    }
    filters.push(clause);
  }
  if (filters.length === 0 && request.sorts.length === 0) {
    return null;
  }
  const expression: ListQueryExpression = {
    version: LIST_QUERY_EXPRESSION_VERSION,
    ...(filters.length > 0 ? { filters } : {}),
    ...(request.sorts.length > 0 ? { sorts: [...request.sorts] } : {}),
  };
  if (!resolveListQueryCapability(expression, capability).ok) {
    return null;
  }
  return { expression, companions: split.companions };
}

export function buildListQueryUrlParams<TField extends string>(
  vocabulary: ListQueryLegacyVocabulary<TField>,
  capability: ListQueryCapability,
  request: ListQueryLegacyRequest
): Record<string, unknown> | null {
  const built = buildListQueryFromLegacyParams(vocabulary, capability, request);
  if (built === null) {
    return null;
  }
  const serialized = serializeListQueryExpression(built.expression);
  if (serialized.length > LIST_QUERY_EXPRESSION_MAX_LENGTH) {
    return null;
  }
  return { ...built.companions, [LIST_QUERY_EXPRESSION_PARAM]: serialized };
}

type SplitLegacyParams<TField extends string> = {
  byField: Map<TField, Map<string, unknown>>;
  companions: Record<string, unknown>;
};

function splitLegacyParams<TField extends string>(
  vocabulary: ListQueryLegacyVocabulary<TField>,
  params: Readonly<Record<string, unknown>>
): SplitLegacyParams<TField> | null {
  const byField = new Map<TField, Map<string, unknown>>();
  const companions: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(params)) {
    const field = vocabulary.fieldByLegacyParam.get(name);
    if (field !== undefined) {
      if (!isAbsentParam(value)) {
        const fieldParams = byField.get(field) ?? new Map<string, unknown>();
        fieldParams.set(name, value);
        byField.set(field, fieldParams);
      }
      continue;
    }
    if (isLegacySortParam(name, vocabulary)) {
      continue;
    }
    if (isListQueryAxisParam(name, vocabulary)) {
      if (isAbsentParam(value)) {
        continue;
      }
      return null;
    }
    companions[name] = value;
  }
  return { byField, companions };
}

function isLegacySortParam<TField extends string>(
  name: string,
  vocabulary: ListQueryLegacyVocabulary<TField>
): boolean {
  return (
    Object.hasOwn(vocabulary.nonFieldParams, name) &&
    vocabulary.nonFieldParams[name] === ListNonFieldParamReason.LegacySort
  );
}

function isAbsentParam(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value) && value.length === 0)
  );
}

function clauseOf(
  field: string,
  spec: ListFieldSpec<string>,
  params: ReadonlyMap<string, unknown>
): ListFilterClause | null {
  const setParam = spec.anyOf?.param;
  if (setParam !== undefined && params.has(setParam)) {
    return params.size === 1 ? anyOfClause(field, params.get(setParam)) : null;
  }
  const range = spec.between;
  if (range === null) {
    return null;
  }
  const rangeParams = [range.minParam, range.maxParam];
  if ([...params.keys()].some((name) => !rangeParams.includes(name))) {
    return null;
  }
  return betweenClause(
    field,
    params.get(range.minParam),
    params.get(range.maxParam)
  );
}

function anyOfClause(field: string, value: unknown): ListFilterClause | null {
  const entries = Array.isArray(value) ? value : [value];
  const values: ListFilterScalar[] = [];
  for (const entry of entries) {
    if (entry === undefined || entry === null) {
      continue;
    }
    if (!isScalarOperand(entry)) {
      return null;
    }
    values.push(entry);
  }
  return values.length > 0
    ? { field, operator: ListFilterOperator.IsAnyOf, values }
    : null;
}

function betweenClause(
  field: string,
  min: unknown,
  max: unknown
): ListFilterClause | null {
  const bounds = [min, max].filter((bound) => bound !== undefined);
  if (!bounds.every(isUnchangedBound)) {
    return null;
  }
  if (typeof min === "number" && typeof max === "number" && min > max) {
    return null;
  }
  if (min !== undefined && max !== undefined && typeof min !== typeof max) {
    return null;
  }
  return {
    field,
    operator: ListFilterOperator.IsBetween,
    ...(isScalarOperand(min) ? { min } : {}),
    ...(isScalarOperand(max) ? { max } : {}),
  };
}

function isScalarOperand(value: unknown): value is ListFilterScalar {
  return (
    (typeof value === "string" && value.length > 0) ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function isUnchangedBound(bound: unknown): boolean {
  return isScalarOperand(bound) && anchorListQueryWindowBound(bound) === bound;
}

export function buildListQueryStructuredRequest<
  TRequest extends Readonly<Record<string, unknown>>,
  TField extends string,
>(
  vocabulary: ListQueryLegacyVocabulary<TField>,
  capability: ListQueryCapability,
  request: TRequest,
  sorts: readonly ListSortRule[] | null
): (Partial<TRequest> & { listQuery: ListQueryExpression }) | null {
  const built = buildListQueryFromLegacyParams(vocabulary, capability, {
    params: request,
    sorts,
  });
  if (built === null) {
    return null;
  }
  const kept: Partial<TRequest> = {};
  for (const name of Object.keys(built.companions)) {
    if (isOwnKey(request, name)) {
      Object.assign(kept, { [name]: request[name] });
    }
  }
  return { ...kept, listQuery: built.expression };
}

function isOwnKey<T extends object>(
  value: T,
  key: string
): key is keyof T & string {
  return Object.hasOwn(value, key);
}
