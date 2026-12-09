import { SESSION_QUALITY_VALUES } from "@repo/api/src/agent-session-filters";
import { decodeAgentComponentInvocationSessionTreeCursor } from "@repo/api/src/types/agent-component-invocation-session-tree";
import {
  AGENT_SESSION_VIEWER_SCOPE_OPTIONS,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { decodeSessionEventCursor } from "@repo/api/src/types/agent-session-event-cursor";
import {
  SESSION_LIST_MAX_FILTER_VALUES,
  SESSION_LIST_MAX_LIMIT,
  SESSION_LIST_MAX_OFFSET,
} from "@repo/api/src/types/agent-session-list-limits";
import { AGENT_SESSION_NAME_MAX_CHARS } from "@repo/api/src/types/agent-session-rename";
import { parseSessionSortRule } from "@repo/api/src/types/agent-session-sort";
import { AGENT_SESSION_USAGE_ATTRIBUTION_OPTIONS } from "@repo/api/src/types/agent-session-usage-attribution";
import { AGENT_SESSION_COMPARISON_MODES } from "@repo/api/src/types/agent-session-usage-comparison";
import { Priority } from "@repo/api/src/types/common";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import { isBelowPgTimestampFloor } from "@repo/api/src/types/pg-timestamp-floor";
import { containsNulCharacter } from "@repo/api/src/types/postgres-text";
import { PRIORITY_FILTER_VALUES } from "@repo/api/src/types/priority-filter";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { z } from "zod";
import { isStorableInt4Count } from "@/lib/int4-column-bounds";
import { isUuid } from "@/lib/is-uuid";
import { repeatedQueryArray } from "@/lib/repeated-query-array";
import {
  sanitizedTextFields,
  sanitizeTextFields,
} from "@/lib/sanitize-text-fields";
import { optionalSingleArtifactEditSurface } from "@/lib/single-artifact-edit-surface";
import { pageBoundValidator } from "@/lib/validators/pagination";
import {
  createListQueryPreprocess,
  type ListQueryRequestTarget,
} from "./list-query-param";
import {
  AGENT_SESSION_BULK_ASSIGN_MAX_IDS,
  AgentSessionBulkAssignField,
  type AgentSessionBulkAssignRequest,
  type AgentSessionCreateRequest,
  type AgentSessionUpdateRequest,
} from "./write-contract";

const isoDateQuerySchema = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)), "Invalid date")
  .refine(
    (value) => !isBelowPgTimestampFloor(Date.parse(value)),
    "Date is before the earliest instant a timestamp column can hold"
  );

const optionalNonEmptyStringSchema = z.string().trim().min(1).optional();
const optionalUuidSchema = z.string().uuid("Must be a valid UUID").optional();

const repeatableQuerySchemas = new Set<z.core.$ZodType>();

function queryArray<T extends z.ZodTypeAny>(element: T) {
  const schema = repeatedQueryArray(element, SESSION_LIST_MAX_FILTER_VALUES);
  repeatableQuerySchemas.add(schema);
  return schema;
}

const stringArrayQuerySchema = queryArray(z.string().trim().min(1));
const uuidArrayQuerySchema = queryArray(
  z.string().uuid("Must be a valid UUID")
);

export const AGENT_SESSION_SORT_COLUMNS = [
  "user",
  "status",
  "repo",
  "harness",
  "model",
  "autonomy",
  "duration",
  "cost",
  "started",
  "priority",

  "updated",
  "lastActivity",

  "assignee",
] as const;

export type AgentSessionSortColumn =
  (typeof AGENT_SESSION_SORT_COLUMNS)[number];

const AGENT_SESSION_SORT_COLUMN_SET = new Set<string>(
  AGENT_SESSION_SORT_COLUMNS
);
const AGENT_SESSION_SORT_DIRS = ["asc", "desc"] as const;
const AGENT_SESSION_SORT_DIR_SET = new Set<string>(AGENT_SESSION_SORT_DIRS);

export type AgentSessionSortRule = {
  column: AgentSessionSortColumn;
  dir: (typeof AGENT_SESSION_SORT_DIRS)[number];
};

