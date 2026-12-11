"use client";

import type { AgentComponent } from "@repo/api/src/types/agent-component";
import {
  type AgentComponentFilters,
  filterAgentComponentRows,
} from "@repo/api/src/utils/agent-component-reduce";
import { resolveTotalPages } from "@repo/api/src/utils/math";
import { useMemo } from "react";

export type AgentsInventoryControl = {
  readonly filters: AgentComponentFilters;
  readonly page: number;
  readonly onFiltersChange: (next: AgentComponentFilters) => void;
  readonly onPageChange: (page: number) => void;
};

export function useAgentsInventoryFilterState(
  rows: AgentComponent[],
  pageSize: number,
  honestSourceEnabled: boolean,
  control: AgentsInventoryControl
) {
  const filteredRows = useMemo(
    () => filterAgentComponentRows(rows, control.filters, honestSourceEnabled),
    [rows, control.filters, honestSourceEnabled]
  );
  const totalPages = resolveTotalPages(filteredRows.length, pageSize);
  const page = Math.max(0, Math.min(control.page, totalPages - 1));
  const pagedRows = useMemo(
    () => filteredRows.slice(page * pageSize, (page + 1) * pageSize),
    [filteredRows, page, pageSize]
  );
  return {
    filteredRows,
    filters: control.filters,
    handleFiltersChange: control.onFiltersChange,
    page,
    pagedRows,
    requestedPage: control.page,
    setPage: control.onPageChange,
    totalPages,
  };
}
