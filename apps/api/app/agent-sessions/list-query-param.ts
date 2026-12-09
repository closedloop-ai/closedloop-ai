import { CLOUD_SESSION_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/session-list-query-capabilities";
import {
  lowerSessionListQueryExpression,
  type SessionListLoweringTarget,
} from "@repo/api/src/types/session-list-query-lowering";
import {
  SESSION_LIST_FIELD_BY_LEGACY_PARAM,
  SESSION_LIST_QUERY_COMPANION_PARAMS,
} from "@repo/api/src/types/session-list-query-registry";
import type { z } from "zod";
import {
  createListQueryBoundaryPreprocess,
  listQueryRefusalMetadata as listQueryBoundaryRefusalMetadata,
} from "@/lib/list-query-param";

export type ListQueryRequestTarget = SessionListLoweringTarget & {
  listParamNames: ReadonlySet<string>;
};

export function createListQueryPreprocess(
  target: ListQueryRequestTarget
): (value: unknown, ctx: z.RefinementCtx) => unknown {
  return createListQueryBoundaryPreprocess({
    fieldByLegacyParam: SESSION_LIST_FIELD_BY_LEGACY_PARAM,
    isMixedParam: (name) =>
      target.listParamNames.has(name) &&
      !SESSION_LIST_QUERY_COMPANION_PARAMS.has(name),
    targetFor: () => target,
    lower: (expression, loweringTarget) =>
      lowerSessionListQueryExpression(
        expression,
        CLOUD_SESSION_LIST_QUERY_CAPABILITY,
        loweringTarget
      ),
  });
}

export const listQueryRefusalMetadata = listQueryBoundaryRefusalMetadata;
