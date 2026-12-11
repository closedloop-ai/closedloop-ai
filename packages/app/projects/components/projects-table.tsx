"use client";

import { ARTIFACT_STATUS_UNKNOWN_LABEL } from "@repo/api/src/types/artifact-status-display";
import {
  ProductGridTableV2,
  type ProductGridTableV2Props,
  type ProductGridTableV2SelectionProps,
} from "@repo/app/shared/components/product-grid-table-v2";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { PriorityIcon } from "@repo/design-system/components/ui/priority-icon";
import type { RowContextMenuRenderer } from "@repo/design-system/components/ui/row-context-menu";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { StatusPercentageIcon } from "@repo/design-system/components/ui/status-percentage-icon";
import type { TableGridHeaderActions } from "@repo/design-system/components/ui/table-grid-column-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import {
  MIN_COLUMN_WIDTH_PX,
  orderColumns,
} from "@repo/design-system/lib/column-order";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import { LEAD_CELL_COLUMN_KEY } from "@repo/design-system/lib/grid-table-v2-rows";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import { Link } from "@repo/navigation/link";
import { useNavigation } from "@repo/navigation/use-navigation";
import { CalendarIcon, FolderKanbanIcon } from "lucide-react";
import type { ReactNode } from "react";
import { LIST_LEAD_COLUMN_LABEL } from "../../shared/components/list-lead-column-label";
import { PagedListLoading } from "../../shared/components/paged-list-loading";
import { PROJECT_STATUS_LABELS } from "../lib/project-constants";
import {
  PROJECT_SUMMARY_COLUMN_IDS,
  PROJECT_SUMMARY_COLUMNS,
  PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
} from "../lib/project-summary-columns";
import {
  type ProjectSummaryOwner,
  type ProjectSummaryRow,
  projectCompletionLabel,
  projectCompletionValue,
} from "../lib/project-summary-row";
import type { ProjectSummaryGroup } from "../lib/project-summary-view";

const DEFAULT_COLUMN_WIDTHS: Readonly<Record<string, number>> =
  Object.fromEntries(
    PROJECT_SUMMARY_COLUMNS.map((column) => [
      column.id,
      column.width.default ?? MIN_COLUMN_WIDTH_PX,
    ])
  );
const DEFAULT_VISIBLE_COLUMN_IDS: ReadonlySet<string> = new Set(
  PROJECT_SUMMARY_COLUMN_IDS
);

export type ProjectsTableProps = {
  readonly columnOrder?: readonly string[];
  readonly columnWidths?: Readonly<Record<string, number>>;

  readonly filtersActive?: boolean;

  readonly emptyStateAction?: ReactNode;

  readonly emptyStateCopy?: ProjectsEmptyStateCopy;
  readonly getRowHref?: (row: ProjectSummaryRow) => string;
  readonly groups?: readonly ProjectSummaryGroup[];

  readonly groupCollapse?: ProductGridTableV2Props<ProjectSummaryRow>["groupCollapse"];
  readonly headerActions?: TableGridHeaderActions;
  readonly leadingColumnWidth?: number;
  readonly onColumnOrderChange?: (nextOrder: string[]) => void;
  readonly onColumnWidthChange?: (columnId: string, widthPx: number) => void;
  readonly onGroupDrop?: ProductGridTableV2Props<ProjectSummaryRow>["onGroupDrop"];
  readonly canDropOnGroup?: ProductGridTableV2Props<ProjectSummaryRow>["canDropOnGroup"];

  readonly rowDrag?: ProductGridTableV2Props<ProjectSummaryRow>["rowDrag"];
  readonly onSort?: (column: string, direction: SortDirection) => void;
  /**
   * The host's own per-row project-management menu (archive, delete, favorite),
   * opened by a right-click (ISS-14491). ABSENT MEANS NO MENU — a read-only
   * host has no mutations to offer, and a host that owns them must pass them
   * or its rows lose every write the surface they replace offered.
   */
  readonly renderRowContextMenu?: RowContextMenuRenderer<ProjectSummaryRow>;

  readonly cellEditors?: ProjectCellEditors;

  readonly loadingRowsLabel?: string;
  readonly rows: readonly ProjectSummaryRow[];
  readonly selection?: ProductGridTableV2SelectionProps<ProjectSummaryRow>;
  readonly sortBy?: string;
  readonly sortDir?: SortDirection;
  readonly visibleColumnIds?: ReadonlySet<string>;
};

