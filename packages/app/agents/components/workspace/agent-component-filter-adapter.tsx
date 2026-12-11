import type { Harness } from "@repo/api/src/types/agent-component";
import type {
  AgentComponentFacetCounts,
  AgentComponentFilters,
} from "@repo/api/src/utils/agent-component-reduce";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import type { FilterFacetGroup } from "@repo/design-system/components/ui/table-filters";
import { applyFacetToggle } from "../sessions/sessions-list-facets";

export function agentComponentFilterFacetGroups(
  facets: AgentComponentFacetCounts,
  filters: AgentComponentFilters,
  onChange: (update: AgentComponentFiltersUpdate) => void
): FilterFacetGroup[] {
  return [
    {
      id: "collaborator",
      label: AGENT_COMPONENT_AUTHORS_LABEL,
      options: facets.collaborators,
      selectedValues: filters.collaborators,
      onToggle: (value) =>
        onChange((current) => ({
          ...current,
          collaborators: applyFacetToggle(
            current.collaborators,
            filters.collaborators,
            value
          ),
        })),
    },
    {
      id: "source",
      label: "Source",
      options: facets.sources,
      selectedValues: filters.sources,
      onToggle: (value) =>
        onChange((current) => ({
          ...current,
          sources: applyFacetToggle(current.sources, filters.sources, value),
        })),
    },
    {
      id: "harness",
      label: "Harness",
      options: facets.harnesses,
      selectedValues: filters.harnesses as string[],
      onToggle: (value) =>
        onChange((current) => ({
          ...current,
          harnesses: applyFacetToggle(
            current.harnesses,
            filters.harnesses,
            value
          ) as Harness[],
        })),
    },
  ];
}

export type AgentComponentFiltersUpdate = (
  current: AgentComponentFilters
) => AgentComponentFilters;
