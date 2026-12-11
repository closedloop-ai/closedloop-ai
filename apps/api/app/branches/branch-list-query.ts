import {
  BRANCH_CONTRIBUTOR_USER_ID_PARAM,
  BRANCH_EVALUATION_NOW_PARAM,
  BRANCH_LOC_MAX_PARAM,
  BRANCH_LOC_MIN_PARAM,
  BRANCH_SESSION_PRESENCE_PARAM,
  BranchSessionPresence,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_MAX_FILTER_VALUE_LENGTH,
  BRANCH_LIST_MAX_FILTER_VALUES,
  BRANCH_LIST_MAX_OFFSET,
  BRANCH_LIST_OFFSET_CURSOR_PATTERN,
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BRANCH_LIST_SERVER_PAGE_SIZE_MAX,
  BranchListLastActiveRange,
  BranchListPageMode,
  BranchListPullRequestPresence,
  BranchListSortDirection,
  BranchListSortKey,
  isBranchListServerPageSize,
  RETIRED_BRANCH_LIST_COLLABORATORS_FILTER,
} from "@repo/api/src/types/branch-list-contract";
import { CLOUD_BRANCH_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/branch-list-query-capabilities";
import { lowerBranchListQueryExpression } from "@repo/api/src/types/branch-list-query-lowering";
import {
  BRANCH_LIST_FIELD_BY_LEGACY_PARAM,
  BRANCH_LIST_QUERY_VOCABULARY,
  BRANCH_LIST_SET_PARAMS,
} from "@repo/api/src/types/branch-list-query-registry";
import {
  BRANCH_LIST_BLANK_OPERAND_SEMANTICS,
  BRANCH_LIST_OPERAND_SEMANTICS,
  type BranchListBlankOperand,
} from "@repo/api/src/types/branch-list-value-semantics";
import {
  BRANCH_TRACE_CURSOR_PATTERN,
  BranchTracePageMode,
} from "@repo/api/src/types/branch-trace-paging";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import { isListQueryAxisParam } from "@repo/api/src/types/list-query-legacy-params";
import type { ListQueryLoweringTarget } from "@repo/api/src/types/list-query-lowering";
import { anchorListQueryWindowBound } from "@repo/api/src/types/list-query-ordering-semantics";
import {
  ListQueryOperandCase,
  ListQueryOperandDisposition,
} from "@repo/api/src/types/list-query-value-semantics";
import {
  PRIORITY_UNSET_VALUE,
  PRIORITY_VALUES,
} from "@repo/api/src/types/search-query";
import { z } from "zod";
import { createListQueryBoundaryPreprocess } from "@/lib/list-query-param";
import { isRecord } from "@/lib/type-guards";
import { branchListSnapshotSchema } from "./branch-list-snapshot";
import {
  BRANCH_TRACE_DEFAULT_LIMIT,
  BRANCH_TRACE_MAX_LIMIT,
} from "./branch-read-service/trace-page-slice";

export const BRANCH_LIST_DEFAULT_LIMIT = 50;

export const BRANCH_LIST_MAX_LIMIT = BRANCH_LIST_SERVER_PAGE_SIZE_MAX;
const BRANCH_TRACE_MAX_OFFSET = 10_000;
export const BRANCH_LOC_MAX_VALUE = 10_000_000;
const legacyOnlyFilterKeys = [
  "repo",
  "repository",
  "status",
  "projectId",
  BRANCH_CONTRIBUTOR_USER_ID_PARAM,
  BRANCH_SESSION_PRESENCE_PARAM,
] as const;
const serverOnlyFilterKeys = [
  "names",
  "owners",
  "statuses",
  "pullRequests",
  "lastActiveRanges",
  "repositories",
  "tags",
  "priorities",
  "sortKey",
  "sortDir",
] as const;

const branchFilterStatusValues = [
  BranchStatus.Open,
  BranchStatus.Merged,
  BranchStatus.Closed,
  BranchStatus.Draft,
] as const;
const branchServerFilterStatusValues = [
  ...branchFilterStatusValues,
  BranchStatus.Review,
  BranchStatus.Blocked,
] as const;
const branchPullRequestPresenceValues = [
  BranchListPullRequestPresence.Linked,
  BranchListPullRequestPresence.None,
] as const;
const branchLastActiveRangeValues = [
  BranchListLastActiveRange.WithinLastHour,
  BranchListLastActiveRange.OneToSixHours,
  BranchListLastActiveRange.SevenToTwentyFourHours,
  BranchListLastActiveRange.OneDayOrMore,
] as const;

const branchPriorityFilterValues = [
  PRIORITY_UNSET_VALUE,
  ...PRIORITY_VALUES,
] as const;

function locBoundSchema(operand: BranchListBlankOperand) {
  return z.preprocess(
    blankOperandValue(operand),
    z.coerce.number().int().min(0).max(BRANCH_LOC_MAX_VALUE).optional()
  );
}

const branchListQueryShapeSchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(BRANCH_LIST_MAX_LIMIT)
      .default(BRANCH_LIST_DEFAULT_LIMIT),
    offset: z.coerce
      .number()
      .int()
      .min(0)
      .max(BRANCH_LIST_MAX_OFFSET)
      .default(0),
    listSnapshot: branchListSnapshotSchema.optional(),
    pageMode: z.enum(Object.values(BranchListPageMode)).optional(),
    offsetCursor: z
      .string()
      .regex(BRANCH_LIST_OFFSET_CURSOR_PATTERN)
      .optional(),
    names: repeatedStringSchema(BRANCH_LIST_MAX_FILTER_VALUES).optional(),
    owners: repeatedStringSchema(BRANCH_LIST_MAX_FILTER_VALUES).optional(),
    statuses: repeatedEnumSchema(
      branchServerFilterStatusValues,
      BRANCH_LIST_MAX_FILTER_VALUES
    ).optional(),
    pullRequests: repeatedEnumSchema(
      branchPullRequestPresenceValues,
      BRANCH_LIST_MAX_FILTER_VALUES
    ).optional(),
    lastActiveRanges: repeatedEnumSchema(
      branchLastActiveRangeValues,
      BRANCH_LIST_MAX_FILTER_VALUES
    ).optional(),
    repositories: repeatedStringSchema(
      BRANCH_LIST_MAX_FILTER_VALUES
    ).optional(),
    tags: repeatedStringSchema(BRANCH_LIST_MAX_FILTER_VALUES).optional(),
    priorities: repeatedEnumSchema(
      branchPriorityFilterValues,
      BRANCH_LIST_MAX_FILTER_VALUES
    ).optional(),
    sortKey: z.enum(Object.values(BranchListSortKey)).optional(),
    sortDir: z.enum(Object.values(BranchListSortDirection)).optional(),
    repo: repeatedStringSchema(BRANCH_LIST_MAX_FILTER_VALUES).optional(),
    repository: repeatedStringSchema(BRANCH_LIST_MAX_FILTER_VALUES).optional(),
    status: repeatedEnumSchema(
      branchFilterStatusValues,
      BRANCH_LIST_MAX_FILTER_VALUES
    ).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    startDate: windowBoundSchema(),
    endDate: windowBoundSchema(),
    projectId: repeatedStringSchema(BRANCH_LIST_MAX_FILTER_VALUES).optional(),
    [BRANCH_CONTRIBUTOR_USER_ID_PARAM]: z.string().trim().uuid().optional(),
    [BRANCH_SESSION_PRESENCE_PARAM]: z
      .enum([BranchSessionPresence.Has, BranchSessionPresence.None])
      .optional(),
    [BRANCH_LOC_MIN_PARAM]: locBoundSchema(BRANCH_LOC_MIN_PARAM),
    [BRANCH_LOC_MAX_PARAM]: locBoundSchema(BRANCH_LOC_MAX_PARAM),
  })
  .strict();

