import {
  AGENT_COMPONENT_INVENTORY_CAP,
  AGENT_COMPONENT_LIST_MAX_OFFSET,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import { z } from "zod";

export const AGENT_COMPONENT_LIST_DEFAULT_LIMIT = 50;
export const AGENT_COMPONENT_LIST_MAX_LIMIT = AGENT_COMPONENT_INVENTORY_CAP;

function queryArray<T extends z.ZodTypeAny>(element: T) {
  return z
    .preprocess((value) => {
      if (value === undefined) {
        return undefined;
      }
      return Array.isArray(value) ? [...new Set(value)] : [value];
    }, z.array(element))
    .optional();
}

const isoDateQuerySchema = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)), "Invalid date");

const agentComponentListQueryFields = z.object({
  kinds: queryArray(
    z.enum(Object.values(AgentComponentKind) as [string, ...string[]])
  ),
  collaborator: z.string().trim().min(1).optional(),
  owner: z.string().optional(),
  source: z.string().trim().min(1).optional(),
  harness: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(AGENT_COMPONENT_LIST_MAX_LIMIT)
    .default(AGENT_COMPONENT_LIST_DEFAULT_LIMIT),
  offset: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(AGENT_COMPONENT_LIST_MAX_OFFSET)
    .default(0),
  startDate: isoDateQuerySchema.optional(),
  endDate: isoDateQuerySchema.optional(),
  sortBy: z
    .enum(Object.values(AgentComponentSortKey) as [string, ...string[]])
    .optional(),
  sortDir: z
    .enum(Object.values(AgentComponentSortDir) as [string, ...string[]])
    .optional(),
});

export const agentComponentListQuerySchema =
  agentComponentListQueryFields.transform(({ owner, ...query }) => {
    const collaborator = query.collaborator ?? owner?.trim();
    return { ...query, ...(collaborator ? { collaborator } : {}) };
  });

export type AgentComponentListQuery = z.infer<
  typeof agentComponentListQuerySchema
>;

export const SOURCE_OCCURRENCE_DEFAULT_LIMIT = 50;
export const SOURCE_OCCURRENCE_MAX_LIMIT = 200;

export const sourceOccurrenceQuerySchema = z.object({
  definitionVersionId: z.string().trim().uuid(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SOURCE_OCCURRENCE_MAX_LIMIT)
    .default(SOURCE_OCCURRENCE_DEFAULT_LIMIT),
  offset: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(AGENT_COMPONENT_LIST_MAX_OFFSET)
    .default(0),
});
