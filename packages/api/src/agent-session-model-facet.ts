import type { AgentSessionModelFacetOption } from "./types/agent-session-facet-options.ts";

export type PrimaryModelSessionCount = {
  model: string | null;
  sessionCount: number;
};

export function buildModelFilterOptionsFromCounts(
  counts: readonly PrimaryModelSessionCount[] | undefined
): AgentSessionModelFacetOption[] {
  return (counts ?? [])
    .filter(
      (entry): entry is PrimaryModelSessionCount & { model: string } =>
        entry.model != null
    )
    .map((entry) => ({
      model: entry.model,
      sessionCount: entry.sessionCount,
    }))
    .sort(
      (left, right) =>
        right.sessionCount - left.sessionCount ||
        left.model.localeCompare(right.model)
    );
}
