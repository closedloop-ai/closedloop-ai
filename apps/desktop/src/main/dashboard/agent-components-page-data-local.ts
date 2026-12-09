import {
  AGENT_COMPONENT_INVENTORY_CAP,
  type AgentComponent,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
} from "@repo/api/src/types/agent-component";
import {
  AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES,
  AGENT_COMPONENT_PAGE_SIZE,
  type AgentComponentPageDataRequest,
  type AgentComponentPageDataResult,
  hasCompletePriorWindow,
  isUsableUsageBound,
  PRIOR_WINDOW_INCOMPLETE_MESSAGE,
  reduceAgentComponentPageData,
  USAGE_BOUND_INVALID_MESSAGE,
} from "@repo/api/src/utils/agent-component-page-data";
import { collectComponentPopulation } from "@repo/api/src/utils/agent-component-population";
import type { LocPerDollarFold } from "@repo/api/src/utils/agent-component-summary-aggregate";
import { z } from "zod";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  type AgentComponentsReadPrisma,
  listAgentComponentsLocalWithLocPerDollarFold,
} from "./shared-agent-components-api.js";

export async function agentComponentsPageDataLocal(
  prisma: AgentComponentsReadPrisma,
  request: AgentComponentPageDataRequest,
  computeTargetId: string | null = null,
  sessionSource?: AgentSessionSyncSource | null
): Promise<AgentComponentPageDataResult> {
  const read = (window: LocalPopulationWindow) =>
    readLocalPopulationWithFold(prisma, window, computeTargetId, sessionSource);
  const [current, unwindowed, previous] = await Promise.all([
    read(request.startDate ? { startDate: request.startDate } : {}),
    request.startDate && request.unwindowedFacetUniverse ? read({}) : undefined,
    request.prevStart && request.prevEnd
      ? read({ endDate: request.prevEnd, startDate: request.prevStart })
      : undefined,
  ]);

  return reduceAgentComponentPageData(
    {
      current: current.items,
      universe: unwindowed?.items ?? current.items,
      ...(previous ? { previous: previous.items } : {}),
    },
    {
      filters: request.filters,
      sortBy: request.sortBy,
      sortDir: request.sortDir,
      page: request.page,
      pageSize: request.pageSize,
      honestSource: request.honestSource,
      dedupePluginRollups: request.dedupePluginRollups,
    },
    {
      current: current.foldLocPerDollar,
      ...(previous ? { previous: previous.foldLocPerDollar } : {}),
    }
  );
}

type LocalPopulationWindow = { startDate?: string; endDate?: string };

async function readLocalPopulationWithFold(
  prisma: AgentComponentsReadPrisma,
  window: LocalPopulationWindow,
  computeTargetId: string | null,
  sessionSource: AgentSessionSyncSource | null | undefined
): Promise<{ items: AgentComponent[]; foldLocPerDollar: LocPerDollarFold }> {
  let foldLocPerDollar: LocPerDollarFold | undefined;
  const population = await collectComponentPopulation(
    async (page) => {
      const response = await listAgentComponentsLocalWithLocPerDollarFold(
        prisma,
        {
          ...page,
          ...(window.startDate ? { startDate: window.startDate } : {}),
          ...(window.endDate ? { endDate: window.endDate } : {}),
        },
        computeTargetId,
        sessionSource
      );
      foldLocPerDollar = response.foldLocPerDollar;
      return response;
    },
    {
      pageSize: Number.MAX_SAFE_INTEGER,
      maxPageSize: Number.POSITIVE_INFINITY,
    }
  );
  if (population.hasMore) {
    const detail = `read ${population.items.length} of a reported ${population.total}`;
    gatewayLog.error(PAGE_DATA_LOG_TAG, `partial population: ${detail}`);
    throw new Error(
      `${AGENT_COMPONENTS_PAGE_DATA_PARTIAL_POPULATION_CODE}: ${detail}`
    );
  }
  if (!foldLocPerDollar) {
    throw new Error(
      `${AGENT_COMPONENTS_PAGE_DATA_PARTIAL_POPULATION_CODE}: no page was read`
    );
  }
  return { foldLocPerDollar, items: population.items };
}

type PageDataRequestSchemaShape = Record<
  keyof AgentComponentPageDataRequest,
  z.ZodTypeAny
>;

const usageBoundSchema = z
  .string()
  .refine(isUsableUsageBound, USAGE_BOUND_INVALID_MESSAGE);

function facetArray<T extends z.ZodTypeAny>(element: T) {
  return z
    .preprocess(
      (value) => (Array.isArray(value) ? [...new Set(value)] : value),
      z.array(element).max(AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES)
    )
    .default([]);
}

const pageDataRequestSchema = z
  .object({
    filters: z
      .object({
        kinds: facetArray(z.enum(AgentComponentKind)),
        collaborators: facetArray(z.string()),
        sources: facetArray(z.string()),
        harnesses: facetArray(z.enum(Harness)),
        search: z.string().default(""),
      })
      .default({
        kinds: [],
        collaborators: [],
        sources: [],
        harnesses: [],
        search: "",
      }),
    sortBy: z.enum(AgentComponentSortKey).default(AgentComponentSortKey.Name),
    sortDir: z.enum(AgentComponentSortDir).default(AgentComponentSortDir.Asc),
    page: z.number().int().nonnegative().default(0),
    pageSize: z
      .number()
      .int()
      .min(1)
      .max(AGENT_COMPONENT_INVENTORY_CAP)
      .default(AGENT_COMPONENT_PAGE_SIZE),
    honestSource: z.boolean().default(false),
    dedupePluginRollups: z.boolean().default(false),
    startDate: usageBoundSchema.optional(),
    prevStart: usageBoundSchema.optional(),
    prevEnd: usageBoundSchema.optional(),
    unwindowedFacetUniverse: z.boolean().default(false),
  } satisfies PageDataRequestSchemaShape)
  .refine(hasCompletePriorWindow, {
    message: PRIOR_WINDOW_INCOMPLETE_MESSAGE,
    path: ["prevStart"],
  });

export const AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE =
  "AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST" as const;

export function parseAgentComponentPageDataRequest(
  value: unknown
): AgentComponentPageDataRequest {
  const parsed = pageDataRequestSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(
      `${AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE}: ${parsed.error.issues
        .map((issue) => `${issue.path.join(".")} ${issue.message}`)
        .join("; ")}`
    );
  }
  return parsed.data;
}

const PAGE_DATA_LOG_TAG = "agent-components-page-data";

export const AGENT_COMPONENTS_PAGE_DATA_PARTIAL_POPULATION_CODE =
  "AGENT_COMPONENTS_PAGE_DATA_PARTIAL_POPULATION" as const;
