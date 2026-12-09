import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { TableGridHeaderV2 } from "@repo/design-system/components/ui/table-grid-header-v2";
import { LEADING_COLUMN_DATA_ID } from "@repo/design-system/lib/grid-table-v2-rows";
import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";
import { expect, userEvent, within } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Grid Header V2",
  component: TableGridHeaderV2,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    gridTemplateColumns: { control: "text" },
    sortBy: {
      control: "select",
      options: [null, "status", "owner", "updated"],
    },
    sortDir: { control: "select", options: ["asc", "desc"] },
    leadingLabel: { control: "text" },
    leadingTooltip: { control: "text" },
    leadingSortKey: {
      control: "select",
      options: [undefined, "status", "owner", "updated"],
    },
    className: { control: "text" },
    showSelectAll: { control: "boolean" },
    allSelected: { control: "boolean" },
    someSelected: { control: "boolean" },
    showRankSlot: { control: "boolean" },
    pinLeadColumn: { control: "boolean" },
    insideAriaTable: { control: "boolean" },
    columns: { table: { disable: true } },
    onSort: { table: { disable: true } },
    leadingResize: { table: { disable: true } },
    leadingSortOptions: { table: { disable: true } },
    onClearSort: { table: { disable: true } },
    onSelectAll: { table: { disable: true } },
    leadingUtilityCell: { table: { disable: true } },
    trailingCell: { table: { disable: true } },
    reorder: { table: { disable: true } },
    resize: { table: { disable: true } },
    actions: { table: { disable: true } },
    columnTracks: { table: { disable: true } },
    navigation: { table: { disable: true } },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TableGridHeaderV2>;

export default meta;

type Story = StoryObj<typeof meta>;

const GRID_LABEL = "Artifacts";
const LEADING_LABEL = "Name";

const COLUMNS = [
  { id: "status", label: "Status", sortable: true, filterable: true },
  { id: "owner", label: "Owner", sortable: true, groupable: true },
  { id: "updated", label: "Updated", sortable: true },
] as const;

const GRID_TEMPLATE_COLUMNS = "280px repeat(3, 180px)";

const STATUS_PATTERN = /Status/;
const OWNER_PATTERN = /Owner/;

export const Sorting: Story = {
  args: {
    columns: COLUMNS,
    gridTemplateColumns: GRID_TEMPLATE_COLUMNS,
    insideAriaTable: true,
    onSort: () => undefined,
    sortBy: null,
    sortDir: "asc",
  },
  render: (args) => <HeaderStory args={args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const headers = canvas.getAllByRole("columnheader");
    await expect(headers).toHaveLength(COLUMNS.length + 1);
    await expect(headers[0]).toHaveAttribute("aria-colindex", "1");

    await expect(
      canvas.getByRole("columnheader", { name: STATUS_PATTERN })
    ).toHaveAttribute("aria-sort", "none");

    await userEvent.click(canvas.getByRole("button", { name: STATUS_PATTERN }));
    await expect(
      canvas.getByRole("columnheader", { name: STATUS_PATTERN })
    ).toHaveAttribute("aria-sort", "descending");

    await userEvent.click(canvas.getByRole("button", { name: STATUS_PATTERN }));
    await expect(
      canvas.getByRole("columnheader", { name: STATUS_PATTERN })
    ).toHaveAttribute("aria-sort", "ascending");

    await userEvent.click(canvas.getByRole("button", { name: OWNER_PATTERN }));
    await expect(
      canvas.getByRole("columnheader", { name: OWNER_PATTERN })
    ).toHaveAttribute("aria-sort", "descending");
    await expect(
      canvas.getByRole("columnheader", { name: STATUS_PATTERN })
    ).toHaveAttribute("aria-sort", "none");
  },
};