export const BRANCH_LIST_QUERY_PARAM_KEYS: readonly string[] = Object.keys(
  branchListQueryShapeSchema.shape
);

const branchListQueryObjectSchema = branchListQueryShapeSchema
  .refine(
    (query) =>
      query[BRANCH_LOC_MIN_PARAM] === undefined ||
      query[BRANCH_LOC_MAX_PARAM] === undefined ||
      query[BRANCH_LOC_MIN_PARAM] <= query[BRANCH_LOC_MAX_PARAM],
    {
      message: `${BRANCH_LOC_MIN_PARAM} must be less than or equal to ${BRANCH_LOC_MAX_PARAM}`,
      path: [BRANCH_LOC_MIN_PARAM],
    }
  )
  .refine(
    (query) =>
      query.pageMode !== BranchListPageMode.Server ||
      (isBranchListServerPageSize(query.limit) &&
        query.offset % query.limit === 0),
    {
      message: "server pages require a supported limit and aligned offset",
      path: ["limit"],
    }
  )
  .superRefine((query, context) => {
    if (
      query.offsetCursor &&
      (query.pageMode !== BranchListPageMode.Server || query.offset !== 0)
    ) {
      context.addIssue({
        code: "custom",
        message: "A Branches cursor requires server paging and no offset",
        path: ["offsetCursor"],
      });
    }
    const incompatibleKeys =
      query.pageMode === BranchListPageMode.Server
        ? legacyOnlyFilterKeys
        : serverOnlyFilterKeys;
    for (const key of incompatibleKeys) {
      if (query[key] !== undefined) {
        context.addIssue({
          code: "custom",
          message:
            query.pageMode === BranchListPageMode.Server
              ? `${key} is not supported in server page mode`
              : `${key} requires pageMode=${BranchListPageMode.Server}`,
          path: [key],
        });
      }
    }
  });

