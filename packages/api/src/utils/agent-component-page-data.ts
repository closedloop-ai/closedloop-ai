import type {
  AgentComponent,
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "../types/agent-component.ts";
import {
  type AgentComponentFacetCounts,
  type AgentComponentFilters,
  countFacetValues,
  filterAgentComponentRows,
  sortAgentComponentRows,
} from "./agent-component-reduce.ts";
import {
  computeSummaryAggregatePair,
  type LocPerDollarFoldPair,
  type PluginRollupCoverage,
  type SummaryAggregate,
} from "./agent-component-summary-aggregate.ts";
import { resolveTotalPages } from "./math.ts";

export type AgentComponentPageDataQuery = {
  filters: AgentComponentFilters;
  sortBy: AgentComponentSortKey;
  sortDir: AgentComponentSortDir;
  page: number;
  pageSize: number;
  honestSource: boolean;
  dedupePluginRollups: boolean;
};

export const AGENT_COMPONENT_PAGE_SIZE = 50;

export const AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES = 100;

export type AgentComponentPageDataWindow = {
  startDate?: string;
  prevStart?: string;
  prevEnd?: string;
  unwindowedFacetUniverse?: boolean;
};

export type AgentComponentPageDataRequest = AgentComponentPageDataQuery &
  AgentComponentPageDataWindow;

export type AgentComponentPopulations = {
  current: AgentComponent[];
  universe: AgentComponent[];
  previous?: AgentComponent[];
};

export type SerializedSummaryAggregate = Omit<
  SummaryAggregate,
  "invocationsPluginCoverage"
> & {
  invocationsPluginCoverage: [string, PluginRollupCoverage][];
  /**
   * ISS-6409: EMIT-ONLY compatibility key for readers that predate the
   * `avgLocPerDollar` -> `locPerDollar` rename.
   *
   * An installed Desktop build reads this same cloud response
   * (`createHttpAgentComponentsDataSource` in cloud mode) and the repo does not
   * assume peers upgrade in step, so the old key is emitted alongside the new
   * one rather than renamed out from under them.
   *
   * It is NOT a symmetric alias, and this is the important part: the rename
   * changed the ESTIMAND, not just the spelling. A producer predating it put
   * the unweighted mean of the rows' ratios here; this one puts the ratio of
   * sums. So the value is emitted (an old reader keeps a number, now a correct
   * one, under its old "avg across N" caption) and never read back
   * (see `deserializeSummaryAggregate`). Removal needs explicit human approval
   * per the Compatibility Guardrail.
   *
   * @deprecated Read `locPerDollar`.
   */
  avgLocPerDollar?: number | null;
};

export type AgentComponentPageDataResult = {
  items: AgentComponent[];
  filteredTotal: number;
  totalPages: number;
  page: number;
  facets: AgentComponentFacetCounts;
  current: SerializedSummaryAggregate;
  previous?: SerializedSummaryAggregate;
};

export function reduceAgentComponentPageData(
  populations: AgentComponentPopulations,
  query: AgentComponentPageDataQuery,
  folds?: LocPerDollarFoldPair
): AgentComponentPageDataResult {
  const { filters, honestSource, dedupePluginRollups } = query;
  const sortedRows = sortAgentComponentRows(
    populations.current,
    query.sortBy,
    query.sortDir
  );
  const filteredRows = filterAgentComponentRows(
    sortedRows,
    filters,
    honestSource
  );

  const pageSize = Math.max(1, query.pageSize);
  const filteredTotal = filteredRows.length;
  const totalPages = resolveTotalPages(filteredTotal, pageSize);
  const page = Math.min(Math.max(0, query.page), totalPages - 1);
  const items = filteredRows.slice(page * pageSize, (page + 1) * pageSize);

  const harnessCountRows =
    filters.harnesses.length === 0
      ? filteredRows
      : filterAgentComponentRows(
          sortedRows,
          { ...filters, harnesses: [] },
          honestSource
        );

  const facets = countFacetValues(
    filteredRows,
    populations.universe,
    filters,
    harnessCountRows,
    honestSource
  );

  const previousFilteredRows = populations.previous
    ? filterAgentComponentRows(populations.previous, filters, honestSource)
    : undefined;

  const { current, previous } = computeSummaryAggregatePair(
    filteredRows,
    previousFilteredRows,
    dedupePluginRollups,
    folds
  );

  return {
    items,
    filteredTotal,
    totalPages,
    page,
    facets,
    current: serializeSummaryAggregate(current),
    ...(previous ? { previous: serializeSummaryAggregate(previous) } : {}),
  };
}

export function serializeSummaryAggregate(
  aggregate: SummaryAggregate
): SerializedSummaryAggregate {
  const { invocationsPluginCoverage, ...rest } = aggregate;
  return {
    ...rest,
    avgLocPerDollar: aggregate.locPerDollar,
    invocationsPluginCoverage: [...invocationsPluginCoverage.entries()],
  };
}

export function deserializeSummaryAggregate(
  aggregate: SerializedSummaryAggregate
): SummaryAggregate {
  const {
    invocationsPluginCoverage,
    avgLocPerDollar: _legacy,
    ...rest
  } = aggregate;
  return {
    ...rest,
    invocationsPluginCoverage: new Map(invocationsPluginCoverage),
  };
}

export function isUsableUsageBound(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

export const USAGE_BOUND_INVALID_MESSAGE = "Invalid date";

export function hasCompletePriorWindow(
  window: Readonly<Pick<AgentComponentPageDataWindow, "prevStart" | "prevEnd">>
): boolean {
  return (window.prevStart === undefined) === (window.prevEnd === undefined);
}

export const PRIOR_WINDOW_INCOMPLETE_MESSAGE =
  "prevStart and prevEnd must be supplied together (a prior window needs both bounds)";
