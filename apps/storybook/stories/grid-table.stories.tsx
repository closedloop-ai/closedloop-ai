import { Button } from "@repo/design-system/components/ui/button";
import { Checkbox } from "@repo/design-system/components/ui/checkbox";
import {
  GridEmptyValue,
  GridTable,
  GridTableCard,
  type GridTableCardField,
  type GridTableColumn,
  ROW_ACTIONS_COLUMN,
  ROW_ACTIONS_COLUMN_ID,
} from "@repo/design-system/components/ui/grid-table";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import {
  TableChoiceCell,
  TableNumberCell,
  TablePersonCell,
  TableTextCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import { TableModelCell } from "@repo/design-system/components/ui/table-cell-semantic-primitives";
import { TableGridHeaderAlign } from "@repo/design-system/components/ui/table-grid-header";
import { TableViewMenu } from "@repo/design-system/components/ui/table-view-menu";
import { orderColumns } from "@repo/design-system/lib/column-order";
import { cn } from "@repo/design-system/lib/utils";
import type { Meta, StoryObj } from "@storybook/react";
import { MonitorDotIcon, MoreHorizontalIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  playColumnOrderAlignment,
  playKeyboardResize,
} from "./grid-table-play-helpers";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Grid Table",
  tags: ["deprecated"],
  component: GridTable,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof GridTable>;

export default meta;

type Story = StoryObj<typeof meta>;

type DemoRow = {
  id: string;
  name: string;
  subtitle: string;
  owner: string;
  status: "active" | "done" | "failed";
  model: string | null;
  cost: string | null;
};

const COLUMNS: readonly GridTableColumn[] = [
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
  { id: "model", label: "Model" },
  { id: "autonomy", label: "Autonomy", className: "opacity-50" },
  { id: "cost", label: "Cost" },
];

const END_ALIGNED_COLUMNS: readonly GridTableColumn[] = COLUMNS.map((column) =>
  column.id === "cost"
    ? { ...column, sortable: true, headerAlign: TableGridHeaderAlign.End }
    : column
);

const LEAD_TRACK = "minmax(280px, 1fr)";

const COLUMN_WIDTHS_PX: Readonly<Record<string, number>> = {
  owner: 160,
  status: 120,
  model: 160,
  autonomy: 140,
  cost: 100,
};

function buildGridTemplateColumns(
  columns: readonly GridTableColumn[],
  widths: Readonly<Record<string, number>>
): string {
  return [
    LEAD_TRACK,
    ...columns.map((column) => `${widths[column.id]}px`),
  ].join(" ");
}

const GRID_TEMPLATE_COLUMNS = buildGridTemplateColumns(
  COLUMNS,
  COLUMN_WIDTHS_PX
);

const ROWS: DemoRow[] = [
  {
    id: "ses_1",
    name: "agent/refactor-auth-guard",
    subtitle: "claude-opus-4-8",
    owner: "Pascoe Birchall",
    status: "active",
    model: "opus-4.8",
    cost: "$4.12",
  },
  {
    id: "ses_2",
    name: "agent/seed-generator",
    subtitle: "claude-sonnet-4-6",
    owner: "Alex Rivera",
    status: "done",
    model: "sonnet-4.6",
    cost: "$1.08",
  },
  {
    id: "ses_3",
    name: "fix/token-rounding",
    subtitle: "codex-mini",
    owner: "Sam Chen",
    status: "failed",
    model: null,
    cost: "$0.24",
  },
];

const STATUS_CLASS_NAME: Record<DemoRow["status"], string> = {
  active: "border-info/25 bg-info/10 text-info",
  done: "border-success/25 bg-success/10 text-success",
  failed: "border-destructive/25 bg-destructive/10 text-destructive",
};

function renderCell(columnId: string, row: DemoRow): ReactNode {
  switch (columnId) {
    case "owner":
      return <TablePersonCell person={{ name: row.owner }} />;
    case "status":
      return (
        <TableChoiceCell
          className={STATUS_CLASS_NAME[row.status]}
          label={row.status}
        />
      );
    case "model":
      return (
        <TableModelCell
          indicatorClassName="text-primary"
          model={row.model}
          providerLabel="Anthropic"
        />
      );
    case "autonomy":
      return null;
    case "cost":
      return <TableNumberCell alignEnd={false} value={row.cost} />;
    default:
      return null;
  }
}

const ROWS_WITH_UNAVAILABLE_COST: DemoRow[] = ROWS.map((row) =>
  row.id === "ses_3" ? { ...row, cost: null } : row
);

function renderEndAlignedCost(row: DemoRow): ReactNode {
  return <TableNumberCell value={row.cost} />;
}

const DUMMY_GRID_TABLE_ARGS = {
  items: ROWS as unknown[],
  getRowId: (item: unknown) => (item as DemoRow).id,
  columns: COLUMNS,
  gridTemplateColumns: GRID_TEMPLATE_COLUMNS,
  leadingLabel: "Name",
  renderLead: (item: unknown) => (item as DemoRow).name,
  renderCell: (columnId: string, item: unknown) =>
    renderCell(columnId, item as DemoRow),
};

export const EndAlignedNumericColumn: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => (
    <main className="h-[400px] overflow-auto">
      <GridTable
        columns={END_ALIGNED_COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
        items={ROWS_WITH_UNAVAILABLE_COST}
        leadingLabel="Name"
        onSort={() => undefined}
        renderCell={(columnId, row) =>
          columnId === "cost"
            ? renderEndAlignedCost(row)
            : renderCell(columnId, row)
        }
        renderLead={(row) => (
          <span className="truncate font-medium text-sm">{row.name}</span>
        )}
        sortBy="cost"
        sortDir="desc"
      />
    </main>
  ),
};

export const Default: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => (
    <main className="h-[400px] overflow-auto">
      <GridTable
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
        items={ROWS}
        leadingLabel="Name"
        renderCell={renderCell}
        renderLead={(row) => (
          <>
            <span className="truncate font-medium text-sm">{row.name}</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              {row.subtitle}
            </span>
          </>
        )}
      />
    </main>
  ),
};

