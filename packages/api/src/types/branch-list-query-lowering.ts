import {
  BranchListSortDirection,
  BranchListSortKey,
} from "./branch-list-contract.ts";
import {
  BRANCH_LIST_QUERY_FIELDS,
  type BranchListLegacyFilterParam,
} from "./branch-list-query-registry.ts";
import type { ListQueryCapability } from "./list-query-capability.ts";
import {
  type ListFilterScalar,
  type ListQueryExpression,
  ListQueryRefusal,
  type ListQueryRefused,
  type ListSortRule,
} from "./list-query-expression.ts";
import {
  type ListQueryLoweredValues,
  type ListQueryLoweringList,
  type ListQueryLoweringResult,
  type ListQueryLoweringTarget,
  lowerListQueryExpression,
  unsupportedField,
} from "./list-query-lowering.ts";
import { anchorListQueryWindowBound } from "./list-query-ordering-semantics.ts";

export const BRANCH_LIST_SORT_KEY_PARAM = "sortKey";
export const BRANCH_LIST_SORT_DIR_PARAM = "sortDir";

export type BranchListLoweredParams = Partial<
  Record<
    | BranchListLegacyFilterParam
    | typeof BRANCH_LIST_SORT_KEY_PARAM
    | typeof BRANCH_LIST_SORT_DIR_PARAM,
    ListFilterScalar | string[]
  >
>;

export type BranchListLoweringResult =
  ListQueryLoweringResult<BranchListLoweredParams>;

export function lowerBranchListQueryExpression(
  expression: ListQueryExpression,
  capability: ListQueryCapability,
  target: ListQueryLoweringTarget
): BranchListLoweringResult {
  return lowerListQueryExpression(
    expression,
    capability,
    target,
    BRANCH_LOWERING
  );
}

function writeBranchBound(bound: ListFilterScalar): ListFilterScalar {
  return typeof bound === "string"
    ? String(anchorListQueryWindowBound(bound))
    : bound;
}

function writeBranchSorts(
  sorts: readonly ListSortRule[],
  target: ListQueryLoweringTarget,
  params: ListQueryLoweredValues
): ListQueryRefused | null {
  const [rule, ...rest] = sorts;
  if (!rule) {
    return null;
  }
  if (rest.length > 0) {
    return { code: ListQueryRefusal.TooManySortRules, details: {} };
  }
  if (
    !(
      target.acceptedParams.has(BRANCH_LIST_SORT_KEY_PARAM) &&
      target.acceptedParams.has(BRANCH_LIST_SORT_DIR_PARAM) &&
      isBranchListSortKey(rule.field)
    )
  ) {
    return unsupportedField(rule.field);
  }
  params[BRANCH_LIST_SORT_KEY_PARAM] = rule.field;
  params[BRANCH_LIST_SORT_DIR_PARAM] =
    rule.direction === BranchListSortDirection.Asc
      ? BranchListSortDirection.Asc
      : BranchListSortDirection.Desc;
  return null;
}

const BRANCH_SORT_KEYS: ReadonlySet<string> = new Set(
  Object.values(BranchListSortKey)
);

function isBranchListSortKey(field: string): boolean {
  return BRANCH_SORT_KEYS.has(field);
}

const BRANCH_LOWERING: ListQueryLoweringList<BranchListLegacyFilterParam> = {
  fields: BRANCH_LIST_QUERY_FIELDS,
  writeBound: writeBranchBound,
  writeSorts: writeBranchSorts,
};
