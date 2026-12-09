import {
  AGENT_COMPONENT_INVENTORY_CAP,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
} from "@repo/api/src/types/agent-component";
import {
  AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES,
  AGENT_COMPONENT_PAGE_SIZE,
  hasCompletePriorWindow,
  isUsableUsageBound,
  PRIOR_WINDOW_INCOMPLETE_MESSAGE,
  USAGE_BOUND_INVALID_MESSAGE,
} from "@repo/api/src/utils/agent-component-page-data";
import { z } from "zod";
import { repeatedQueryArrayOrEmpty } from "@/lib/repeated-query-array";

/**
 * ISS-6822 — query contract for `GET /agent-components/page-data`.
 *
 * Deliberately NOT an extension of the list endpoint's schema. The list
 * endpoint's `collaborator` / `source` / `harness` are SINGLE server-side
 * narrowings applied before its own paging; the Agents workspace's facets are
 * MULTI-select client state with union semantics (`harnessMatchesFacet` folds a
 * `Harness.Both` row into each individual harness it ran in). Reusing the singular names
 * would let a caller believe one meant the other.
 *
 * The two boolean gates are part of the contract because they change the
 * NUMBERS, not just the rendering — see `AgentComponentPageDataQuery`.
 */

export const AGENT_COMPONENT_PAGE_DATA_DEFAULT_PAGE_SIZE =
  AGENT_COMPONENT_PAGE_SIZE;

export const AGENT_COMPONENT_PAGE_DATA_MAX_PAGE_SIZE =
  AGENT_COMPONENT_INVENTORY_CAP;

function facetArray<T extends z.ZodTypeAny>(element: T) {
  return repeatedQueryArrayOrEmpty(
    element,
    AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES
  );
}

const flagSchema = z
  .string()
  .default("false")
  .transform((value) => value === "true");

const isoDateQuerySchema = z
  .string()
  .refine(isUsableUsageBound, USAGE_BOUND_INVALID_MESSAGE);

const agentComponentPageDataQueryFields = z.object({
  startDate: isoDateQuerySchema.optional(),

  prevStart: isoDateQuerySchema.optional(),
  prevEnd: isoDateQuerySchema.optional(),

  unwindowedFacetUniverse: z
    .string()
    .optional()
    .transform((value) => value !== "false"),

  kinds: facetArray(
    z.enum(Object.values(AgentComponentKind) as [string, ...string[]])
  ),
  collaborators: facetArray(z.string()),
  sources: facetArray(z.string()),
  harnesses: facetArray(
    z.enum(Object.values(Harness) as [string, ...string[]])
  ),
  search: z.string().default(""),

  sortBy: z
    .enum(Object.values(AgentComponentSortKey) as [string, ...string[]])
    .default(AgentComponentSortKey.Name),
  sortDir: z
    .enum(Object.values(AgentComponentSortDir) as [string, ...string[]])
    .default(AgentComponentSortDir.Asc),

  page: z.coerce.number().int().nonnegative().default(0),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(AGENT_COMPONENT_PAGE_DATA_MAX_PAGE_SIZE)
    .default(AGENT_COMPONENT_PAGE_DATA_DEFAULT_PAGE_SIZE),

  honestSource: flagSchema,
  dedupePluginRollups: flagSchema,
});

export const agentComponentPageDataQuerySchema =
  agentComponentPageDataQueryFields.refine(hasCompletePriorWindow, {
    message: PRIOR_WINDOW_INCOMPLETE_MESSAGE,
    path: ["prevStart"],
  });

export type AgentComponentPageDataQueryParams = z.infer<
  typeof agentComponentPageDataQuerySchema
>;