const agentSessionSortRulesQuerySchema = queryArray(
  z.string().transform((raw, ctx): AgentSessionSortRule => {
    const parts = parseSessionSortRule(raw);
    if (
      parts === null ||
      !AGENT_SESSION_SORT_COLUMN_SET.has(parts.column) ||
      !AGENT_SESSION_SORT_DIR_SET.has(parts.dir)
    ) {
      ctx.addIssue({
        code: "custom",
        message: `Invalid sort rule "${raw}" — expected <column>:<asc|desc>`,
      });
      return z.NEVER;
    }
    return {
      column: parts.column as AgentSessionSortColumn,
      dir: parts.dir as AgentSessionSortRule["dir"],
    };
  })
);

export const baseAgentSessionQueryShape = {
  componentSlug: z.string().trim().min(1).max(4096).optional(),
  startDate: isoDateQuerySchema.optional(),
  endDate: isoDateQuerySchema.optional(),

  completedAfter: isoDateQuerySchema.optional(),
  harness: optionalNonEmptyStringSchema,

  status: optionalNonEmptyStringSchema,
  statuses: stringArrayQuerySchema,
  userId: optionalUuidSchema,
  userIds: uuidArrayQuerySchema,
  repositories: stringArrayQuerySchema,

  harnesses: stringArrayQuerySchema,
  models: stringArrayQuerySchema,
  autonomyTiers: stringArrayQuerySchema,
  costBuckets: stringArrayQuerySchema,

  changePresence: stringArrayQuerySchema,
  prAssociation: stringArrayQuerySchema,

  priorities: queryArray(z.enum(PRIORITY_FILTER_VALUES)),

  quality: z.enum(SESSION_QUALITY_VALUES).optional(),

  search: optionalNonEmptyStringSchema,
  viewerScope: z.enum(AGENT_SESSION_VIEWER_SCOPE_OPTIONS).optional(),
  teamId: optionalUuidSchema,
  projectId: optionalUuidSchema,

  projectIds: uuidArrayQuerySchema,

  [LIST_QUERY_EXPRESSION_PARAM]: z.string().optional(),
} as const;

const rawBaseAgentSessionQuerySchema = z
  .object(baseAgentSessionQueryShape)
  .strict();
const rawAgentSessionListQuerySchema = rawBaseAgentSessionQuerySchema.extend({
  limit: z.coerce
    .number()
    .int()
    .positive()
    .max(SESSION_LIST_MAX_LIMIT)
    .optional(),
  offset: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(SESSION_LIST_MAX_OFFSET)
    .optional(),
  sortBy: z.enum(AGENT_SESSION_SORT_COLUMNS).optional(),
  sortDir: z.enum(AGENT_SESSION_SORT_DIRS).optional(),

  sorts: agentSessionSortRulesQuerySchema,
});

const rawAgentSessionUsageQuerySchema = rawBaseAgentSessionQuerySchema.extend({
  comparison: z.enum(AGENT_SESSION_COMPARISON_MODES).optional(),
  attribution: z.enum(AGENT_SESSION_USAGE_ATTRIBUTION_OPTIONS).optional(),
});
const legacyTeamIdQueryPreprocessor = z
  .object({
    viewerScope: z.enum(AGENT_SESSION_VIEWER_SCOPE_OPTIONS).optional(),
    teamId: optionalUuidSchema,
  })
  .passthrough();

export const baseAgentSessionQuerySchema = sessionReadQuerySchema(
  rawBaseAgentSessionQuerySchema
);

export const agentSessionListQuerySchema = sessionReadQuerySchema(
  rawAgentSessionListQuerySchema
);

export const agentSessionUsageQuerySchema = sessionReadQuerySchema(
  rawAgentSessionUsageQuerySchema
);

export const AGENT_SESSION_STATUS_COUNTS_REJECTED_QUERY_PARAM_NAMES = [
  "status",
  "statuses",
] as const;

export const agentSessionStatusCountsQuerySchema = sessionReadQuerySchema(
  rawBaseAgentSessionQuerySchema,
  AGENT_SESSION_STATUS_COUNTS_REJECTED_QUERY_PARAM_NAMES
).superRefine(refineStatusCountsQuery);

export type AgentSessionListQuery = Omit<
  z.infer<typeof agentSessionListQuerySchema>,
  typeof LIST_QUERY_EXPRESSION_PARAM
>;

export type AgentSessionUsageQuery = Omit<
  z.infer<typeof agentSessionUsageQuerySchema>,
  typeof LIST_QUERY_EXPRESSION_PARAM
