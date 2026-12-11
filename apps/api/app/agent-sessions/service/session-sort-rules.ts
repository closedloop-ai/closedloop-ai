import type {
  AgentSessionListQuery,
  AgentSessionSortRule,
} from "../validators";

export const SESSION_COST_SORT_BY = "cost";

export function resolveSessionSortRules(
  filters: Pick<AgentSessionListQuery, "sortBy" | "sortDir" | "sorts">
): readonly AgentSessionSortRule[] {
  const requested =
    filters.sorts && filters.sorts.length > 0
      ? filters.sorts
      : toScalarSortRules(filters);
  const seen = new Set<string>();
  const deduped: AgentSessionSortRule[] = [];
  for (const rule of requested) {
    const column = rule.column === "assignee" ? "user" : rule.column;
    if (seen.has(column)) {
      continue;
    }
    seen.add(column);
    deduped.push({ column, dir: rule.dir });
  }
  return deduped;
}

function toScalarSortRules(
  filters: Pick<AgentSessionListQuery, "sortBy" | "sortDir">
): readonly AgentSessionSortRule[] {
  if (filters.sortBy === undefined) {
    return [];
  }
  return [{ column: filters.sortBy, dir: filters.sortDir ?? "desc" }];
}