export const SelectAllStates: Story = {
  args: {
    columns: COLUMNS,
    gridTemplateColumns: GRID_TEMPLATE_COLUMNS,
    insideAriaTable: true,
    onSort: () => undefined,
    showSelectAll: true,
    sortBy: null,
    sortDir: "asc",
  },
  render: (args) => <HeaderStory args={args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "false"
    );

    await userEvent.click(canvas.getByRole("button", { name: SOME_LABEL }));
    await expect(canvas.getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "mixed"
    );

    await userEvent.click(canvas.getByRole("button", { name: ALL_LABEL }));
    await expect(canvas.getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "true"
    );
  },
};

export const Overflow: Story = {
  args: {
    columns: COLUMNS,
    gridTemplateColumns: GRID_TEMPLATE_COLUMNS,
    insideAriaTable: true,
    onSort: () => undefined,
    sortBy: null,
    sortDir: "asc",
  },
  render: (args) => <HeaderStory args={args} overflowing />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText(OVERFLOWING_LABEL)).toBeInTheDocument();
  },
};

export const Default: Story = {
  args: {
    columns: COLUMNS,
    gridTemplateColumns: GRID_TEMPLATE_COLUMNS,
    insideAriaTable: true,
    onSort: () => undefined,
    sortBy: null,
    sortDir: "asc",
  },
  render: (args) => <HeaderStory args={args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const headers = canvas.getAllByRole("columnheader");

    await expect(headers).toHaveLength(COLUMNS.length + 1);
    for (const [index, header] of headers.entries()) {
      await expect(header).toHaveAttribute("aria-colindex", `${index + 1}`);
    }

    for (const header of headers.slice(1)) {
      await expect(header).toHaveAttribute("aria-sort", "none");
    }
  },
};

export const KeyboardActiveColumn: Story = {
  args: {
    columns: COLUMNS,
    gridTemplateColumns: GRID_TEMPLATE_COLUMNS,
    insideAriaTable: true,
    onSort: () => undefined,
    sortBy: null,
    sortDir: "asc",
  },
  render: (args) => <HeaderStory args={args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvas.getByRole("button", { name: STATUS_PATTERN });

    await userEvent.tab();
    while (document.activeElement !== status) {
      const before = document.activeElement;
      await userEvent.tab();
      if (document.activeElement === before) {
        throw new Error("tabbing never reached the Status sort control");
      }
    }
    await expect(status).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect(
      canvas.getByRole("columnheader", { name: STATUS_PATTERN })
    ).toHaveAttribute("aria-sort", "descending");

    await userEvent.keyboard("{Enter}");
    await expect(
      canvas.getByRole("columnheader", { name: STATUS_PATTERN })
    ).toHaveAttribute("aria-sort", "ascending");

    await expect(
      canvas.getByRole("button", { name: STATUS_PATTERN })
    ).toHaveFocus();
  },
};

export const PinnedLeadColumn: Story = {
  args: {
    columns: COLUMNS,
    gridTemplateColumns: GRID_TEMPLATE_COLUMNS,
    insideAriaTable: true,
    onSort: () => undefined,
    pinLeadColumn: true,
    sortBy: null,
    sortDir: "asc",
  },
  render: (args) => <HeaderStory args={args} scrollable />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const lead = canvas.getAllByRole("columnheader")[0];
    if (!lead) {
      throw new Error("the lead columnheader was not rendered");
    }

    const grid = canvas.getByRole("grid");
    await expect(grid).toHaveClass("overflow-x-auto");
    await expect(grid).toHaveClass("max-w-md");

    await expect(lead).toHaveClass("sticky");
    await expect(lead).toHaveClass("z-[var(--z-pinned-header)]");
    await expect(lead).toHaveClass("left-0");

    await expect(lead).toHaveAttribute("aria-colindex", "1");
    await expect(lead).toHaveAttribute(
      "data-column-id",
      LEADING_COLUMN_DATA_ID
    );
  },
};

const SOME_LABEL = "Select some";
const ALL_LABEL = "Select all rows";

