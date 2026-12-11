import type { JsonObject } from "@repo/api/src/types/common";
import {
  type ListQueryCapability,
  resolveListQueryCapability,
} from "@repo/api/src/types/list-query-capability";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  type ListQueryExpression,
  ListQueryRefusal,
  type ListQueryRefused,
} from "@repo/api/src/types/list-query-expression";
import { parseListQueryExpression } from "@repo/api/src/types/list-query-expression-schema";
import {
  type ListQueryLoweringResult,
  type ListQueryLoweringTarget,
  malformed,
} from "@repo/api/src/types/list-query-lowering";
import { z } from "zod";
import { recordRequestListQueryRefusal } from "@/lib/observability/request-span-attribution";
import { isRecord } from "@/lib/type-guards";

const REFUSAL_ISSUE_PARAM = "listQueryRefused";

export type ListQueryBoundaryList = {
  fieldByLegacyParam: ReadonlyMap<string, string>;
  isMixedParam: (name: string) => boolean;
  targetFor: (
    rest: Readonly<Record<string, unknown>>
  ) => ListQueryLoweringTarget;
  lower: (
    expression: ListQueryExpression,
    target: ListQueryLoweringTarget
  ) => ListQueryLoweringResult<Readonly<Record<string, unknown>>>;
};

export function createListQueryBoundaryPreprocess(
  list: ListQueryBoundaryList
): (value: unknown, ctx: z.RefinementCtx) => unknown {
  return (value, ctx) => {
    if (!isRecord(value) || value[LIST_QUERY_EXPRESSION_PARAM] === undefined) {
      return value;
    }
    const { [LIST_QUERY_EXPRESSION_PARAM]: raw, ...rest } = value;
    const lowered = lowerRequest(raw, rest, list);
    if (!lowered.ok) {
      addRefusalIssue(ctx, lowered.refused);
      return value;
    }
    return { ...rest, ...lowered.params };
  };
}

export type ListPageBoundaryList = {
  capabilityFor: (expression: ListQueryExpression) => ListQueryCapability;
  fieldByLegacyParam: ReadonlyMap<string, string>;
  isMixedParam: (name: string) => boolean;
};

export function createListPageBoundaryPreprocess(
  list: ListPageBoundaryList
): (value: unknown, ctx: z.RefinementCtx) => unknown {
  return createListQueryBoundaryPreprocess({
    fieldByLegacyParam: list.fieldByLegacyParam,
    isMixedParam: list.isMixedParam,
    targetFor: () => KEYSET_LOWERING_TARGET,
    lower: (expression) => {
      const checked = resolveListQueryCapability(
        expression,
        list.capabilityFor(expression)
      );
      if (!checked.ok) {
        return checked;
      }
      return {
        ok: true,
        params: { [LIST_QUERY_EXPRESSION_PARAM]: expression },
      };
    },
  });
}

const KEYSET_LOWERING_TARGET: ListQueryLoweringTarget = {
  acceptedParams: new Set(),
  repeatableParams: new Set(),
};

export function listQueryRefusalMetadata(
  issues: readonly z.core.$ZodIssue[]
): { code: string; details: JsonObject } | undefined {
  for (const issue of issues) {
    if (issue.code !== "custom") {
      continue;
    }
    const refused = refusalIssueParamsSchema.safeParse(issue.params);
    if (refused.success) {
      const refusal = refused.data[REFUSAL_ISSUE_PARAM];
      recordRequestListQueryRefusal(refusal.code);
      return refusal;
    }
  }
  return undefined;
}

function lowerRequest(
  raw: unknown,
  rest: Record<string, unknown>,
  list: ListQueryBoundaryList
): ListQueryLoweringResult<Readonly<Record<string, unknown>>> {
  const mixed = Object.keys(rest).find(list.isMixedParam);
  if (mixed !== undefined) {
    const field = list.fieldByLegacyParam.get(mixed);
    return {
      ok: false,
      refused: malformed(field === undefined ? {} : { field }),
    };
  }
  if (typeof raw !== "string") {
    return { ok: false, refused: malformed({}) };
  }
  const parsed = parseListQueryExpression(raw);
  if (!parsed.ok) {
    return parsed;
  }
  return list.lower(parsed.expression, list.targetFor(rest));
}

function addRefusalIssue(
  ctx: z.RefinementCtx,
  refused: ListQueryRefused
): void {
  ctx.addIssue({
    code: "custom",
    message: `list query refused (${refused.code})`,
    path: [LIST_QUERY_EXPRESSION_PARAM],
    params: { [REFUSAL_ISSUE_PARAM]: refused },
  });
}

const refusalIssueParamsSchema = z.object({
  [REFUSAL_ISSUE_PARAM]: z.object({
    code: z.enum(Object.values(ListQueryRefusal)),
    details: z.object({
      field: z.string().optional(),
      operator: z.string().optional(),
    }),
  }),
});
