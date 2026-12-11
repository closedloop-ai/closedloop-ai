import {
  formatSessionSortRule,
  SESSION_SORT_RULES_QUERY_PARAM,
} from "./agent-session-sort.ts";
import type { ListQueryCapability } from "./list-query-capability.ts";
import type {
  ListFilterScalar,
  ListQueryExpression,
  ListQueryRefused,
  ListSortRule,
} from "./list-query-expression.ts";
import {
  type ListQueryLoweredValues,
  type ListQueryLoweringList,
  type ListQueryLoweringTarget,
  lowerListQueryExpression,
  unsupportedField,
} from "./list-query-lowering.ts";
import { anchorListQueryWindowBound } from "./list-query-ordering-semantics.ts";
import {
  SESSION_LIST_QUERY_FIELDS,
  type SessionListLegacyFilterParam,
} from "./session-list-query-registry.ts";

export type SessionListLoweredParams = Partial<
  Record<
    SessionListLegacyFilterParam | typeof SESSION_SORT_RULES_QUERY_PARAM,
    string | string[]
  >
>;

export type SessionListLoweringResult =
  | { ok: true; params: SessionListLoweredParams }
  | { ok: false; refused: ListQueryRefused };

export type SessionListLoweringTarget = ListQueryLoweringTarget;

export function lowerSessionListQueryExpression(
  expression: ListQueryExpression,
  capability: ListQueryCapability,
  target: SessionListLoweringTarget
): SessionListLoweringResult {
  const lowered = lowerListQueryExpression(
    expression,
    capability,
    target,
    SESSION_LOWERING
  );
  return lowered.ok
    ? { ok: true, params: toSessionParams(lowered.params) }
    : lowered;
}

function writeSessionBound(bound: ListFilterScalar): string {
  return String(anchorListQueryWindowBound(bound));
}

function writeSessionSorts(
  sorts: readonly ListSortRule[],
  target: ListQueryLoweringTarget,
  params: ListQueryLoweredValues
): ListQueryRefused | null {
  const [first] = sorts;
  if (!first) {
    return null;
  }
  if (
    !(
      target.acceptedParams.has(SESSION_SORT_RULES_QUERY_PARAM) &&
      target.repeatableParams.has(SESSION_SORT_RULES_QUERY_PARAM)
    )
  ) {
    return unsupportedField(first.field);
  }
  params[SESSION_SORT_RULES_QUERY_PARAM] = sorts.map((rule) =>
    formatSessionSortRule(rule.field, rule.direction)
  );
  return null;
}

const SESSION_LOWERING: ListQueryLoweringList<SessionListLegacyFilterParam> = {
  fields: SESSION_LIST_QUERY_FIELDS,
  writeBound: writeSessionBound,
  writeSorts: writeSessionSorts,
};

function toSessionParams(
  params: ListQueryLoweredValues
): SessionListLoweredParams {
  const sessionParams: Record<string, string | string[]> = {};
  for (const [param, value] of Object.entries(params)) {
    sessionParams[param] = Array.isArray(value) ? value : String(value);
  }
  return sessionParams;
}
