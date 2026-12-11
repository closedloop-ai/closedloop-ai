"use client";

import type {
  AgentComponent,
  AgentComponentSortDir,
  AgentMetricMode,
} from "@repo/api/src/types/agent-component";
import { PagedListLoading } from "@repo/app/shared/components/paged-list-loading";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  AGENTS_CARD_ATTRIBUTE_LABELS_FEATURE_FLAG_KEY,
  AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import {
  buildGridTableCardFields,
  GridTableCard,
  type GridTableColumn,
  ROW_ACTIONS_COLUMN_ID,
} from "@repo/design-system/components/ui/grid-table";
import { LEAD_CELL_COLUMN_KEY } from "@repo/design-system/lib/grid-table-v2-rows";
import type {
  GridTableV2Group,
  GridTableV2Mode,
} from "@repo/design-system/lib/grid-table-v2-types";
import { type ReactNode, useMemo } from "react";
import {
  AGENT_CARD_HEADER_ATTRIBUTE_IDS,
  AgentCardHeaderAttributes,
} from "./agent-card-header-attributes";
import { renderCell, renderNameLead } from "./agents-table-cells";
import {
  AGENTS_COLUMN_REGISTRY,
  AGENTS_LEAD_COLUMN_LABEL,
  AGENTS_MULTI_HARNESS_COLUMN_REGISTRY,
  resolveAgentsColumnLayout,
} from "./agents-table-columns";
export type AgentsTableGroup = GridTableV2Group<AgentComponent>;

export type AgentsTableProps = {
  items: AgentComponent[];

  groups?: AgentsTableGroup[];

  sortBy: string;

  sortDir: AgentComponentSortDir;

  onSort: (col: string, dir: AgentComponentSortDir) => void;

  visibleColumns?: Set<string>;

  columnOrder?: readonly string[];
  onColumnOrderChange?: (nextOrder: string[]) => void;

  getComponentHref?: (item: AgentComponent) => string;

  metricMode: AgentMetricMode;

  mode?: GridTableV2Mode;

  alwaysShowActions?: boolean;

  loadingRowsLabel?: string;
};

export function AgentsTable({
  items,
  groups,
  sortBy,
  sortDir,
  onSort,
  visibleColumns,
  columnOrder,
  onColumnOrderChange,
  getComponentHref,
  mode,
  alwaysShowActions,
  loadingRowsLabel,
}: AgentsTableProps): ReactNode {
  const labelledCardAttributes = useFeatureFlagEnabledOptional(
    AGENTS_CARD_ATTRIBUTE_LABELS_FEATURE_FLAG_KEY
  );
  const pageScopedGroupCountsSuppressed = useFeatureFlagEnabledOptional(
    AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY
  );
  const layout = useMemo(
    () =>
      resolveAgentsColumnLayout({
        columnOrder,
        items: groups ? groups.flatMap((group) => group.items) : items,
        visibleColumns,
        registry: pageScopedGroupCountsSuppressed
          ? AGENTS_MULTI_HARNESS_COLUMN_REGISTRY
          : AGENTS_COLUMN_REGISTRY,
      }),
    [
      columnOrder,
      groups,
      items,
      visibleColumns,
      pageScopedGroupCountsSuppressed,
    ]
  );

  const renderCellForGrid = (columnId: string, item: AgentComponent) =>
    renderCell(columnId, item, {
      getComponentHref,
      alwaysShowActions,
      alignEnd: true,
      alignCountsEnd: true,
    });
  const renderCellForCard = (columnId: string, item: AgentComponent) =>
    renderCell(columnId, item, {
      getComponentHref,
      alwaysShowActions,
    });

  return (
    <ProductGridTableV2<AgentComponent>
      cardCompatibility={{
        alwaysActive: true,
        render: (item, columns) => (
          <AgentCard
            alwaysShowActions={alwaysShowActions}
            columns={columns}
            getComponentHref={getComponentHref}
            item={item}
            labelledAttributes={labelledCardAttributes}
            renderCell={renderCellForCard}
          />
        ),
      }}
      columnOrder={layout.columnOrder}
      columns={layout.columns}
      columnWidths={layout.columnWidths}
      getRowId={(item) => item.id}
      gridTemplateColumns={layout.gridTemplateColumns}
      groups={groups}
      items={items}
      leadingLabel={AGENTS_LEAD_COLUMN_LABEL}
      leadingSortKey="name"
      mode={mode}
      movableColumnIds={layout.movableColumnIds}
      onColumnOrderChange={
        onColumnOrderChange
          ? (order) =>
              onColumnOrderChange(
                layout
                  .toPersistedColumnOrder(order)
                  .filter((id) => id !== ROW_ACTIONS_COLUMN_ID)
              )
          : undefined
      }
      onSort={onSort}
      renderAfterRows={
        loadingRowsLabel === undefined ? undefined : (
          <PagedListLoading
            columnIds={[
              LEAD_CELL_COLUMN_KEY,
              ...layout.columns.map((column) => column.id),
            ]}
            label={loadingRowsLabel}
          />
        )
      }
      renderCell={renderCellForGrid}
      renderLead={(item) => renderNameLead(item, getComponentHref)}
      showGroupCounts={!pageScopedGroupCountsSuppressed}
      sortBy={sortBy}
      sortDir={sortDir}
      virtualizeRows={false}
    />
  );
}
const AGENT_CARD_HEADER_COLUMN_IDS = new Set<string>([
  ...AGENT_CARD_HEADER_ATTRIBUTE_IDS,
  ROW_ACTIONS_COLUMN_ID,
]);

export function AgentCard({
  item,
  columns,
  renderCell: renderCellForItem,
  getComponentHref,
  alwaysShowActions,
  labelledAttributes,
}: {
  item: AgentComponent;
  columns: readonly GridTableColumn[];
  renderCell: (columnId: string, item: AgentComponent) => ReactNode;
  getComponentHref?: (item: AgentComponent) => string;
  alwaysShowActions?: boolean;

  labelledAttributes?: boolean;
}): ReactNode {
  const fields = buildGridTableCardFields(
    columns,
    AGENT_CARD_HEADER_COLUMN_IDS,
    renderCellForItem,
    item
  );

  const survivingIds = new Set(columns.map((column) => column.id));
  const showType = survivingIds.has("type");

  const showMetric = item.locPerDollar !== null;
  return (
    <GridTableCard
      fields={fields}
      header={
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            {renderNameLead(item, getComponentHref)}
            <AgentCardHeaderAttributes
              columns={columns}
              item={item}
              labelledAttributes={labelledAttributes}
              renderCellForItem={renderCellForItem}
              showMetric={showMetric}
              showType={showType}
            />
          </div>

          <span className="shrink-0">
            {renderCell(ROW_ACTIONS_COLUMN_ID, item, {
              alignEnd: false,
              alwaysShowActions: alwaysShowActions ?? true,
              getComponentHref,
            })}
          </span>
        </div>
      }
    />
  );
}