export function ProjectsTable({
  cellEditors,
  columnOrder = PROJECT_SUMMARY_COLUMN_IDS,
  columnWidths = DEFAULT_COLUMN_WIDTHS,
  emptyStateAction,
  emptyStateCopy,
  filtersActive = false,
  getRowHref,
  groupCollapse,
  groups,
  headerActions,
  leadingColumnWidth = PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
  loadingRowsLabel,
  onColumnOrderChange,
  onColumnWidthChange,
  onGroupDrop,
  canDropOnGroup,
  rowDrag,
  onSort = () => undefined,
  renderRowContextMenu,
  rows,
  selection,
  sortBy = "name",
  sortDir = "asc",
  visibleColumnIds = DEFAULT_VISIBLE_COLUMN_IDS,
}: ProjectsTableProps) {
  const navigation = useNavigation();
  const visibleColumns = PROJECT_SUMMARY_COLUMNS.filter((column) =>
    visibleColumnIds.has(column.id)
  );
  const orderedVisibleColumns = orderColumns(visibleColumns, columnOrder);

  // column's minimum, so a grouped list keeps main's right edge. The rail is the 36px grip column only

  const leadingMinWidth = rowDrag
    ? Math.max(MIN_COLUMN_WIDTH_PX, leadingColumnWidth - HANDLE_RAIL_WIDTH_PX)
    : leadingColumnWidth;
  const gridTemplateColumns = `minmax(${leadingMinWidth}px, 1fr) ${orderedVisibleColumns
    .map(
      (column) =>
        `${columnWidths[column.id] ?? column.width.default ?? MIN_COLUMN_WIDTH_PX}px`
    )
    .join(" ")}`;
  const displayedRows = groups
    ? groups.flatMap((group) =>
        group.subgroups
          ? group.subgroups.flatMap((subgroup) => subgroup.items)
          : group.items
      )
    : rows;
  const {
    enableRowRangeDrag,
    isRowSelected,
    onRenderedItemsChange,
    onRowClick: onSelectionRowClick,
    onRowKeyboardNavigate,
    onRowRangeDrag,
    onRowSelectionToggle,
    onSelectAllRows,
  } = selection ?? {};

  if (displayedRows.length === 0 && loadingRowsLabel === undefined) {
    return (
      <ProjectsEmptyState
        emptyStateAction={emptyStateAction}
        emptyStateCopy={emptyStateCopy}
        filtersActive={filtersActive}
      />
    );
  }

  const openProject = (row: ProjectSummaryRow) => {
    const href = getRowHref?.(row);
    if (!href) {
      return;
    }
    navigation.navigate(href);
  };

  return (
    <ProductGridTableV2
      canDropOnGroup={canDropOnGroup}
      columnOrder={columnOrder}
      columns={orderedVisibleColumns}
      columnWidths={columnWidths}
      enableRowRangeDrag={enableRowRangeDrag}
      getRowId={(row) => row.id}
      gridTemplateColumns={gridTemplateColumns}
      groupCollapse={groupCollapse}
      groups={groups ? [...groups] : undefined}
      headerActions={headerActions}
      isRowSelected={isRowSelected}
      items={[...rows]}
      leadingLabel={LIST_LEAD_COLUMN_LABEL}
      leadingSortKey="name"
      onColumnOrderChange={onColumnOrderChange}
      onColumnWidthChange={onColumnWidthChange}
      onGroupDrop={onGroupDrop}
      onRenderedItemsChange={onRenderedItemsChange}
      onRowClick={onSelectionRowClick ?? (getRowHref ? openProject : undefined)}
      onRowKeyboardNavigate={onRowKeyboardNavigate}
      onRowRangeDrag={onRowRangeDrag}
      onRowSelectionToggle={onRowSelectionToggle}
      onSelectAllRows={onSelectAllRows}
      onSort={onSort}
      pinLeadColumn
      renderAfterRows={
        loadingRowsLabel === undefined ? undefined : (
          <PagedListLoading
            columnIds={[
              LEAD_CELL_COLUMN_KEY,
              ...orderedVisibleColumns.map((column) => column.id),
            ]}
            label={loadingRowsLabel}
          />
        )
      }
      renderCell={(columnId, row) =>
        renderProjectCell(columnId, row, cellEditors)
      }
      renderLead={(row) => (
        <div className="flex min-w-0 items-center gap-1">
          <div className="min-w-0 flex-1">
            <ProjectLead getRowHref={getRowHref} row={row} />
          </div>
        </div>
      )}
      renderRowContextMenu={renderRowContextMenu}
      rowDrag={rowDrag}
      sortBy={sortBy}
      sortDir={sortDir}
    />
  );
}

export function ProjectCompletionIcon({ row }: { row: ProjectSummaryRow }) {
  const value = projectCompletionValue(row);
  const label = projectCompletionLabel(row);
  return value === null ? (
    <StatusPercentageIcon label={label} size={16} value={null} />
  ) : (
    <StatusPercentageIcon label={label} size={16} value={value} />
  );
}

