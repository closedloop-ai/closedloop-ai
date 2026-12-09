import { GridTableV2Card } from "@repo/design-system/components/ui/grid-table-v2-card";
import {
  GridTableV2CardItem,
  GridTableV2CardList,
} from "@repo/design-system/components/ui/grid-table-v2-card-list";
import {
  TableChoiceCell,
  TablePersonCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import type { GridRenderRow } from "@repo/design-system/lib/grid-table-v2-tree";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import type { Meta, StoryObj } from "@storybook/react";
import { FolderIcon } from "lucide-react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Grid Table V2 Card List",
  tags: ["deprecated"],
  component: GridTableV2CardList,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableV2CardList>;

export default meta;

type Story = StoryObj<typeof meta>;

type StoryRow = { id: string; owner: string; status: string; title: string };

const COLUMNS = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
] as const;

const ROWS: StoryRow[] = [
  { id: "row-1", owner: "Pascoe Birchall", status: "Active", title: "Alpha" },
  { id: "row-2", owner: "Pascoe Birchall", status: "Draft", title: "Bravo" },
  { id: "row-3", owner: "Dana Wu", status: "Active", title: "Charlie" },
];

const ACTIVE_GROUP = "Active";
const DRAFT_GROUP = "Draft";

const ACTIVE_PATTERN = /Active/;
const DRAFT_PATTERN = /Draft/;
const CHILD_TITLE = "Alpha child";
const EMPTY_GROUP = "Archived";
const EMPTY_GROUP_PATTERN = /Archived/;

const OWNERS = [...new Set(ROWS.map((row) => row.owner))];

const OWNER_PATTERNS = OWNERS.map((owner) => new RegExp(owner));

const BASE_COLLAPSED_GROUPS = new Set<string>();

const BASE_ARGS = {
  afterGroupNodes: new Map(),
  afterRowsNode: null,
  collapsedGroups: BASE_COLLAPSED_GROUPS,
  beginSiblingWalk: () => (items: readonly StoryRow[]) =>
    items.map(toRenderRow),
  groupDropHandlers: () => ({}),
  groupIcon: null,
  renderCardItem: () => null,
  showGroupCounts: true,
  ungroupedRows: [],
  toggleGroup: (key: string) => {
    if (BASE_COLLAPSED_GROUPS.has(key)) {
      BASE_COLLAPSED_GROUPS.delete(key);
    } else {
      BASE_COLLAPSED_GROUPS.add(key);
    }
  },
};

export const Ungrouped: Story = {
  args: BASE_ARGS,
  render: () => <CardListStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    for (const row of ROWS) {
      await expect(canvas.getByText(row.title)).toBeInTheDocument();
    }

    await expect(canvas.queryAllByRole("button")).toHaveLength(0);
  },
};

export const Grouped: Story = {
  args: BASE_ARGS,
  render: () => <CardListStory grouped />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const active = canvas.getByRole("button", { name: ACTIVE_PATTERN });
    await expect(active).toHaveAttribute("aria-expanded", "true");

    for (const row of ROWS) {
      await expect(canvas.getByText(row.title)).toBeInTheDocument();
    }

    await userEvent.click(active);

    await expect(
      canvas.getByRole("button", { name: ACTIVE_PATTERN })
    ).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText("Alpha")).toBeNull();
    await expect(canvas.queryByText("Charlie")).toBeNull();

    await expect(
      canvas.getByRole("button", { name: DRAFT_PATTERN })
    ).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText("Bravo")).toBeInTheDocument();

    await expect(
      canvas.getByRole("button", { name: ACTIVE_PATTERN })
    ).toHaveTextContent("2");
  },
};

export const NestedGroupsAndEmptyGroup: Story = {
  args: BASE_ARGS,
  render: () => <CardListStory subgrouped />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    for (const pattern of OWNER_PATTERNS) {
      await expect(
        canvas.getByRole("button", { name: pattern })
      ).toHaveAttribute("aria-expanded", "true");
    }

    await userEvent.click(
      canvas.getByRole("button", { name: OWNER_PATTERNS[0] })
    );
    await expect(
      canvas.getByRole("button", { name: OWNER_PATTERNS[0] })
    ).toHaveAttribute("aria-expanded", "false");
    await expect(
      canvas.getByRole("button", { name: OWNER_PATTERNS[1] })
    ).toHaveAttribute("aria-expanded", "true");

    const emptyBand = canvas.getByRole("button", { name: EMPTY_GROUP_PATTERN });
    await expect(emptyBand).toBeInTheDocument();
    await expect(emptyBand).toHaveTextContent("0");
  },
};

