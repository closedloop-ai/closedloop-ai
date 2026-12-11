import { SessionsCsvExportMenuItem } from "@repo/app/agents/components/sessions/sessions-csv-export-menu-item";
import type { AgentSessionQueryFilters } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { type ReactNode, useMemo } from "react";

export function useSessionsExportItem({
  endDate,
  facetQuery,
  isAuthenticated,
  isCloudMode,
  isViewReady,
  startDate,
}: {
  endDate?: string;
  facetQuery: AgentSessionQueryFilters;
  isAuthenticated: boolean;
  isCloudMode: boolean;
  isViewReady: boolean;
  startDate?: string;
}): ReactNode {
  const filters = useMemo(
    () => ({ ...facetQuery, endDate, startDate }),
    [facetQuery, endDate, startDate]
  );
  return isCloudMode && isAuthenticated && isViewReady ? (
    <SessionsCsvExportMenuItem filters={filters} />
  ) : null;
}
