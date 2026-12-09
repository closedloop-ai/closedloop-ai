"use client";

import type { MyArtifactRow } from "@repo/api/src/types/notification-api";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import {
  TableChoiceCell,
  TableTextCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import { resolveColumnLayout } from "@repo/design-system/lib/column-layout";
import {
  ColumnFieldKind,
  createColumnRegistry,
} from "@repo/design-system/lib/column-registry";
import { GRID_ROW_ACTION_ANALYTICS_PROPS } from "@repo/design-system/lib/grid-row-action";
import { cn } from "@repo/design-system/lib/utils";
import { useState } from "react";
import { ARTIFACT_STATUS_LABELS } from "../../../projects/lib/project-constants";
import { formatRelativeTimeOrFallback } from "../../../shared/lib/date-utils";
import { artifactIdentifier } from "../../lib/artifact-identifier";
import type { InboxCopy } from "../../lib/inbox-copy";
import { wordLabel } from "../../lib/word-label";
import { INBOX_ARTIFACT_ICONS } from "./inbox-artifact-icons";

const COLUMN_TYPE = "type";
const COLUMN_PROJECT = "project";
const COLUMN_STATUS = "status";
const COLUMN_UPDATED = "updated";

export const MY_ARTIFACTS_NAME_COLUMN_DEFAULT_PX = 240;

export type MyArtifactsTableProps = {
  rows: readonly MyArtifactRow[];
  copy: Pick<InboxCopy, "columns" | "tabs">;
  selectedId: string | null;
  onSelect: (row: MyArtifactRow) => void;
};

export function MyArtifactsTable({
  rows,
  copy,
  selectedId,
  onSelect,
}: MyArtifactsTableProps) {
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [nameColumnWidth, setNameColumnWidth] = useState(
    MY_ARTIFACTS_NAME_COLUMN_DEFAULT_PX
  );
  const registry = createColumnRegistry(
    [
      [COLUMN_TYPE, copy.columns.type, 128],
      [COLUMN_PROJECT, copy.columns.project, 200],
      [COLUMN_STATUS, copy.columns.status, 144],
      [COLUMN_UPDATED, copy.columns.updated, 128],
    ].map(([id, label, width]) => ({
      id: String(id),
      label: String(label),
      kind: ColumnFieldKind.Text,
      width: { default: Number(width), min: 96 },
      movable: false,
      resizable: true,
      sortable: false,
      filterable: false,
      groupable: false,
    }))
  );
  const layout = resolveColumnLayout(
    registry,
    { columnWidths },
    { leadingTracks: [`${nameColumnWidth}px`] }
  );
  return (
    <GridTableV2
      columnOrder={layout.columnOrder}
      columns={layout.columns}
      columnWidths={layout.columnWidths}
      getRowId={(row: MyArtifactRow) => row.id}
      gridTemplateColumns={layout.gridTemplateColumns}
      isRowSelected={(row) => row.id === selectedId}
      items={[...rows]}
      leadingColumnWidth={nameColumnWidth}
      leadingLabel={copy.columns.title}
      onColumnWidthChange={(columnId, widthPx) =>
        setColumnWidths((current) => ({ ...current, [columnId]: widthPx }))
      }
      onLeadingColumnWidthChange={setNameColumnWidth}
      onRowClick={(row) => onSelect(row)}
      renderCell={(columnId, row) =>
        columnId === COLUMN_TYPE || columnId === COLUMN_STATUS ? (
          <TableChoiceCell label={cellText(columnId, row)} />
        ) : (
          <TableTextCell value={cellText(columnId, row)} />
        )
      }
      renderLead={(row) => <NameCell onSelect={onSelect} row={row} />}
      resizableColumnIds={layout.resizableColumnIds}
      staticTableSemantics
      virtualizeRows={false}
    />
  );
}

function NameCell({
  onSelect,
  row,
}: {
  onSelect: (row: MyArtifactRow) => void;
  row: MyArtifactRow;
}) {
  const Icon = INBOX_ARTIFACT_ICONS[row.type];
  const identifier = artifactIdentifier(row);
  return (
    <button
      {...GRID_ROW_ACTION_ANALYTICS_PROPS}
      className={cn(
        "flex min-w-0 items-center gap-2 rounded-sm text-left focus-visible:ring-inset",
        CHIP_FOCUS_RING_CLASS
      )}
      onClick={() => onSelect(row)}
      type="button"
    >
      <Icon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      {identifier ? (
        <span className="shrink-0 text-muted-foreground text-sm">
          {identifier}
        </span>
      ) : null}
      <span className="truncate font-medium text-sm">{row.title}</span>
    </button>
  );
}

function cellText(columnId: string, row: MyArtifactRow): string | null {
  switch (columnId) {
    case COLUMN_TYPE:
      return wordLabel(row.type);
    case COLUMN_PROJECT:
      return row.project?.name ?? null;
    case COLUMN_STATUS:
      return ARTIFACT_STATUS_LABELS[row.status] ?? wordLabel(row.status);
    case COLUMN_UPDATED:
      return formatRelativeTimeOrFallback(row.updatedAt);
    default:
      return null;
  }
}
