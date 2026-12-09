"use client";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { Chip } from "@repo/design-system/components/ui/chip";
import { CountCell } from "@repo/design-system/components/ui/count-cell";
import {
  buildGridTableCardFields,
  GridEmptyValue,
  GridTableCard,
  type GridTableColumn,
} from "@repo/design-system/components/ui/grid-table";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import {
  COLLAPSE_EMPTY,
  type CollapseCellKey,
  collapseConstantColumns,
} from "@repo/design-system/lib/collapse-columns";
import {
  applyColumnWidths,
  MIN_COLUMN_WIDTH_PX,
  mergeColumnOrder,
  orderColumns,
} from "@repo/design-system/lib/column-order";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import type { GridTableV2Mode } from "@repo/design-system/lib/grid-table-v2-types";
import { Link } from "@repo/navigation/link";
import {
  FolderGit2Icon,
  GitBranchIcon,
  MessageSquareIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { ProvenanceChip } from "../../shared/components/provenance-chip";
import { branchColumnLabel } from "../lib/branch-column-view-model";
import {
  type BranchRow,
  RENDER_MISSING,
  RENDER_UNATTRIBUTED,
  shortRepoName,
} from "../lib/branch-row";
import { ApprovedBranchesTable } from "./approved-branches-table";
import { BranchChangesBar } from "./branch-changes-bar";
import {
  BranchChecksStatusValue,
  hasBranchChecksCount,
} from "./branch-checks-status-value";
import { BranchPRBadge } from "./branch-pr-badge";
import { branchRowMenuContent } from "./branch-row-actions-menu";
import { renderBranchStatus } from "./branch-status";

const LEAD_WIDTH = "minmax(260px, 1fr)";

const OWNER_COLUMN_ID = "owner";

export const BRANCHES_TABLE_COLUMN_SPECS: readonly (GridTableColumn & {
  width: string;
})[] = [
  { id: OWNER_COLUMN_ID, label: branchColumnLabel("owner"), width: "150px" },
  {
    id: "repo",
    label: branchColumnLabel("repo"),
    width: "160px",
    sortable: true,
  },
  {
    id: "status",
    label: branchColumnLabel("status"),
    width: "140px",
    sortable: true,
  },
  {
    id: "lastActivity",
    label: branchColumnLabel("lastActivity"),
    width: "110px",
    sortable: true,
  },
  {
    id: "sessions",
    label: branchColumnLabel("sessions"),
    width: "130px",
    sortable: true,
  },
  {
    id: "changes",
    label: branchColumnLabel("changes"),
    width: "130px",
    sortable: true,
  },

  { id: "pr", label: branchColumnLabel("pr"), width: "200px" },

  { id: "checks", label: "Checks", width: "120px" },
];

const ALL_DATA_COLUMN_IDS: readonly string[] = BRANCHES_TABLE_COLUMN_SPECS.map(
  (spec) => spec.id
);

const NATURAL_COLUMN_WIDTHS: Readonly<Record<string, number>> =
  Object.fromEntries(
    BRANCHES_TABLE_COLUMN_SPECS.map((spec) => [
      spec.id,
      Number.parseInt(spec.width, 10),
    ])
  );

type BranchRowActions = {
  onOpenDetail?: (item: BranchRow) => void;

  getSessionsHref?: (item: BranchRow) => string;

  sharedCells: boolean;

  tagsReadOnly: boolean;
};

export type BranchLeadRenderInput = {
  item: BranchRow;
  className: string;
  children: ReactNode;
};

const EXTRA_COLUMN_ID = "extra";
const EXTRA_COLUMN_GRID_TRACK = "minmax(120px, 0.5fr)";

export function BranchesTable({
  items,
  visibleColumns,
  extraColumnLabel,
  renderExtraColumn,
  getBranchHref,
  renderBranchLink,
  onOpenDetail,
  getSessionsHref,
  sortBy,
  sortDir,
  onSort,
  columnOrder,
  onColumnOrderChange,
  columnWidths,
  onColumnWidthChange,
  mode,
  approved = false,
  allRows,
  tagsReadOnly = false,
  includePriorityColumn = false,
}: {
  items: BranchRow[];

  visibleColumns?: Set<string>;

  extraColumnLabel?: string;
  renderExtraColumn?: (item: BranchRow) => ReactNode;

  getBranchHref?: (item: BranchRow) => string;

  renderBranchLink?: (input: BranchLeadRenderInput) => ReactNode;

  onOpenDetail?: (item: BranchRow) => void;

  getSessionsHref?: (item: BranchRow) => string;

  sortBy?: string | null;
  sortDir?: SortDirection;
  onSort?: (column: string, direction: SortDirection) => void;

  columnOrder?: readonly string[];
  onColumnOrderChange?: (nextOrder: string[]) => void;

  columnWidths?: Readonly<Record<string, number>>;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;

  mode?: GridTableV2Mode;

  approved?: boolean;

  allRows?: BranchRow[];

  tagsReadOnly?: boolean;

  includePriorityColumn?: boolean;
}) {
  const dataSpecs = useMemo(() => {
    const visibleSpecs = (
      visibleColumns
        ? BRANCHES_TABLE_COLUMN_SPECS.filter((spec) =>
            visibleColumns.has(spec.id)
          )
        : BRANCHES_TABLE_COLUMN_SPECS
    ).filter((spec) => spec.id !== "checks" || hasAnyChecksRollup(items));

    const keepColumnIds = sortBy ? new Set([sortBy]) : undefined;
    return collapseConstantColumns(
      visibleSpecs,
      items,
      branchCollapseKey,
      keepColumnIds,

      { collapseEmptyColumns: false }
    );
  }, [visibleColumns, items, sortBy]);

  const orderedDataSpecs = useMemo(
    () => orderColumns(dataSpecs, columnOrder),
    [dataSpecs, columnOrder]
  );

  const resizedColumnWidths = useMemo(
    () =>
      applyColumnWidths(
        Object.fromEntries(
          orderedDataSpecs.map((spec) => [
            spec.id,
            NATURAL_COLUMN_WIDTHS[spec.id] ?? MIN_COLUMN_WIDTH_PX,
          ])
        ),
        columnWidths
      ),
    [orderedDataSpecs, columnWidths]
  );
  const sizedDataSpecs = orderedDataSpecs.map((spec) => ({
    ...spec,
    width: `${resizedColumnWidths[spec.id]}px`,
  }));
  const specs = [
    ...sizedDataSpecs,
    ...(extraColumnLabel
      ? [
          {
            id: EXTRA_COLUMN_ID,
            label: extraColumnLabel,
            width: EXTRA_COLUMN_GRID_TRACK,
          },
        ]
      : []),
  ];
  const columns: GridTableColumn[] = specs.map(
    ({ width, ...column }) => column
  );
  const gridTemplateColumns = [
    LEAD_WIDTH,
    ...specs.map((spec) => spec.width),
  ].join(" ");

  const handleColumnOrderChange = onColumnOrderChange
    ? (visibleOrder: string[]) =>
        onColumnOrderChange(mergeColumnOrder(ALL_DATA_COLUMN_IDS, visibleOrder))
    : undefined;

  if (approved) {
    return (
      <ApprovedBranchesTable
        allRows={allRows}
        getBranchHref={getBranchHref}
        getSessionsHref={getSessionsHref}
        includePriorityColumn={includePriorityColumn}
        items={items}
        onSort={onSort}
        renderBranchLink={renderBranchLink}
        sortBy={sortBy}
        sortDir={sortDir}
        tagsReadOnly={tagsReadOnly}
        visibleColumns={visibleColumns}
      />
    );
  }

  const renderCellForCard = (columnId: string, item: BranchRow) =>
    columnId === EXTRA_COLUMN_ID
      ? (renderExtraColumn?.(item) ?? null)
      : renderBranchCell(columnId, item, {
          onOpenDetail,
          getSessionsHref,
          sharedCells: true,
          tagsReadOnly,
        });
  return (
    <ProductGridTableV2<BranchRow>
      cardCompatibility={{
        alwaysActive: true,
        render: (item, cardColumns) => (
          <BranchCard
            columns={cardColumns}
            getBranchHref={getBranchHref}
            item={item}
            renderBranchLink={renderBranchLink}
            renderCell={renderCellForCard}
          />
        ),
      }}
      columnOrder={orderedDataSpecs.map((spec) => spec.id)}
      columns={columns}
      columnWidths={onColumnWidthChange ? resizedColumnWidths : undefined}
      getRowId={(item) => item.id}
      gridTemplateColumns={gridTemplateColumns}
      items={items}
      leadingLabel="Branch"
      leadingSortKey="name"
      mode={mode}
      onColumnOrderChange={handleColumnOrderChange}
      onColumnWidthChange={onColumnWidthChange}
      onSort={onSort}
      renderCell={renderCellForCard}
      renderLead={(item) =>
        renderBranchLead(item, { getBranchHref, renderBranchLink })
      }
      renderRowContextMenu={(item) =>
        branchRowMenuContent({ getSessionsHref, item, onOpenDetail })
      }
      sortBy={sortBy}
      sortDir={sortDir}
      virtualizeRows={false}
    />
  );
}

// Status leads the card header, so it is not repeated in the key/value body.
// Every other column (including the optional `extra` data column) stays in the
// body.
const BRANCH_CARD_HEADER_COLUMN_IDS = new Set(["status"]);

/**
 * Narrow-surface card for one branch row (FEA-3865). Header: branch name (linked
 * when the host supplies a route) + provenance chip + status chip; the row
 * menu opens on a right-click (ISS-14491). Body: the same visible data columns the grid
 * shows, rendered as a key/value list via the table's own `renderCell` so the
 * card and the row never drift.
 *
 * Exported as the feature's `<Feature>Card` companion (FEA-3872) so an RN
 * adapter can render one branch as a card without pulling in the grid path.
 */
export function BranchCard({
  item,
  columns,
  renderCell,
  getBranchHref,
  renderBranchLink,
}: {
  item: BranchRow;
  columns: readonly GridTableColumn[];
  renderCell: (columnId: string, item: BranchRow) => ReactNode;
  getBranchHref?: (item: BranchRow) => string;
  renderBranchLink?: (input: BranchLeadRenderInput) => ReactNode;
}): ReactNode {
  const fields = buildGridTableCardFields(
    columns,
    BRANCH_CARD_HEADER_COLUMN_IDS,
    renderCell,
    item
  );

  const showStatus = columns.some((column) => column.id === "status");
  return (
    <GridTableCard
      fields={fields}
      header={
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            {renderBranchLead(item, { getBranchHref, renderBranchLink })}
            {/* Reuse the table's own cell renderer so the status chip is
                identical to the grid row. Omitted when Status collapsed out of
                the grid. */}
            {showStatus ? renderCell("status", item) : null}
          </div>
        </div>
      }
    />
  );
}

function renderBranchLead(
  item: BranchRow,
  options: {
    getBranchHref?: (item: BranchRow) => string;
    renderBranchLink?: (input: BranchLeadRenderInput) => ReactNode;
  }
): ReactNode {
  const lead = (
    <span className="flex min-w-0 items-center gap-1.5 font-medium text-sm">
      <GitBranchIcon
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="truncate font-mono">{item.branchName}</span>
      {}
      <ProvenanceChip provenance={item.provenance} />
      {}
      {item.commentCount != null && item.commentCount > 0 ? (
        <Chip className="gap-1" variant="muted">
          <MessageSquareIcon aria-hidden className="size-3" />
          {item.commentCount}
        </Chip>
      ) : null}
    </span>
  );

  if (options.renderBranchLink) {
    return options.renderBranchLink({
      item,
      className: "min-w-0 hover:underline",
      children: lead,
    });
  }

  if (options.getBranchHref) {
    return (
      <Link
        className="min-w-0 hover:underline"
        href={options.getBranchHref(item)}
      >
        {lead}
      </Link>
    );
  }
  return lead;
}

function renderBranchCell(
  columnId: string,
  item: BranchRow,
  actions: BranchRowActions
): ReactNode {
  switch (columnId) {
    case "repo":
      return item.repo === RENDER_MISSING ? (
        <GridEmptyValue />
      ) : (
        <Chip className="min-w-0 gap-1" variant="outline">
          <FolderGit2Icon aria-hidden className="size-3 shrink-0" />
          <span className="truncate">{shortRepoName(item.repo)}</span>
        </Chip>
      );
    case "status":
      return renderBranchStatus(item, item.artifactId ?? item.id);
    case OWNER_COLUMN_ID:
      return item.owner === RENDER_UNATTRIBUTED ? (
        <GridEmptyValue />
      ) : (
        <Chip className="min-w-0 gap-1" variant="outline">
          <UserIcon aria-hidden className="size-3 shrink-0" />
          <span className="truncate">{item.owner}</span>
        </Chip>
      );
    case "lastActivity":
      return (
        <span className="text-muted-foreground text-xs">
          {item.lastActivityLabel}
        </span>
      );
    case "sessions":
      return renderBranchSessions(
        item,
        actions.getSessionsHref,
        actions.sharedCells
      );
    case "changes":
      return (
        <BranchChangesBar
          additions={item.additions}
          deletions={item.deletions}
        />
      );
    case "pr":
      return item.prNumber == null ? (
        <GridEmptyValue />
      ) : (
        <BranchPRBadge
          prNumber={item.prNumber}
          prState={item.prState}
          prTitle={item.prTitle}
          prUrl={item.prUrl}
          repoShortName={
            item.repo === RENDER_MISSING ? null : shortRepoName(item.repo)
          }
        />
      );
    case "checks":
      return renderBranchChecks(item);
    default:
      return null;
  }
}

function renderBranchSessions(
  item: BranchRow,
  getSessionsHref?: (item: BranchRow) => string,
  sharedCells = false
): ReactNode {
  if (sharedCells) {
    return (
      <CountCell
        count={item.sessionCount}
        icon={<UsersIcon aria-hidden className="size-3 shrink-0" />}
        noun={LINKED_SESSIONS_NOUN}
        renderLink={
          getSessionsHref
            ? (content, accessibleName) => (
                <Link aria-label={accessibleName} href={getSessionsHref(item)}>
                  {content}
                </Link>
              )
            : undefined
        }
      />
    );
  }
  if (item.sessionCount <= 0) {
    return <GridEmptyValue />;
  }
  const content = (
    <>
      <UsersIcon aria-hidden className="size-3 shrink-0" />
      {item.sessionCount}
    </>
  );
  if (!getSessionsHref) {
    return (
      <Chip className="gap-1" variant="muted">
        {content}
      </Chip>
    );
  }
  return (
    <Chip asChild className="gap-1" interactive variant="muted">
      <Link
        aria-label={`${item.sessionCount} linked session${
          item.sessionCount === 1 ? "" : "s"
        }`}
        href={getSessionsHref(item)}
      >
        {content}
      </Link>
    </Chip>
  );
}

function branchCollapseKey(columnId: string, item: BranchRow): CollapseCellKey {
  switch (columnId) {
    case "status":
      return item.status;
    case "repo":
      return item.repo === RENDER_MISSING
        ? COLLAPSE_EMPTY
        : shortRepoName(item.repo);
    case OWNER_COLUMN_ID:
      return item.owner === RENDER_UNATTRIBUTED ? COLLAPSE_EMPTY : item.owner;
    default:
      return COLLAPSE_EMPTY;
  }
}

function hasAnyChecksRollup(items: readonly BranchRow[]): boolean {
  return items.some(hasBranchChecksCount);
}

function renderBranchChecks(item: BranchRow): ReactNode {
  if (!hasBranchChecksCount(item)) {
    return <GridEmptyValue />;
  }
  return (
    <BranchChecksStatusValue
      checksPassed={item.checksPassed}
      checksStatus={item.checksStatus}
      checksTotal={item.checksTotal}
    />
  );
}

const LINKED_SESSIONS_NOUN: CountNoun = {
  one: "linked session",
  other: "linked sessions",
};