const ROW_ACTIONS_COLUMNS: readonly GridTableColumn[] = [
  ...COLUMNS,
  ROW_ACTIONS_COLUMN,
];

const ROW_ACTIONS_GRID_TEMPLATE_COLUMNS = [GRID_TEMPLATE_COLUMNS, "52px"].join(
  " "
);

export const RowActions: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => (
    <main className="h-[400px] overflow-auto">
      <GridTable
        columns={ROW_ACTIONS_COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={ROW_ACTIONS_GRID_TEMPLATE_COLUMNS}
        items={ROWS}
        leadingLabel="Name"
        renderCell={(columnId, row) =>
          columnId === ROW_ACTIONS_COLUMN_ID ? (
            <Button
              aria-label={`${row.name} actions`}
              className="ml-auto"
              size="icon-sm"
              variant="ghost"
            >
              <MoreHorizontalIcon aria-hidden className="size-4" />
            </Button>
          ) : (
            renderCell(columnId, row)
          )
        }
        renderLead={(row) => (
          <>
            <span className="truncate font-medium text-sm">{row.name}</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              {row.subtitle}
            </span>
          </>
        )}
      />
    </main>
  ),
};

const SORTABLE_COLUMNS: readonly GridTableColumn[] = [
  { id: "owner", label: "Owner", sortable: true },
  { id: "status", label: "Status", sortable: true },
  { id: "model", label: "Model", sortable: true },
  { id: "autonomy", label: "Autonomy", className: "opacity-50" },
  { id: "cost", label: "Cost", sortable: true },
];

