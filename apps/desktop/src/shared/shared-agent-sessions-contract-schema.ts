import { SESSION_QUALITY_VALUES } from "@repo/api/src/agent-session-filters";
import { AGENT_SESSION_COMPARISON_MODES } from "@repo/api/src/types/agent-session-usage-comparison";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import { z } from "zod";
import type {
  SharedAgentSessionsGroupRequest,
  SharedAgentSessionsListRequest,
  SharedAgentSessionsQuery,
} from "./shared-agent-sessions-contract.js";

const optionalString = z.string().optional().catch(undefined);
const optionalNumber = z.number().optional().catch(undefined);
const optionalBoolean = z.boolean().optional().catch(undefined);

const optionalStringArray = z
  .array(z.unknown())
  .transform((entries) =>
    entries.filter((entry): entry is string => typeof entry === "string")
  )
  .optional()
  .catch(undefined);

export const sharedAgentSessionsQueryShape = {
  componentSlug: z.string().min(1).max(4096).optional(),
  startDate: optionalString,
  endDate: optionalString,
  completedAfter: optionalString,
  harness: optionalString,
  status: optionalString,
  search: optionalString,
  userId: optionalString,
  teamId: optionalString,
  projectId: optionalString,
  statuses: optionalStringArray,
  userIds: optionalStringArray,
  repositories: optionalStringArray,
  harnesses: optionalStringArray,
  models: optionalStringArray,
  autonomyTiers: optionalStringArray,
  costBuckets: optionalStringArray,
  changePresence: optionalStringArray,
  prAssociation: optionalStringArray,
  priorities: z.custom<readonly string[]>().optional(),
  quality: z.enum(SESSION_QUALITY_VALUES).optional().catch(undefined),
  countOnly: optionalBoolean,
  limit: optionalNumber,
  offset: optionalNumber,
  sortBy: optionalString,
  sortDir: z.enum(["asc", "desc"]).optional().catch(undefined),
  sorts: z.custom<readonly string[]>().optional(),
  listQuery: z.custom<ListQueryExpression>().optional(),
  group: z.custom<SharedAgentSessionsGroupRequest>().optional(),
  comparison: z
    .enum(AGENT_SESSION_COMPARISON_MODES)
    .optional()
    .catch(undefined),
} satisfies Record<keyof SharedAgentSessionsQuery, z.ZodTypeAny>;

export const sharedAgentSessionsQuerySchema = z.object(
  sharedAgentSessionsQueryShape
);

export const sharedAgentSessionsListRequestShape = {
  ...sharedAgentSessionsQueryShape,
  ids: optionalStringArray,
} satisfies Record<keyof SharedAgentSessionsListRequest, z.ZodTypeAny>;

export const sharedAgentSessionsListRequestSchema = z.object(
  sharedAgentSessionsListRequestShape
);
