"use client";

import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import {
  TableNumberCell,
  TableTextCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import { resolveColumnLayout } from "@repo/design-system/lib/column-layout";
import {
  ColumnFieldKind,
  createColumnRegistry,
} from "@repo/design-system/lib/column-registry";
import type { ReactNode } from "react";

export type ReportGridRow = {
  id: string;
  label: ReactNode;
  values: Record<string, ReactNode>;
};
export type ReportGridColumn = { id: string; label: string; numeric?: boolean };

export function ReportGrid({
  rows,
  columns,
  label,
}: {
  rows: ReportGridRow[];
  columns: ReportGridColumn[];
  label: string;
}) {
  const registry = createColumnRegistry(
    columns.map((column) => ({
      id: column.id,
      label: column.label,
      kind: column.numeric ? ColumnFieldKind.Number : ColumnFieldKind.Text,
      width: {
        default: column.numeric ? 144 : 208,
        min: column.numeric ? 128 : 176,
      },
      movable: false,
      resizable: false,
      sortable: false,
      filterable: false,
      groupable: false,
    }))
  );
  const layout = resolveColumnLayout(
    registry,
    {},
    { leadingTracks: ["minmax(16rem, 1fr)"] }
  );
  return (
    <div className="min-w-0 overflow-x-auto">
      <GridTableV2
        cardRender={(row) => (
          <div className="space-y-3 border-b py-4">
            <div>{row.label}</div>
            <dl className="grid grid-cols-2 gap-3">
              {columns.map((column) => (
                <div key={column.id}>
                  <dt className="text-muted-foreground text-xs">
                    {column.label}
                  </dt>
                  <dd className="text-sm tabular-nums">
                    {row.values[column.id]}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        columnOrder={layout.columnOrder}
        columns={layout.columns}
        columnWidths={layout.columnWidths}
        getRowId={(row: ReportGridRow) => row.id}
        gridTemplateColumns={layout.gridTemplateColumns}
        items={rows}
        leadingLabel={label}
        renderCell={(columnId, row) =>
          columns.find((column) => column.id === columnId)?.numeric ? (
            <TableNumberCell value={row.values[columnId]} />
          ) : (
            <TableTextCell value={row.values[columnId]} />
          )
        }
        renderLead={(row) => <TableTextCell value={row.label} />}
        staticTableSemantics
        virtualizeRows={false}
      />
    </div>
  );
}