function dropRetiredParams(value: unknown): unknown {
  if (
    BRANCH_LIST_OPERAND_SEMANTICS[ListQueryOperandCase.Retired] !==
      ListQueryOperandDisposition.Ignore ||
    !isRecord(value) ||
    !Object.keys(value).some((param) => RETIRED_BRANCH_LIST_PARAMS.has(param))
  ) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      ([param]) => !RETIRED_BRANCH_LIST_PARAMS.has(param)
    )
  );
}

export const branchListQuerySchema = z.preprocess(
  (value, ctx) => lowerBranchListQueryParam(dropRetiredParams(value), ctx),
  branchListQueryObjectSchema
);

export const branchAnalyticsQuerySchema = z.preprocess(
  addServerPagingDefaults,
  branchListQuerySchema
);

const branchTracePagedQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(BRANCH_TRACE_MAX_LIMIT)
      .default(BRANCH_TRACE_DEFAULT_LIMIT),
    offset: z.coerce
      .number()
      .int()
      .min(0)
      .max(BRANCH_TRACE_MAX_OFFSET)
      .default(0),
  })
  .strict();

const branchTraceCompleteQuerySchema = z
  .object({
    complete: z.literal("true").transform(() => true as const),
  })
  .strict();

export const branchTraceCursorQuerySchema = z
  .object({
    pageMode: z.literal(BranchTracePageMode.Cursor),
    cursor: z.string().regex(BRANCH_TRACE_CURSOR_PATTERN).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(BRANCH_TRACE_MAX_LIMIT)
      .default(BRANCH_TRACE_DEFAULT_LIMIT),
  })
  .strict();

export const branchTraceQuerySchema = z.union([
  branchTraceCursorQuerySchema,
  branchTraceCompleteQuerySchema,
  branchTracePagedQuerySchema,
]);

export type BranchListQuery = z.infer<typeof branchListQuerySchema>;

/**
 * A list query plus the instant the read is evaluated at.
 *
 * ISS-10350: `evaluationNow` is server-internal and is NEVER accepted from a
 * client. An initial read captures its own clock, and a continuation restores
 * the clock from the verified cursor. SQL membership, ordering, pagination,
 * and counts in each envelope then describe ONE instant. The clock used to
 * also be a query parameter, and
 * a client that latched a previous response's value wedged the whole surface
 * once its copy aged past the producer's freshness bound.
 */