export const Sortable: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => {
    function SortableDemo() {
      const [sortBy, setSortBy] = useState<string | null>("owner");
      const [sortDir, setSortDir] = useState<SortDirection>("asc");
      const sortedRows = useMemo(() => {
        if (!sortBy) {
          return ROWS;
        }
        const factor = sortDir === "asc" ? 1 : -1;
        return [...ROWS].sort((a, b) => {
          const left = String(a[sortBy as keyof DemoRow] ?? "");
          const right = String(b[sortBy as keyof DemoRow] ?? "");
          return left.localeCompare(right) * factor;
        });
      }, [sortBy, sortDir]);

      return (
        <main className="h-[400px] overflow-auto">
          <GridTable
            columns={SORTABLE_COLUMNS}
            getRowId={(row) => row.id}
            gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
            items={sortedRows}
            leadingLabel="Name"
            leadingSortKey="name"
            onSort={(column, direction) => {
              setSortBy(column);
              setSortDir(direction);
            }}
            renderCell={renderCell}
            renderLead={(row) => (
              <>
                <span className="truncate font-medium text-sm">{row.name}</span>
                <span className="truncate font-mono text-[11px] text-muted-foreground">
                  {row.subtitle}
                </span>
              </>
            )}
            sortBy={sortBy}
            sortDir={sortDir}
          />
        </main>
      );
    }
    return <SortableDemo />;
  },
};

export const Grouped: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => (
    <main className="h-[400px] overflow-auto">
      <GridTable
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
        groupIcon={<MonitorDotIcon className="size-4 text-muted-foreground" />}
        groups={[
          {
            key: "active",
            label: "Active",
            items: ROWS.filter((r) => r.status === "active"),
          },
          {
            key: "done",
            label: "Done",
            items: ROWS.filter((r) => r.status === "done"),
          },
          {
            key: "failed",
            label: "Failed",
            items: ROWS.filter((r) => r.status === "failed"),
          },
        ]}
        items={ROWS}
        leadingLabel="Name"
        renderCell={renderCell}
        renderLead={(row) => (
          <span className="truncate font-medium text-sm">{row.name}</span>
        )}
      />
    </main>
  ),
};

function renderDemoCard(row: DemoRow, columns: readonly GridTableColumn[]) {
  const fields: GridTableCardField[] = columns
    .filter((column) => column.id !== "status" && column.id !== "autonomy")
    .map((column) => ({
      key: column.id,
      label: column.label,
      value: renderCell(column.id, row),
    }));
  return (
    <GridTableCard
      fields={fields}
      header={
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="truncate font-medium text-sm">{row.name}</span>
          <TableChoiceCell
            className={STATUS_CLASS_NAME[row.status]}
            label={row.status}
          />
        </div>
      }
    />
  );
}

export const Cards: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => (
    <main className="h-[520px] max-w-md overflow-auto">
      <GridTable
        cardRender={renderDemoCard}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
        items={ROWS}
        leadingLabel="Name"
        renderCell={renderCell}
        renderLead={(row) => (
          <>
            <span className="truncate font-medium text-sm">{row.name}</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              {row.subtitle}
            </span>
          </>
        )}
      />
    </main>
  ),
};

export const Empty: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => (
    <main className="h-[200px] overflow-auto">
      <GridTable
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
        items={[]}
        leadingLabel="Name"
        renderCell={renderCell}
        renderLead={(row) => <span>{row.name}</span>}
      />
    </main>
  ),
};

