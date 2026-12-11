import { z } from "zod";
import {
  LIST_PAGE_CURSOR_MAX_LENGTH,
  LIST_PAGE_GROUP_KEY_MAX_LENGTH,
  LIST_PAGE_GROUP_PARAM_MAX_LENGTH,
  ListPageMode,
  ListPageView,
} from "./list-page-contract.ts";
import { listQueryExpressionSchema } from "./list-query-expression-schema.ts";
import { TABLE_PAGE_SIZE_MAX } from "./table-page-size-limits.ts";

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export function listPageRequestShape(maxSearchLength: number) {
  return {
    pageMode: z.literal(ListPageMode.Keyset),
    listQuery: listQueryExpressionSchema.optional(),
    search: z
      .string()
      .trim()
      .max(maxSearchLength)
      .transform((term) => (term === "" ? undefined : term))
      .optional(),
    limit: z.coerce.number().int().min(1).max(TABLE_PAGE_SIZE_MAX),
    cursor: z
      .string()
      .min(1)
      .max(LIST_PAGE_CURSOR_MAX_LENGTH)
      .regex(BASE64URL_PATTERN)
      .optional(),
    view: z.enum(ListPageView).optional(),
    groupBy: z.string().min(1).max(LIST_PAGE_GROUP_PARAM_MAX_LENGTH).optional(),
    groupKey: z.string().min(1).max(LIST_PAGE_GROUP_KEY_MAX_LENGTH).optional(),
  };
}

export function addListPageRequestIssues(
  query: {
    view?: ListPageView;
    groupBy?: string;
    groupKey?: string;
    cursor?: string;
  },
  ctx: z.RefinementCtx
): void {
  const isGroups = query.view === ListPageView.Groups;
  if (isGroups && query.groupBy === undefined) {
    ctx.addIssue({
      code: "custom",
      message: "view=groups requires groupBy",
      path: ["groupBy"],
    });
  }
  if (isGroups && query.cursor !== undefined) {
    ctx.addIssue({
      code: "custom",
      message: "view=groups returns every header at once and takes no cursor",
      path: ["cursor"],
    });
  }
  if (isGroups && query.groupKey !== undefined) {
    ctx.addIssue({
      code: "custom",
      message: "groupKey pages one group's rows; view=groups returns headers",
      path: ["groupKey"],
    });
  }
  if (query.groupKey !== undefined && query.groupBy === undefined) {
    ctx.addIssue({
      code: "custom",
      message: "groupKey requires groupBy",
      path: ["groupKey"],
    });
  }
  if (
    !isGroups &&
    query.groupBy !== undefined &&
    query.groupKey === undefined
  ) {
    ctx.addIssue({
      code: "custom",
      message: "groupBy on a rows view requires the groupKey it pages",
      path: ["groupKey"],
    });
  }
}

export const listPageSecondaryGroupShape = {
  secondaryGroupBy: z
    .string()
    .min(1)
    .max(LIST_PAGE_GROUP_PARAM_MAX_LENGTH)
    .optional(),
  secondaryGroupKey: z
    .string()
    .min(1)
    .max(LIST_PAGE_GROUP_KEY_MAX_LENGTH)
    .optional(),
};

export function addListPageSecondaryGroupIssues(
  query: {
    view?: ListPageView;
    groupBy?: string;
    secondaryGroupBy?: string;
    secondaryGroupKey?: string;
  },
  ctx: z.RefinementCtx
): void {
  const isGroups = query.view === ListPageView.Groups;
  const issue = (message: string, path: string) =>
    ctx.addIssue({ code: "custom", message, path: [path] });
  if (query.secondaryGroupBy !== undefined && query.groupBy === undefined) {
    issue("secondaryGroupBy requires groupBy", "secondaryGroupBy");
  }
  if (
    query.secondaryGroupBy !== undefined &&
    query.secondaryGroupBy === query.groupBy
  ) {
    issue("secondaryGroupBy must differ from groupBy", "secondaryGroupBy");
  }
  if (
    query.secondaryGroupKey !== undefined &&
    query.secondaryGroupBy === undefined
  ) {
    issue("secondaryGroupKey requires secondaryGroupBy", "secondaryGroupKey");
  }
  if (isGroups && query.secondaryGroupKey !== undefined) {
    issue(
      "secondaryGroupKey pages one cell's rows; view=groups returns headers",
      "secondaryGroupKey"
    );
  }
  if (
    !isGroups &&
    query.secondaryGroupBy !== undefined &&
    query.secondaryGroupKey === undefined
  ) {
    issue(
      "secondaryGroupBy on a rows view requires the secondaryGroupKey it pages",
      "secondaryGroupKey"
    );
  }
}

export const listPageIncludeAggregatesShape = {
  includeAggregates: z
    .literal("false")
    .transform(() => false as const)
    .optional(),
};

export function addListPageIncludeAggregatesIssues(
  query: { includeAggregates?: false; groupKey?: string },
  ctx: z.RefinementCtx
): void {
  if (query.includeAggregates === false && query.groupKey === undefined) {
    ctx.addIssue({
      code: "custom",
      message: "includeAggregates=false requires a group member page",
      path: ["includeAggregates"],
    });
  }
}
