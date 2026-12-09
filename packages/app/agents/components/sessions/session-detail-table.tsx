"use client";

import { SessionStatusBadge } from "@repo/app/agents/components/session-status-badges";
import { SESSION_GROUP_ICONS } from "@repo/app/agents/components/sessions/session-group-icons";
import { SessionProvenanceChip } from "@repo/app/agents/components/sessions/session-provenance-chip";
import { useSessionGroups } from "@repo/app/agents/hooks/use-session-groups";
import {
  SESSION_GROUP_COLUMN_ID,
  SessionGroupBy,
} from "@repo/app/agents/lib/session-grouping";
import type {
  SessionsSeamCellRenderer,
  SessionTableRow,
} from "@repo/app/agents/lib/session-list-row";
import { resolveRenderedSessionColumnIds } from "@repo/app/agents/lib/sessions-column-visibility";
import {
  SESSIONS_AUTONOMY_COLUMN_ID,
  SESSIONS_COLUMN_SPECS,
  SESSIONS_COST_COLUMN_ID,
  SESSIONS_DATA_COLUMN_ORDER,
  SESSIONS_EXTRA_COLUMN_GRID_TRACK,
  SESSIONS_EXTRA_COLUMN_ID,
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_LEAD_GRID_TRACK,
  SESSIONS_LEGACY_UNSORTABLE_COLUMN_IDS,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_TAGS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import {
  TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_LABELS,
  TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_WIDTH_PX,
} from "@repo/app/agents/lib/sessions-total-estimated-cost-columns";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import {
  buildGridTableCardFields,
  GridTableCard,
  type GridTableColumn,
} from "@repo/design-system/components/ui/grid-table";
import type { GridTableV2Mode } from "@repo/design-system/components/ui/grid-table-v2";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import {
  mergeColumnOrder,
  orderColumns,
  withMissingColumnsAtCanonicalSlots,
} from "@repo/design-system/lib/column-order";
import type { ReactNode } from "react";
import { useRef } from "react";
import { useStatusColumnContentWidth } from "../../../shared/hooks/use-status-column-content-width";
import {
  columnIdToSessionSortKey,
  sessionSortKeyToColumnId,
} from "../../lib/session-sort-group";
import { renderSessionCell } from "./session-cell-renderers";

const COLUMN_SPECS = SESSIONS_COLUMN_SPECS;
const ALL_DATA_COLUMN_IDS = SESSIONS_DATA_COLUMN_ORDER;

export function SessionsTable({
  items,
  renderName,
  extraColumnLabel,
  renderExtraColumn,
  renderProjects,
  renderIssues,
  renderTags,
  renderPriority,
  visibleColumns,
  sortBy,
  sortDir,
  onSort,
  columnOrder,
  onColumnOrderChange,
  showProvenanceChip = false,
  mode,
  groupBy = SessionGroupBy.None,
  showGroupCount = false,
}: {
  items: SessionTableRow[];
  renderName: (row: SessionTableRow, className: string) => ReactNode;
  extraColumnLabel?: string;
  renderExtraColumn?: (row: SessionTableRow) => ReactNode;
  showProvenanceChip?: boolean;
  renderProjects?: SessionsSeamCellRenderer;
  renderIssues?: SessionsSeamCellRenderer;
  renderTags?: (row: SessionTableRow) => ReactNode;
  renderPriority?: (row: SessionTableRow) => ReactNode;
  visibleColumns?: Set<string>;
  sortBy?: string | null;
  sortDir?: SortDirection;
  onSort?: (column: string, direction: SortDirection) => void;
  columnOrder?: readonly string[];
  onColumnOrderChange?: (nextOrder: string[]) => void;
  mode?: GridTableV2Mode;
  groupBy?: SessionGroupBy;
  showGroupCount?: boolean;
}) {
  const sessionGroups = useSessionGroups(items, groupBy);

  const columnLabels = TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_LABELS;
  const statusRegionRef = useRef<HTMLDivElement>(null);
  const statusWidth = useStatusColumnContentWidth(statusRegionRef);
  const columnWidths: Readonly<Record<string, number>> = {
    ...TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_WIDTH_PX,
    [SESSIONS_STATUS_COLUMN_ID]: Math.max(
      TOTAL_ESTIMATED_COST_SESSIONS_COLUMN_WIDTH_PX[SESSIONS_STATUS_COLUMN_ID],
      statusWidth
    ),
  };
  const groupedColumnId = SESSION_GROUP_COLUMN_ID[groupBy];
  const hostSuppliedColumnIds: string[] = [];
  if (renderProjects) {
    hostSuppliedColumnIds.push(SESSIONS_PROJECTS_COLUMN_ID);
  }
  if (renderIssues) {
    hostSuppliedColumnIds.push(SESSIONS_ISSUES_COLUMN_ID);
  }
  if (renderTags) {
    hostSuppliedColumnIds.push(SESSIONS_TAGS_COLUMN_ID);
  }
  if (renderPriority) {
    hostSuppliedColumnIds.push(SESSIONS_PRIORITY_COLUMN_ID);
  }
  const renderableColumnIds = new Set(
    resolveRenderedSessionColumnIds({
      hiddenColumnIds: [],
      hostSuppliedColumnIds,
    })
  );
  const candidateSpecs = COLUMN_SPECS.filter((spec) =>
    renderableColumnIds.has(spec.id)
  );
  const visibleDataSpecs = candidateSpecs.filter((spec) =>
    isSessionColumnRendered(spec.id, visibleColumns, groupedColumnId)
  );
  const dataSpecs = orderColumns(
    visibleDataSpecs,
    columnOrder &&
      withMissingColumnsAtCanonicalSlots(ALL_DATA_COLUMN_IDS, columnOrder)
  ).map((spec) => ({
    ...spec,
    label: columnLabels[spec.id] ?? spec.label,
    width: `${columnWidths[spec.id]}px`,
  }));
  const specs = [
    ...dataSpecs,
    ...(extraColumnLabel
      ? [
          {
            id: SESSIONS_EXTRA_COLUMN_ID,
            label: extraColumnLabel,
            width: SESSIONS_EXTRA_COLUMN_GRID_TRACK,
          },
        ]
      : []),
  ];
  const columns: GridTableColumn[] = specs.map(({ width, ...column }) =>
    SESSIONS_LEGACY_UNSORTABLE_COLUMN_IDS.has(column.id)
      ? { ...column, sortable: false }
      : column
  );
  const gridTemplateColumns = [
    SESSIONS_LEAD_GRID_TRACK,
    ...specs.map((spec) => spec.width),
  ].join(" ");
  const renderCellForCard = (columnId: string, row: SessionTableRow) => {
    if (columnId === SESSIONS_EXTRA_COLUMN_ID) {
      return renderExtraColumn?.(row) ?? null;
    }
    if (columnId === SESSIONS_PROJECTS_COLUMN_ID) {
      return renderProjects?.(row, { uncapped: true }) ?? null;
    }
    if (columnId === SESSIONS_ISSUES_COLUMN_ID) {
      return renderIssues?.(row, { uncapped: true }) ?? null;
    }
    if (columnId === SESSIONS_TAGS_COLUMN_ID) {
      return renderTags?.(row) ?? null;
    }
    if (columnId === SESSIONS_PRIORITY_COLUMN_ID) {
      return renderPriority?.(row) ?? null;
    }
    return renderSessionCell(columnId, row);
  };
  const renderCellForGrid = (columnId: string, row: SessionTableRow) => {
    if (columnId === SESSIONS_PROJECTS_COLUMN_ID) {
      return renderProjects?.(row, {}) ?? null;
    }
    if (columnId === SESSIONS_ISSUES_COLUMN_ID) {
      return renderIssues?.(row, {}) ?? null;
    }
    const content = renderCellForCard(columnId, row);
    if (columnId !== SESSIONS_COST_COLUMN_ID) {
      return content;
    }
    return <span className="flex w-full justify-end">{content}</span>;
  };
  const handleColumnOrderChange = onColumnOrderChange
    ? (visibleOrder: string[]) =>
        onColumnOrderChange(mergeColumnOrder(ALL_DATA_COLUMN_IDS, visibleOrder))
    : undefined;
  return (
    <div className="contents" ref={statusRegionRef}>
      <ProductGridTableV2
        cardCompatibility={{
          alwaysActive: true,
          render: (row, cardColumns) => (
            <SessionCard
              columns={cardColumns}
              renderCell={renderCellForCard}
              renderName={renderName}
              row={row}
              showProvenanceChip={showProvenanceChip}
              showStatus={!(groupedColumnId === SESSIONS_STATUS_COLUMN_ID)}
            />
          ),
        }}
        columnOrder={dataSpecs.map((spec) => spec.id)}
        columns={columns}
        foldFitSettleMs={SESSIONS_FOLD_FIT_SETTLE_MS}
        getRowId={(row) => row.id}
        gridTemplateColumns={gridTemplateColumns}
        groupIcon={SESSION_GROUP_ICONS[groupBy]}
        groups={sessionGroups}
        items={items}
        leadingLabel="Session"
        mode={mode}
        onColumnOrderChange={handleColumnOrderChange}
        onSort={
          onSort
            ? (column, direction) =>
                onSort(columnIdToSessionSortKey(column), direction)
            : undefined
        }
        renderCell={renderCellForGrid}
        renderLead={(row) => (
          <span className="flex min-w-0 items-center gap-1.5">
            {renderName(
              row,
              "truncate font-medium text-foreground text-sm group-hover:underline"
            )}

            {showProvenanceChip ? (
              <SessionProvenanceChip provenance={row.provenance} />
            ) : null}
          </span>
        )}
        showGroupCounts={showGroupCount}
        snapFoldToColumns
        sortBy={sessionSortKeyToColumnId(sortBy ?? null)}
        sortDir={sortDir}
        staticTableSemantics
      />
    </div>
  );
}

const CARD_HEADER_COLUMN_IDS = new Set([SESSIONS_STATUS_COLUMN_ID]);

export function SessionCard({
  row,
  columns,
  headerAction,
  renderCell,
  renderName,
  showProvenanceChip = true,
  showStatus = true,
}: {
  row: SessionTableRow;
  columns: readonly GridTableColumn[];
  headerAction?: ReactNode;
  renderCell: (columnId: string, row: SessionTableRow) => ReactNode;
  renderName: (row: SessionTableRow, className: string) => ReactNode;
  showProvenanceChip?: boolean;
  showStatus?: boolean;
}): ReactNode {
  const fields = buildGridTableCardFields(
    columns,
    CARD_HEADER_COLUMN_IDS,
    renderCell,
    row
  );
  return (
    <GridTableCard
      fields={fields}
      header={
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="flex min-w-0 items-center gap-1.5">
              {renderName(row, "truncate font-medium text-foreground text-sm")}
              {showProvenanceChip ? (
                <SessionProvenanceChip provenance={row.provenance} />
              ) : null}
            </span>
            {showStatus ? (
              <SessionStatusBadge
                artifactId={row.id}
                status={row.status}
                syncPresentation={row.syncPresentation}
              />
            ) : null}
          </div>
          {headerAction ? <div className="shrink-0">{headerAction}</div> : null}
        </div>
      }
    />
  );
}

export const SESSIONS_FOLD_FIT_SETTLE_MS = 150;

function isSessionColumnRendered(
  columnId: string,
  visibleColumns: Set<string> | undefined,
  groupedColumnId: string | undefined
): boolean {
  if (columnId === groupedColumnId) {
    return false;
  }
  if (columnId === SESSIONS_AUTONOMY_COLUMN_ID) {
    return true;
  }
  return visibleColumns ? visibleColumns.has(columnId) : true;
}