export const NestedRows: Story = {
  args: BASE_ARGS,
  render: () => <CardListStory nested />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.queryAllByRole("row")).toHaveLength(0);

    const disclosure = canvas.getByRole("button", { name: "Expand row" });
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText(CHILD_TITLE)).toBeNull();

    await userEvent.click(disclosure);

    await expect(
      canvas.getByRole("button", { name: "Collapse row" })
    ).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText(CHILD_TITLE)).toBeInTheDocument();
  },
};

function toRenderRow(item: StoryRow): GridRenderRow<StoryRow> {
  return { item, rowId: item.id, tree: null };
}

function renderCard(item: StoryRow) {
  return (
    <GridTableV2Card
      fields={COLUMNS.map((column) => ({
        key: column.id,
        label: column.label,
        value:
          column.id === "owner" ? (
            <TablePersonCell person={{ name: item.owner }} />
          ) : (
            <TableChoiceCell label={item.status} />
          ),
      }))}
      header={<span className="font-medium text-sm">{item.title}</span>}
    />
  );
}

function CardListStory({
  grouped = false,
  nested = false,
  subgrouped = false,
}: {
  grouped?: boolean;
  nested?: boolean;
  subgrouped?: boolean;
}) {
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(
    new Set()
  );
  const [expandedRowIds, setExpandedRowIds] = useState<ReadonlySet<string>>(
    new Set()
  );

  const toggleGroup = (key: string) =>
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });

  const flatGroups = [ACTIVE_GROUP, DRAFT_GROUP].map((status) => ({
    items: ROWS.filter((row) => row.status === status),
    key: status,
    label: status,
  }));

  const nestedGroups = [
    {
      items: ROWS.filter((row) => row.status === ACTIVE_GROUP),
      key: ACTIVE_GROUP,
      label: ACTIVE_GROUP,
      subgroups: [...new Set(ROWS.map((row) => row.owner))].map((owner) => ({
        items: ROWS.filter(
          (row) => row.status === ACTIVE_GROUP && row.owner === owner
        ),
        key: owner,
        label: owner,
      })),
    },
    { items: [], key: EMPTY_GROUP, label: EMPTY_GROUP },
  ];

  let groups: GridTableV2Group<StoryRow>[] | undefined;
  if (subgrouped) {
    groups = nestedGroups;
  } else if (grouped) {
    groups = flatGroups;
  }

  const nestedRows: GridRenderRow<StoryRow>[] = nested
    ? buildNestedRows(expandedRowIds)
    : ROWS.map(toRenderRow);

  return (
    <main className="min-h-screen bg-background p-8">
      <div className="mx-auto max-w-sm">
        <GridTableV2CardList
          afterGroupNodes={new Map()}
          afterRowsNode={null}
          beginSiblingWalk={() => (items) => items.map(toRenderRow)}
          collapsedGroups={collapsedGroups}
          groupDropHandlers={() => ({})}
          groupIcon={
            <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
          }
          groups={groups}
          renderCardItem={(row) => (
            <GridTableV2CardItem
              afterNode={null}
              columns={COLUMNS}
              key={row.rowId}
              onToggleExpanded={(rowId, expanded) =>
                setExpandedRowIds((previous) => {
                  const next = new Set(previous);
                  if (expanded) {
                    next.add(rowId);
                  } else {
                    next.delete(rowId);
                  }
                  return next;
                })
              }
              render={renderCard}
              row={row}
            />
          )}
          showGroupCounts
          toggleGroup={toggleGroup}
          ungroupedRows={nestedRows}
        />
      </div>
    </main>
  );
}

function buildNestedRows(
  expandedRowIds: ReadonlySet<string>
): GridRenderRow<StoryRow>[] {
  const parent = ROWS[0];
  const isExpanded = expandedRowIds.has(parent.id);
  const rows: GridRenderRow<StoryRow>[] = [
    {
      item: parent,
      rowId: parent.id,
      tree: {
        hasChildren: true,
        isExpanded,
        level: 1,
        posInSet: 1,
        setSize: 1,
      },
    },
  ];

  if (isExpanded) {
    rows.push({
      item: { ...parent, id: "row-1-child", title: CHILD_TITLE },
      rowId: "row-1-child",
      tree: {
        hasChildren: false,
        isExpanded: false,
        level: 2,
        posInSet: 1,
        setSize: 1,
      },
    });
  }

  return rows;
}
