import "server-only";

import type {
  AgentComponent,
  AgentComponentKind,
  AgentComponentListResponse,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
} from "@repo/api/src/types/agent-component";
import {
  type AgentComponentPageDataResult,
  reduceAgentComponentPageData,
} from "@repo/api/src/utils/agent-component-page-data";
import { collectComponentPopulation } from "@repo/api/src/utils/agent-component-population";
import type { AgentComponentFilters } from "@repo/api/src/utils/agent-component-reduce";
import type { LocPerDollarFold } from "@repo/api/src/utils/agent-component-summary-aggregate";
import { log } from "@repo/observability/log";
import { agentComponentsService } from "../service";
import type { AgentComponentListQuery } from "../validators";
import type { AgentComponentPageDataQueryParams } from "./validators";

export const agentComponentPageDataService = {
  async getPageDataForOrg(
    organizationId: string,
    params: AgentComponentPageDataQueryParams
  ): Promise<AgentComponentPageDataResult> {
    const [current, unwindowed, previous] = await Promise.all([
      readPopulationWithFold(organizationId, {
        startDate: params.startDate,
      }),
      params.startDate && params.unwindowedFacetUniverse
        ? readPopulation(organizationId, {})
        : undefined,
      params.prevStart && params.prevEnd
        ? readPopulationWithFold(organizationId, {
            endDate: params.prevEnd,
            startDate: params.prevStart,
          })
        : undefined,
    ]);
    const universe = unwindowed ?? current.items;

    return reduceAgentComponentPageData(
      {
        current: current.items,
        universe,
        ...(previous ? { previous: previous.items } : {}),
      },
      {
        filters: toFilters(params),
        sortBy: params.sortBy as AgentComponentSortKey,
        sortDir: params.sortDir as AgentComponentSortDir,
        page: params.page,
        pageSize: params.pageSize,
        honestSource: params.honestSource,
        dedupePluginRollups: params.dedupePluginRollups,
      },
      {
        current: current.foldLocPerDollar,
        ...(previous ? { previous: previous.foldLocPerDollar } : {}),
      }
    );
  },
};

function readPopulationWithFold(
  organizationId: string,
  window: { startDate?: string; endDate?: string }
): Promise<{ items: AgentComponent[]; foldLocPerDollar: LocPerDollarFold }> {
  let foldLocPerDollar: LocPerDollarFold | undefined;
  return collectComponentPopulation(
    (page) =>
      agentComponentsService
        .listForOrgWithLocPerDollarFold(
          organizationId,
          populationQuery(window, page)
        )
        .then((response) => {
          foldLocPerDollar = response.foldLocPerDollar;
          return response;
        }),
    POPULATION_BOUNDS
  ).then((population) => {
    const items = requireCompletePopulation(organizationId, population);
    if (!foldLocPerDollar) {
      throw new Error(`${PARTIAL_POPULATION_LOG_EVENT}: no page was read`);
    }
    return { foldLocPerDollar, items };
  });
}

function readPopulation(
  organizationId: string,
  window: { startDate?: string; endDate?: string }
): Promise<AgentComponent[]> {
  return collectComponentPopulation(
    (page) =>
      agentComponentsService.listForOrg(
        organizationId,
        populationQuery(window, page)
      ),
    POPULATION_BOUNDS
  ).then((population) => requireCompletePopulation(organizationId, population));
}

function populationQuery(
  window: { startDate?: string; endDate?: string },
  page: { limit: number; offset: number }
): AgentComponentListQuery {
  return {
    kinds: undefined,
    source: undefined,
    harness: undefined,
    search: undefined,
    sortBy: undefined,
    sortDir: undefined,
    ...page,
    ...(window.startDate ? { startDate: window.startDate } : {}),
    ...(window.endDate ? { endDate: window.endDate } : {}),
  };
}

function requireCompletePopulation(
  organizationId: string,
  population: AgentComponentListResponse
): AgentComponent[] {
  if (population.hasMore) {
    log.error(PARTIAL_POPULATION_LOG_EVENT, {
      organizationId,
      readCount: population.items.length,
      reportedTotal: population.total,
    });
    throw new Error(
      `${PARTIAL_POPULATION_LOG_EVENT}: read ${population.items.length} of a reported ${population.total}`
    );
  }
  return population.items;
}

const POPULATION_BOUNDS = {
  pageSize: Number.MAX_SAFE_INTEGER,
  maxPageSize: Number.POSITIVE_INFINITY,
};

const PARTIAL_POPULATION_LOG_EVENT =
  "agent_components_page_data_partial_population";

function toFilters(
  params: AgentComponentPageDataQueryParams
): AgentComponentFilters {
  return {
    kinds: params.kinds as AgentComponentKind[],
    collaborators: params.collaborators,
    sources: params.sources,
    harnesses: params.harnesses as Harness[],
    search: params.search,
  };
}