export const WholeColumnFold: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => (
    <main className="flex flex-col gap-6 p-4">
      <section aria-labelledby="fold-off-heading" className="flex flex-col">
        <h3 className="pb-2 font-medium text-sm" id="fold-off-heading">
          Default — the fold cuts through <code>Model</code>
        </h3>
        <p className="pb-2 text-muted-foreground text-xs">
          Tracks 280 / 160 / 120 / 160 … against a 672px host: the third data
          column is rendered 112px wide instead of 160px.
        </p>
        <div className="max-w-2xl overflow-auto rounded-md border">
          <GridTable
            columns={COLUMNS}
            getRowId={(row) => row.id}
            gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
            items={ROWS}
            leadingLabel="Name"
            renderCell={renderCell}
            renderLead={(row) => (
              <span className="truncate font-medium text-sm">{row.name}</span>
            )}
          />
        </div>
      </section>
      <section aria-labelledby="fold-on-heading" className="flex flex-col">
        <h3 className="pb-2 font-medium text-sm" id="fold-on-heading">
          <code>snapFoldToColumns</code> — the fold is a column boundary
        </h3>
        <p className="pb-2 text-muted-foreground text-xs">
          The lead absorbs the 112px leftover (280 → 392px); every data track
          keeps its declared width and <code>Status</code> ends exactly on the
          edge.
        </p>
        <div className="max-w-2xl overflow-auto rounded-md border">
          <GridTable
            columns={COLUMNS}
            getRowId={(row) => row.id}
            gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
            items={ROWS}
            leadingLabel="Name"
            renderCell={renderCell}
            renderLead={(row) => (
              <span className="truncate font-medium text-sm">{row.name}</span>
            )}
            snapFoldToColumns
          />
        </div>
      </section>
    </main>
  ),
};

const SELECTED_DEMO_ROW_ID = ROWS[0].id;

export const PinnedLeadColumn: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => (
    <main className="flex flex-col gap-6 p-4">
      <section aria-labelledby="pin-off-heading" className="flex flex-col">
        <h3 className="pb-2 font-medium text-sm" id="pin-off-heading">
          Default — <code>Name</code> scrolls away with the row
        </h3>
        <p className="pb-2 text-muted-foreground text-xs">
          Scroll right: past the Owner and Status tracks the rows carry no
          identifier at all.
        </p>
        <div className="max-w-lg overflow-auto rounded-md border">
          <GridTable
            columns={COLUMNS}
            getRowId={(row) => row.id}
            gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
            isRowSelected={(row) => row.id === SELECTED_DEMO_ROW_ID}
            items={ROWS}
            leadingLabel="Name"
            renderCell={renderCell}
            renderLead={(row) => (
              <span className="truncate font-medium text-sm">{row.name}</span>
            )}
          />
        </div>
      </section>
      <section aria-labelledby="pin-on-heading" className="flex flex-col">
        <h3 className="pb-2 font-medium text-sm" id="pin-on-heading">
          <code>pinLeadColumn</code> — <code>Name</code> stays on screen
        </h3>
        <p className="pb-2 text-muted-foreground text-xs">
          Every track keeps its declared width and its place in the scroll
          order; only the lead cell stops moving.
        </p>
        <div className="max-w-lg overflow-auto rounded-md border">
          <GridTable
            columns={COLUMNS}
            getRowId={(row) => row.id}
            gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
            isRowSelected={(row) => row.id === SELECTED_DEMO_ROW_ID}
            items={ROWS}
            leadingLabel="Name"
            pinLeadColumn
            renderCell={renderCell}
            renderLead={(row) => (
              <span className="truncate font-medium text-sm">{row.name}</span>
            )}
          />
        </div>
      </section>
    </main>
  ),
};

const COLUMN_SPECS: readonly (GridTableColumn & { width: string })[] = [
  { id: "owner", label: "Owner", width: "160px", sortable: true },
  { id: "status", label: "Status", width: "120px", sortable: true },
  { id: "model", label: "Model", width: "160px", sortable: true },
  { id: "cost", label: "Cost", width: "100px", sortable: true },
];
const SPEC_BY_ID = new Map(COLUMN_SPECS.map((spec) => [spec.id, spec]));