>;

export function applyLegacyTeamIdScope(value: unknown): unknown {
  const parsed = legacyTeamIdQueryPreprocessor.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.teamId === undefined ||
    parsed.data.viewerScope !== undefined
  ) {
    return value;
  }
  return { ...parsed.data, viewerScope: AgentSessionViewerScope.Team };
}

export function refineTeamScopeQuery(
  params: {
    viewerScope?: AgentSessionViewerScope;
    teamId?: string;
  },
  ctx: z.RefinementCtx
): void {
  if (
    params.viewerScope === AgentSessionViewerScope.Team &&
    params.teamId === undefined
  ) {
    ctx.addIssue({
      code: "custom",
      message: "teamId is required when viewerScope is team",
      path: ["teamId"],
    });
  }
  if (
    params.viewerScope !== AgentSessionViewerScope.Team &&
    params.teamId !== undefined
  ) {
    ctx.addIssue({
      code: "custom",
      message: "teamId requires viewerScope team",
      path: ["teamId"],
    });
  }
}

function refineStatusCountsQuery(
  params: Record<string, unknown>,
  ctx: z.RefinementCtx
): void {
  for (const name of AGENT_SESSION_STATUS_COUNTS_REJECTED_QUERY_PARAM_NAMES) {
    const value = params[name];
    if (value === undefined || (Array.isArray(value) && value.length === 0)) {
      continue;
    }
    ctx.addIssue({
      code: "custom",
      message:
        "status filters are not accepted here — this endpoint counts every displayed status",
      path: [name],
    });
  }
}

export const AGENT_SESSION_LIST_QUERY_PARAM_NAMES = Object.keys(
  rawAgentSessionListQuerySchema.shape
);

export const AGENT_SESSION_STATUS_COUNTS_QUERY_PARAM_NAMES = Object.keys(
  rawBaseAgentSessionQuerySchema.shape
).filter(
  (name) =>
    !(
      AGENT_SESSION_STATUS_COUNTS_REJECTED_QUERY_PARAM_NAMES as readonly string[]
    ).includes(name)
);

export const AGENT_SESSION_REPEATABLE_QUERY_PARAM_NAMES = Object.entries(
  rawAgentSessionListQuerySchema.shape
)
  .filter(([, schema]) => repeatableQuerySchemas.has(schema))
  .map(([name]) => name);

const sessionStatusWriteSchema = z.enum(SESSION_STATUS);

const agentSessionCreateShape = {
  computeTargetId: z.uuid("Must be a valid UUID"),

  externalSessionId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(500).optional(),
  status: sessionStatusWriteSchema.optional(),
  projectId: z.uuid("Must be a valid UUID").nullable().optional(),
  ownerUserId: z.uuid("Must be a valid UUID").nullable().optional(),
  harness: z.string().trim().min(1).max(100).optional(),
  repositoryFullName: z.string().trim().min(1).max(500).nullable().optional(),
  startedAt: isoDateQuerySchema.optional(),
} satisfies Record<keyof AgentSessionCreateRequest, z.ZodTypeAny>;

export const agentSessionCreateBodySchema = z.object(agentSessionCreateShape);

const agentSessionUpdateShape = {
  name: z.string().trim().min(1).max(AGENT_SESSION_NAME_MAX_CHARS).optional(),
  status: sessionStatusWriteSchema.optional(),

  projectId: z.uuid("Must be a valid UUID").nullable().optional(),
  priority: z.enum(Priority).nullable().optional(),
  expectedPriority: z.enum(Priority).nullable().optional(),

  expectedName: z.string().optional(),
  expectedStatus: sessionStatusWriteSchema.optional(),
  expectedProjectId: z.uuid("Must be a valid UUID").nullable().optional(),
  surface: optionalSingleArtifactEditSurface,
} satisfies Record<keyof AgentSessionUpdateRequest, z.ZodTypeAny>;

export const agentSessionUpdateBodySchema = z.object(agentSessionUpdateShape);

const agentSessionBulkAssignShape = {
  sessionIds: z
    .array(z.uuid("Must be a valid UUID"))
    .min(1, "At least one session ID required")
    .max(AGENT_SESSION_BULK_ASSIGN_MAX_IDS),
  field: z.enum(AgentSessionBulkAssignField),
  value: z.uuid("Must be a valid UUID").nullable(),
} satisfies Record<keyof AgentSessionBulkAssignRequest, z.ZodTypeAny>;