function ProjectLead({
  getRowHref,
  row,
}: {
  getRowHref?: (row: ProjectSummaryRow) => string;
  row: ProjectSummaryRow;
}) {
  const content = (
    <>
      <span className="inline-block min-w-[7ch] shrink-0 font-mono text-muted-foreground text-xs">
        {row.code ?? ""}
      </span>
      {}
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex size-6 shrink-0 items-center justify-center">
            <ProjectCompletionIcon row={row} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{projectCompletionLabel(row)}</TooltipContent>
      </Tooltip>
      <span className="min-w-0 truncate font-medium text-sm hover:underline">
        {row.name}
      </span>
    </>
  );
  const href = getRowHref?.(row);

  return href ? (
    <Link
      className="flex min-w-0 items-center gap-2"
      href={href}
      onClick={(event) => event.stopPropagation()}
    >
      {content}
    </Link>
  ) : (
    <div className="flex min-w-0 items-center gap-2">{content}</div>
  );
}

function renderProjectCell(
  columnId: string,
  row: ProjectSummaryRow,
  cellEditors?: ProjectCellEditors
): ReactNode {
  if (columnId === "priority") {
    return cellEditors?.priority ? (
      cellEditors.priority(row)
    ) : (
      <ProjectPriorityValue row={row} />
    );
  }
  if (columnId === "owner") {
    return cellEditors?.owner ? (
      cellEditors.owner(row)
    ) : (
      <ProjectOwnerValue row={row} />
    );
  }
  if (columnId === "dueDate") {
    return cellEditors?.dueDate ? (
      cellEditors.dueDate(row)
    ) : (
      <ProjectDueDateValue row={row} />
    );
  }
  if (columnId === "status") {
    return (
      <span className="truncate text-muted-foreground text-xs">
        {row.status
          ? PROJECT_STATUS_LABELS[row.status]
          : ARTIFACT_STATUS_UNKNOWN_LABEL}
      </span>
    );
  }
  if (columnId === "updated") {
    return (
      <span className="text-muted-foreground text-xs">{row.updatedLabel}</span>
    );
  }
  return null;
}

export function ProjectPriorityValue({ row }: { row: ProjectSummaryRow }) {
  return (
    <div className="flex items-center gap-2 text-muted-foreground text-xs">
      <PriorityIcon priority={row.priority ?? ""} />
      {priorityLabel(row.priority)}
    </div>
  );
}

export function ProjectDueDateValue({ row }: { row: ProjectSummaryRow }) {
  return (
    <div className="flex items-center gap-2 text-muted-foreground text-xs">
      <CalendarIcon className="size-4" />
      {row.dueDateLabel ?? "—"}
    </div>
  );
}

export function ProjectOwnerValue({ row }: { row: ProjectSummaryRow }) {
  return (
    <div className="flex items-center gap-2">
      {row.owner ? (
        <ProjectOwnerAvatar owner={row.owner} />
      ) : (
        <div className="size-5 rounded-full border border-muted-foreground/40 border-dashed" />
      )}
      <span className="truncate text-muted-foreground text-xs">
        {row.owner?.name ?? "No owner"}
      </span>
    </div>
  );
}

export function ProjectOwnerAvatar({ owner }: { owner: ProjectSummaryOwner }) {
  return (
    <PersonAvatar
      avatarUrl={owner.avatarUrl}
      className="size-5"
      decorative
      fallbackClassName="text-[9px]"
      initials={owner.initials}
      name={owner.name}
    />
  );
}

export function ProjectsEmptyState({
  emptyStateAction,
  emptyStateCopy,
  filtersActive = false,
}: {
  readonly emptyStateAction?: ReactNode;
  readonly emptyStateCopy?: ProjectsEmptyStateCopy;
  readonly filtersActive?: boolean;
}) {
  if (filtersActive) {
    return (
      <EmptyState
        description="Try widening or clearing a filter to see more projects."
        icon={FolderKanbanIcon}
        title="No projects match these filters"
      />
    );
  }
  return (
    <EmptyState
      action={emptyStateAction}
      description={
        emptyStateCopy?.description ??
        "Projects will appear here after they are added to this team."
      }
      icon={FolderKanbanIcon}
      title={emptyStateCopy?.title ?? "No projects yet"}
    />
  );
}

export type ProjectCellEditors = {
  readonly dueDate?: (row: ProjectSummaryRow) => ReactNode;
  readonly owner?: (row: ProjectSummaryRow) => ReactNode;
  readonly priority?: (row: ProjectSummaryRow) => ReactNode;
};

export type ProjectsEmptyStateCopy = {
  readonly description: string;
  readonly title: string;
};

const HANDLE_RAIL_WIDTH_PX = Number.parseFloat(GRID_TABLE_V2_FAVORITE_TRACK);
