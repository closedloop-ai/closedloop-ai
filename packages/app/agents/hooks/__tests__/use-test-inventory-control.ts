import {
  type AgentComponentFilters,
  DEFAULT_AGENT_COMPONENT_FILTERS,
} from "@repo/api/src/utils/agent-component-reduce";
import { useMemo, useState } from "react";
import type { AgentsInventoryControl } from "../use-agents-inventory-control";

export function useTestInventoryControl(): AgentsInventoryControl {
  const [filters, setFilters] = useState<AgentComponentFilters>(
    DEFAULT_AGENT_COMPONENT_FILTERS
  );
  const [page, setPage] = useState(0);
  return useMemo(
    () => ({
      filters,
      page,
      onFiltersChange: (next: AgentComponentFilters) => {
        setFilters(next);
        setPage(0);
      },
      onPageChange: setPage,
    }),
    [filters, page]
  );
}
