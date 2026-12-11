import { buildModelFilterOptionsFromCounts } from "@repo/api/src/agent-session-model-facet";
import type { AgentSessionModelFacetOption } from "@repo/api/src/types/agent-session-facet-options";

type PrimaryModelGroup = {
  model: string | null;
  _count: {
    _all: number;
  };
};

export function buildModelFilterOptions(
  groups: PrimaryModelGroup[]
): AgentSessionModelFacetOption[] {
  return buildModelFilterOptionsFromCounts(
    groups.map((group) => ({
      model: group.model,
      sessionCount: group._count._all,
    }))
  );
}