export const ReorderableAndHideable: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => {
    function ControlsDemo() {
      const [order, setOrder] = useState<string[]>(
        COLUMN_SPECS.map((spec) => spec.id)
      );
      const [hidden, setHidden] = useState<Set<string>>(() => new Set());
      const [sortBy, setSortBy] = useState<string | null>(null);
      const [sortDir, setSortDir] = useState<SortDirection>("asc");

      const visibleSpecs = useMemo(() => {
        const ordered = order
          .map((id) => SPEC_BY_ID.get(id))
          .filter(
            (spec): spec is (typeof COLUMN_SPECS)[number] => spec != null
          );
        return orderColumns(ordered, order).filter(
          (spec) => !hidden.has(spec.id)
        );
      }, [order, hidden]);

      const columns: GridTableColumn[] = visibleSpecs.map(
        ({ width, ...column }) => column
      );
      const gridTemplateColumns = [
        LEAD_TRACK,
        ...visibleSpecs.map((spec) => spec.width),
      ].join(" ");

      return (
        <div className="flex flex-col gap-2">
          <div className="flex justify-end px-3 pt-3">
            <TableViewMenu
              align="end"
              columns={COLUMN_SPECS.map((spec) => ({
                id: spec.id,
                label: spec.label,
                visible: !hidden.has(spec.id),
              }))}
              onResetView={() => setHidden(new Set())}
              onToggleColumn={(id) =>
                setHidden((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) {
                    next.delete(id);
                  } else {
                    next.add(id);
                  }
                  return next;
                })
              }
            />
          </div>
          <main className="h-[400px] overflow-auto">
            <GridTable
              columnOrder={visibleSpecs.map((spec) => spec.id)}
              columns={columns}
              getRowId={(row) => row.id}
              gridTemplateColumns={gridTemplateColumns}
              items={ROWS}
              leadingLabel="Name"
              leadingSortKey="name"
              onColumnOrderChange={setOrder}
              onSort={(column, direction) => {
                setSortBy(column);
                setSortDir(direction);
              }}
              renderCell={renderCell}
              renderLead={(row) => (
                <span className="truncate font-medium text-sm">{row.name}</span>
              )}
              sortBy={sortBy}
              sortDir={sortDir}
            />
          </main>
        </div>
      );
    }
    return <ControlsDemo />;
  },
  play: ({ canvasElement }) => playColumnOrderAlignment(canvasElement),
};

export const InteractiveV2: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => {
    function InteractiveDemo() {
      const [selectedId, setSelectedId] = useState<string | null>("ses_2");
      const [sortBy, setSortBy] = useState<string | null>("owner");
      const [sortDir, setSortDir] = useState<SortDirection>("asc");
      const [columnOrder, setColumnOrder] = useState<string[]>(
        COLUMNS.map((column) => column.id)
      );
      const [columnWidths, setColumnWidths] =
        useState<Record<string, number>>(COLUMN_WIDTHS_PX);
      const [lastAction, setLastAction] = useState("—");
      const columns = useMemo(
        () =>
          COLUMNS.map((column) => ({
            ...column,
            sortable: column.id !== "autonomy",
            filterable: column.id === "owner" || column.id === "status",
            groupable: column.id === "status",
            movable: true,
          })),
        []
      );
      const orderedColumns = orderColumns(columns, columnOrder);
      return (
        <main className="flex h-[420px] flex-col">
          <p className="border-b px-4 py-2 text-muted-foreground text-xs">
            Last column action:{" "}
            <span className="font-medium">{lastAction}</span>
          </p>
          <div className="min-h-0 flex-1 overflow-auto">
            <GridTable
              columnOrder={columnOrder}
              columns={orderedColumns}
              columnWidths={columnWidths}
              enhancedHeaderInteractions
              getRowId={(row) => row.id}
              gridTemplateColumns={buildGridTemplateColumns(
                orderedColumns,
                columnWidths
              )}
              headerActions={{
                onFilter: (columnId) => setLastAction(`filter ${columnId}`),
                onGroup: (columnId) => setLastAction(`group ${columnId}`),
                onMove: (columnId, direction) =>
                  setLastAction(`move ${columnId} ${direction}`),
              }}
              isRowSelected={(row) => row.id === selectedId}
              items={ROWS}
              keyboardCellNavigation
              leadingLabel="Name"
              onColumnOrderChange={setColumnOrder}
              onColumnWidthChange={(columnId, widthPx) => {
                setColumnWidths((previous) => ({
                  ...previous,
                  [columnId]: widthPx,
                }));
                setLastAction(`resize ${columnId} → ${widthPx}px`);
              }}
              onRowClick={(row) => setSelectedId(row.id)}
              onSort={(column, direction) => {
                setSortBy(column);
                setSortDir(direction);
              }}
              renderCell={renderCell}
              renderLead={(row) => (
                <>
                  <span className="truncate font-medium text-sm">
                    {row.name}
                  </span>
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {row.subtitle}
                  </span>
                </>
              )}
              sortBy={sortBy}
              sortDir={sortDir}
            />
          </div>
        </main>
      );
    }
    return <InteractiveDemo />;
  },
};