const OVERFLOWING_LABEL = "Reconciliation disposition ".repeat(4).trim();

type HeaderStoryArgs = {
  columns: readonly { id: string; label: string; sortable?: boolean }[];
  gridTemplateColumns: string;
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
  leadingLabel?: string;
  leadingTooltip?: string;
  leadingSortKey?: string;
  className?: string;
  showSelectAll?: boolean;
  allSelected?: boolean;
  someSelected?: boolean;
  showRankSlot?: boolean;
  pinLeadColumn?: boolean;
  insideAriaTable?: boolean;
};

function resolveInitialSelectedCount(
  allSelected: boolean | undefined,
  someSelected: boolean | undefined
): number {
  if (allSelected) {
    return TOTAL_ROWS;
  }
  if (someSelected) {
    return 1;
  }
  return 0;
}

function HeaderStory({
  args,
  overflowing = false,
  scrollable = false,
}: {
  args: HeaderStoryArgs;
  overflowing?: boolean;
  scrollable?: boolean;
}) {
  const [sortBy, setSortBy] = useState<string | null>(args.sortBy);
  const [sortDir, setSortDir] = useState<SortDirection>(args.sortDir);
  const [selectedCount, setSelectedCount] = useState(() =>
    resolveInitialSelectedCount(args.allSelected, args.someSelected)
  );

  useEffect(() => {
    setSortBy(args.sortBy);
  }, [args.sortBy]);
  useEffect(() => {
    setSortDir(args.sortDir);
  }, [args.sortDir]);
  useEffect(() => {
    setSelectedCount(
      resolveInitialSelectedCount(args.allSelected, args.someSelected)
    );
  }, [args.allSelected, args.someSelected]);

  const columns = overflowing
    ? [
        { id: "status", label: OVERFLOWING_LABEL, sortable: true },
        ...COLUMNS.slice(1),
      ]
    : [...COLUMNS];

  return (
    <main className="min-h-screen bg-background p-8">
      {/* biome-ignore lint/a11y/useSemanticElements: a CSS-grid table cannot be a real <table>; role="grid" is the mapping GridTableV2 renders. */}
      <div
        aria-colcount={columns.length + 1}
        aria-label={GRID_LABEL}
        className={
          scrollable
            ? "max-w-md overflow-x-auto rounded-md border"
            : "overflow-hidden rounded-md border"
        }
        role="grid"
      >
        <TableGridHeaderV2
          allSelected={selectedCount === TOTAL_ROWS}
          className={args.className}
          columns={columns}
          gridTemplateColumns={
            args.gridTemplateColumns || GRID_TEMPLATE_COLUMNS
          }
          insideAriaTable={args.insideAriaTable}
          leadingLabel={args.leadingLabel || LEADING_LABEL}
          leadingSortKey={args.leadingSortKey}
          leadingTooltip={args.leadingTooltip}
          onSelectAll={(checked) => setSelectedCount(checked ? TOTAL_ROWS : 0)}
          onSort={(column, direction) => {
            setSortBy(column);
            setSortDir(direction);
          }}
          pinLeadColumn={args.pinLeadColumn}
          showRankSlot={args.showRankSlot}
          showSelectAll={args.showSelectAll}
          someSelected={selectedCount > 0 && selectedCount < TOTAL_ROWS}
          sortBy={sortBy}
          sortDir={sortDir}
        />
      </div>
      {args.showSelectAll ? (
        <div className="mt-4 flex gap-2">
          <button
            className="rounded-md border px-3 py-1.5 text-sm"
            onClick={() => setSelectedCount(1)}
            type="button"
          >
            {SOME_LABEL}
          </button>
          <button
            className="rounded-md border px-3 py-1.5 text-sm"
            onClick={() => setSelectedCount(TOTAL_ROWS)}
            type="button"
          >
            {ALL_LABEL}
          </button>
        </div>
      ) : null}
    </main>
  );
}

const TOTAL_ROWS = 3;
