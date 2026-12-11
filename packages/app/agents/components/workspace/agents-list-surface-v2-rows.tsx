"use client";

import type { AgentComponent } from "@repo/api/src/types/agent-component";
import type { GridTableV2Mode } from "@repo/design-system/lib/grid-table-v2-types";
import type { AgentsListSurfaceV2ViewModel } from "../../hooks/use-agents-list-surface-v2-view-model";
import { AgentsTable } from "./agents-table";

export function AgentsListSurfaceV2Rows({
  getComponentHref,
  loadingRowsLabel,
  mode,
  model,
}: {
  getComponentHref: (item: AgentComponent) => string;
  loadingRowsLabel?: string;
  mode?: GridTableV2Mode;
  model: AgentsListSurfaceV2ViewModel;
}) {
  const loading = loadingRowsLabel !== undefined;
  return (
    <AgentsTable
      columnOrder={model.columnOrder}
      getComponentHref={getComponentHref}
      groups={loading ? undefined : model.tableGroups}
      items={loading ? [] : model.flatItems}
      loadingRowsLabel={loadingRowsLabel}
      metricMode={model.metricMode}
      mode={mode}
      onColumnOrderChange={model.onColumnOrderChange}
      onSort={model.onSort}
      sortBy={model.sortKey}
      sortDir={model.sortDir}
      visibleColumns={model.visibleColumns}
    />
  );
}