export const LeadingUtilityColumn: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => {
    function UtilityDemo() {
      const [checked, setChecked] = useState<Set<string>>(
        () => new Set(["ses_2"])
      );
      const toggle = (id: string) =>
        setChecked((previous) => {
          const next = new Set(previous);
          if (next.has(id)) {
            next.delete(id);
          } else {
            next.add(id);
          }
          return next;
        });
      return (
        <main className="h-[400px] overflow-auto">
          <GridTable
            columns={COLUMNS}
            getRowId={(row) => row.id}
            gridTemplateColumns={`44px ${GRID_TEMPLATE_COLUMNS}`}
            isRowSelected={(row) => checked.has(row.id)}
            items={ROWS}
            leadingLabel="Name"
            leadingUtilityHeader={
              <Checkbox
                aria-label="Select all rows"
                checked={checked.size === ROWS.length}
                onCheckedChange={(next) =>
                  setChecked(
                    next === true
                      ? new Set(ROWS.map((row) => row.id))
                      : new Set()
                  )
                }
              />
            }
            renderCell={renderCell}
            renderLead={(row) => (
              <span className="truncate font-medium text-sm">{row.name}</span>
            )}
            renderLeadingUtility={(row) => (
              <span data-row-selection-surface>
                <Checkbox
                  aria-label={`Select ${row.name}`}
                  checked={checked.has(row.id)}
                  onCheckedChange={() => toggle(row.id)}
                />
              </span>
            )}
          />
        </main>
      );
    }
    return <UtilityDemo />;
  },
};

export const ResizableColumns: Story = {
  args: DUMMY_GRID_TABLE_ARGS,
  render: () => {
    function ResizeDemo() {
      const [columnWidths, setColumnWidths] =
        useState<Record<string, number>>(COLUMN_WIDTHS_PX);
      const [lastAction, setLastAction] = useState("—");
      return (
        <main className="flex h-[400px] flex-col">
          <p className="border-b px-4 py-2 text-muted-foreground text-xs">
            Last resize: <span className="font-medium">{lastAction}</span>
          </p>
          <div className="min-h-0 flex-1 overflow-auto">
            <GridTable
              columns={COLUMNS}
              columnWidths={columnWidths}
              getRowId={(row) => row.id}
              gridTemplateColumns={buildGridTemplateColumns(
                COLUMNS,
                columnWidths
              )}
              items={ROWS}
              leadingLabel="Name"
              onColumnWidthChange={(columnId, widthPx) => {
                setColumnWidths((previous) => ({
                  ...previous,
                  [columnId]: widthPx,
                }));
                setLastAction(`${columnId} → ${widthPx}px`);
              }}
              renderCell={renderCell}
              renderLead={(row) => (
                <span className="truncate font-medium text-sm">{row.name}</span>
              )}
            />
          </div>
        </main>
      );
    }
    return <ResizeDemo />;
  },
  play: ({ canvasElement }) => playKeyboardResize(canvasElement),
};
