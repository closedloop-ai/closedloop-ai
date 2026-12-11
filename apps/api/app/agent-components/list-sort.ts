import "server-only";

import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import { resolveComponentHarness } from "./harness-attribution";
import { type MergedComponent, resolveMergedSource } from "./identity";
import { locPerDollarForKind, type SessionLocCost } from "./loc-per-dollar";

type ComponentComparator = (a: MergedComponent, b: MergedComponent) => number;

function metricOf(
  entry: MergedComponent,
  locCostBySession: Map<string, SessionLocCost>,
  memo: Map<string, number | null>
): number | null {
  const cached = memo.get(entry.id);
  if (cached !== undefined) {
    return cached;
  }
  const value = locPerDollarForKind(
    entry.kind,
    entry.sessionIds,
    locCostBySession
  );
  memo.set(entry.id, value);
  return value;
}

function compareMetric(a: number | null, b: number | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return -1;
  }
  if (b === null) {
    return 1;
  }
  return a - b;
}

function buildComparators(
  locCostBySession: Map<string, SessionLocCost>,
  logicalSessionsById: ReadonlyMap<string, number>
): Record<AgentComponentSortKey, ComponentComparator> {
  const metricMemo = new Map<string, number | null>();
  return {
    [AgentComponentSortKey.Name]: (a, b) =>
      (a.name ?? a.key).localeCompare(b.name ?? b.key),
    [AgentComponentSortKey.Type]: (a, b) => a.kind.localeCompare(b.kind),
    [AgentComponentSortKey.Metric]: (a, b) =>
      compareMetric(
        metricOf(a, locCostBySession, metricMemo),
        metricOf(b, locCostBySession, metricMemo)
      ),
    // the raw inventory `sourceUrl`.
    [AgentComponentSortKey.Source]: (a, b) =>
      resolveMergedSource(a).localeCompare(resolveMergedSource(b)),
    [AgentComponentSortKey.Harness]: (a, b) =>
      resolveComponentHarness(a.usageHarnesses, a.harness).localeCompare(
        resolveComponentHarness(b.usageHarnesses, b.harness)
      ),
    [AgentComponentSortKey.Invocations]: (a, b) =>
      (a.totalInvocations ?? 0) - (b.totalInvocations ?? 0),
    [AgentComponentSortKey.Sessions]: (a, b) =>
      (logicalSessionsById.get(a.id) ?? 0) -
      (logicalSessionsById.get(b.id) ?? 0),
  };
}

export function sortAndPaginate(
  entries: MergedComponent[],
  sortBy: string | undefined,
  sortDir: string | undefined,
  limit: number,
  offset: number,
  locCostBySession: Map<string, SessionLocCost>,
  logicalSessionsById: ReadonlyMap<string, number>
): { page: MergedComponent[]; total: number } {
  const direction = sortDir === AgentComponentSortDir.Desc ? -1 : 1;
  const sortColumn =
    (sortBy as AgentComponentSortKey | undefined) ??
    AgentComponentSortKey.Invocations;
  const comparators = buildComparators(locCostBySession, logicalSessionsById);
  const compare = Object.hasOwn(comparators, sortColumn)
    ? comparators[sortColumn]
    : comparators[AgentComponentSortKey.Invocations];

  entries.sort((a, b) => {
    const cmp = compare(a, b);
    if (cmp !== 0) {
      return cmp * direction;
    }
    return a.id.localeCompare(b.id);
  });

  const total = entries.length;
  const page = entries.slice(offset, offset + limit);
  return { page, total };
}
