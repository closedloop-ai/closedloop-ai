import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { branchServerPageQueryShape } from "@repo/api/src/types/branch-list-contract-schema";
import { DESKTOP_BRANCH_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/branch-list-query-capabilities";
import { lowerBranchListQueryExpression } from "@repo/api/src/types/branch-list-query-lowering";
import {
  BRANCH_LIST_FIELD_BY_LEGACY_PARAM,
  BRANCH_LIST_QUERY_VOCABULARY,
  BRANCH_LIST_SET_PARAMS,
} from "@repo/api/src/types/branch-list-query-registry";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  type ListQueryRefused,
} from "@repo/api/src/types/list-query-expression";
import { parseListQueryExpressionValue } from "@repo/api/src/types/list-query-expression-schema";
import { isListQueryAxisParam } from "@repo/api/src/types/list-query-legacy-params";
import {
  type ListQueryLoweringTarget,
  malformed,
} from "@repo/api/src/types/list-query-lowering";
import { z } from "zod";

export class BranchListQueryRefusedError extends Error {
  readonly refused: ListQueryRefused;

  constructor(refused: ListQueryRefused) {
    super(`list query refused (${refused.code})`);
    this.name = "BranchListQueryRefusedError";
    this.refused = refused;
  }
}

export function compileBranchListQueryRequest(value: unknown): unknown {
  const request = requestRecordSchema.safeParse(value);
  if (
    !request.success ||
    request.data[LIST_QUERY_EXPRESSION_PARAM] === undefined
  ) {
    return value;
  }
  const { [LIST_QUERY_EXPRESSION_PARAM]: listQuery, ...rest } = request.data;
  const mixed = Object.keys(rest).find(
    (name) =>
      rest[name] !== undefined &&
      isListQueryAxisParam(name, BRANCH_LIST_QUERY_VOCABULARY)
  );
  if (mixed !== undefined) {
    const field = BRANCH_LIST_FIELD_BY_LEGACY_PARAM.get(mixed);
    throw new BranchListQueryRefusedError(
      malformed(field === undefined ? {} : { field })
    );
  }
  const parsed = parseListQueryExpressionValue(listQuery);
  if (!parsed.ok) {
    throw new BranchListQueryRefusedError(parsed.refused);
  }
  const lowered = lowerBranchListQueryExpression(
    parsed.expression,
    DESKTOP_BRANCH_LIST_QUERY_CAPABILITY,
    rest.pageMode === BranchListPageMode.Server
      ? SERVER_PAGE_TARGET
      : LEGACY_READ_TARGET
  );
  if (!lowered.ok) {
    throw new BranchListQueryRefusedError(lowered.refused);
  }
  return { ...rest, ...lowered.params };
}

const requestRecordSchema = z.record(z.string(), z.unknown());

const SERVER_PAGE_TARGET: ListQueryLoweringTarget = {
  acceptedParams: new Set(Object.keys(branchServerPageQueryShape)),
  repeatableParams: BRANCH_LIST_SET_PARAMS,
};

const LEGACY_READ_TARGET: ListQueryLoweringTarget = {
  acceptedParams: new Set(["startDate", "endDate", "locMin", "locMax"]),
  repeatableParams: BRANCH_LIST_SET_PARAMS,
};