export const agentSessionBulkAssignBodySchema = z.object(
  agentSessionBulkAssignShape
);

const SANITIZED_UPDATE_TEXT_FIELDS = sanitizedTextFields({
  name: true,
  status: false,
  projectId: false,
  priority: false,
  expectedPriority: false,
  expectedName: false,
  expectedStatus: false,
  expectedProjectId: false,
  surface: false,
} satisfies Record<keyof AgentSessionUpdateRequest, boolean>);

export const sanitizedAgentSessionUpdateBodySchema = sanitizeTextFields(
  agentSessionUpdateBodySchema,
  SANITIZED_UPDATE_TEXT_FIELDS
);

const SANITIZED_CREATE_TEXT_FIELDS = sanitizedTextFields({
  computeTargetId: false,
  externalSessionId: true,
  name: true,
  status: false,
  projectId: false,
  ownerUserId: false,
  harness: true,
  repositoryFullName: true,
  startedAt: false,
} satisfies Record<keyof AgentSessionCreateRequest, boolean>);

export const sanitizedAgentSessionCreateBodySchema = sanitizeTextFields(
  agentSessionCreateBodySchema,
  SANITIZED_CREATE_TEXT_FIELDS
);

const sessionEventsPageCursorParam = z
  .string()
  .trim()
  .min(1)
  .transform((value, ctx) => {
    const cursor = decodeSessionEventCursor(value);
    const instant = cursor ? Date.parse(cursor.createdAt) : Number.NaN;
    if (
      cursor &&
      Number.isFinite(instant) &&
      !isBelowPgTimestampFloor(instant) &&
      !containsNulCharacter(cursor.externalEventId)
    ) {
      return cursor;
    }
    ctx.addIssue({
      code: "custom",
      message: SESSION_EVENTS_CURSOR_REJECTION,
    });
    return z.NEVER;
  });

export const agentSessionEventsPageQuerySchema = z
  .object({
    cursor: sessionEventsPageCursorParam.optional(),
    limit: pageBoundValidator,
  })
  .strict();

export const agentSessionInvocationTreeQuerySchema = z
  .object({
    cursor: z
      .string()
      .trim()
      .min(1)
      .superRefine((value, ctx) => {
        if (!isQueryableInvocationTreeCursor(value)) {
          ctx.addIssue({
            code: "custom",
            message: SESSION_INVOCATION_TREE_CURSOR_REJECTION,
          });
        }
      })
      .optional(),
  })
  .strict();

export const SESSION_INVOCATION_TREE_CURSOR_REJECTION =
  "must be a nextCursor returned by this endpoint";

export const SESSION_EVENTS_CURSOR_REJECTION =
  "must be a nextCursor returned by this endpoint";

function isQueryableInvocationTreeCursor(value: string): boolean {
  const cursor = decodeAgentComponentInvocationSessionTreeCursor(value);
  return (
    cursor !== null &&
    isUuid(cursor.id) &&
    isStorableInt4Count(cursor.sequence) &&
    !containsNulCharacter(cursor.externalInvocationId)
  );
}

function sessionReadQuerySchema<TShape extends z.ZodRawShape>(
  raw: z.ZodObject<TShape>,
  refusedParams: readonly string[] = []
) {
  const lowerListQuery = createListQueryPreprocess(
    listQueryTarget(raw.shape, refusedParams)
  );
  return z
    .preprocess(
      (value, ctx) => applyLegacyTeamIdScope(lowerListQuery(value, ctx)),
      raw
    )
    .superRefine(refineTeamScopeQuery);
}

function listQueryTarget(
  shape: z.ZodRawShape,
  refusedParams: readonly string[]
): ListQueryRequestTarget {
  return {
    acceptedParams: new Set(
      Object.keys(shape).filter((name) => !refusedParams.includes(name))
    ),
    repeatableParams: new Set(
      Object.entries(shape)
        .filter(([, schema]) => repeatableQuerySchemas.has(schema))
        .map(([name]) => name)
    ),
    listParamNames: new Set(Object.keys(rawAgentSessionListQuerySchema.shape)),
  };
}