export type BranchListOperationQuery = BranchListQuery & {
  evaluationNow?: Date;
};
export type BranchTraceQuery = z.infer<typeof branchTraceQuerySchema>;
export type BranchTraceCursorQuery = z.infer<
  typeof branchTraceCursorQuerySchema
>;

function blankOperandValue(
  operand: BranchListBlankOperand
): (value: unknown) => unknown {
  return (value: unknown): unknown => {
    if (!(typeof value === "string" && value.trim() === "")) {
      return value;
    }
    if (
      BRANCH_LIST_BLANK_OPERAND_SEMANTICS[operand] ===
      ListQueryOperandDisposition.TreatAsAbsent
    ) {
      return;
    }
    return Number.NaN;
  };
}

function addServerPagingDefaults(value: unknown): unknown {
  const parsed = z.record(z.string(), z.unknown()).safeParse(value);
  if (!parsed.success || parsed.data.pageMode !== BranchListPageMode.Server) {
    return value;
  }
  return {
    ...parsed.data,
    limit: parsed.data.limit ?? BRANCH_LIST_SERVER_PAGE_SIZE,
    offset: parsed.data.offset ?? 0,
  };
}

function repeatedStringSchema(maxValues: number) {
  return z
    .union([
      z.string().min(1).max(BRANCH_LIST_MAX_FILTER_VALUE_LENGTH),
      z.array(z.string().min(1).max(BRANCH_LIST_MAX_FILTER_VALUE_LENGTH)),
    ])
    .transform((value) => (Array.isArray(value) ? value : [value]))
    .refine((value) => value.length <= maxValues, {
      message: `Expected at most ${maxValues} values`,
    });
}

function repeatedEnumSchema<
  const Values extends readonly [string, ...string[]],
>(values: Values, maxValues: number) {
  const itemSchema = z.enum(values);
  return z
    .union([itemSchema, z.array(itemSchema)])
    .transform((value) => (Array.isArray(value) ? value : [value]))
    .refine((value) => value.length <= maxValues, {
      message: `Expected at most ${maxValues} values`,
    });
}

function windowBoundSchema() {
  return z.preprocess(anchorListQueryWindowBound, z.coerce.date().optional());
}

function branchListQueryTarget(
  rest: Readonly<Record<string, unknown>>
): ListQueryLoweringTarget {
  const refused: readonly string[] =
    rest.pageMode === BranchListPageMode.Server
      ? legacyOnlyFilterKeys
      : serverOnlyFilterKeys;
  return {
    acceptedParams: new Set(
      BRANCH_LIST_QUERY_PARAM_KEYS.filter((name) => !refused.includes(name))
    ),
    repeatableParams: BRANCH_LIST_SET_PARAMS,
  };
}

const branchListQueryBoundary = createListQueryBoundaryPreprocess({
  fieldByLegacyParam: BRANCH_LIST_FIELD_BY_LEGACY_PARAM,
  isMixedParam: (name) =>
    isListQueryAxisParam(name, BRANCH_LIST_QUERY_VOCABULARY),
  targetFor: branchListQueryTarget,
  lower: (expression, target) =>
    lowerBranchListQueryExpression(
      withoutRetiredClauses(expression),
      CLOUD_BRANCH_LIST_QUERY_CAPABILITY,
      target
    ),
});

function lowerBranchListQueryParam(
  value: unknown,
  ctx: z.RefinementCtx
): unknown {
  return branchListQueryBoundary(value, ctx);
}

const RETIRED_BRANCH_LIST_PARAMS: ReadonlySet<string> = new Set([
  BRANCH_EVALUATION_NOW_PARAM,
  RETIRED_BRANCH_LIST_COLLABORATORS_FILTER,
]);

const RETIRED_BRANCH_LIST_FIELDS: ReadonlySet<string> = new Set([
  RETIRED_BRANCH_LIST_COLLABORATORS_FILTER,
]);

function withoutRetiredClauses(
  expression: ListQueryExpression
): ListQueryExpression {
  const filters = expression.filters?.filter(
    (clause) => !RETIRED_BRANCH_LIST_FIELDS.has(clause.field)
  );
  return filters === undefined ? expression : { ...expression, filters };
}
