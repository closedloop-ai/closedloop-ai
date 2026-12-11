import {
  AriaSort,
  getAriaSort,
  SortableColumnHeader,
} from "@repo/design-system/components/ui/sortable-column-header";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@repo/design-system/components/ui/table";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useMemo, useState } from "react";
import { expect, userEvent, within } from "storybook/test";

type SortColumn = "name" | "updatedAt";

const rows = [
  { name: "Agent monitor extraction", updatedAt: "2026-05-29 09:40" },
  { name: "Storybook backfill", updatedAt: "2026-05-29 11:12" },
];

function SortableColumnHeaderDemo({
  initialSortBy = "name",
  initialSortDir = "desc",
}: {
  initialSortBy?: SortColumn | null;
  initialSortDir?: "asc" | "desc";
}) {
  const [sortBy, setSortBy] = useState<SortColumn | null>(initialSortBy);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(initialSortDir);

  useEffect(() => {
    setSortBy(initialSortBy);
  }, [initialSortBy]);
  useEffect(() => {
    setSortDir(initialSortDir);
  }, [initialSortDir]);

  const sortedRows = useMemo(() => {
    const nextRows = [...rows];

    if (!sortBy) {
      return nextRows;
    }

    nextRows.sort((left, right) => {
      const leftValue = left[sortBy];
      const rightValue = right[sortBy];
      const comparison = leftValue.localeCompare(rightValue);
      return sortDir === "asc" ? comparison : -comparison;
    });

    return nextRows;
  }, [sortBy, sortDir]);

  return (
    <div className="space-y-3">
      <div className="text-muted-foreground text-sm">
        Current sort:{" "}
        <span className="font-medium text-foreground">
          {sortBy ? `${sortBy} (${sortDir})` : "none"}
        </span>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <SortableColumnHeader
              column="name"
              label="Name"
              onSort={(column, direction) => {
                setSortBy(column);
                setSortDir(direction);
              }}
              sortBy={sortBy}
              sortDir={sortDir}
            />
            <SortableColumnHeader
              className="text-right"
              column="updatedAt"
              label="Updated"
              onSort={(column, direction) => {
                setSortBy(column);
                setSortDir(direction);
              }}
              sortBy={sortBy}
              sortDir={sortDir}
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedRows.map((row) => (
            <TableRow key={row.name}>
              <TableCell>{row.name}</TableCell>
              <TableCell className="text-right">{row.updatedAt}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const meta = {
  title: "Primitives v1.0/Data Display/Sortable Column Header",
  component: SortableColumnHeaderDemo,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    initialSortBy: {
      control: "select",
      options: ["none", "name", "updatedAt"],
      mapping: { none: null },
    },
    initialSortDir: {
      control: { type: "inline-radio" },
      options: ["asc", "desc"],
    },
  },
  parameters: {
    layout: "padded",
  },
  render: (args) => (
    <SortableColumnHeaderDemo
      key={remountKey(args.initialSortBy, args.initialSortDir)}
      {...args}
    />
  ),
} satisfies Meta<typeof SortableColumnHeaderDemo>;

export default meta;

type Story = StoryObj<typeof meta>;

function columnHeader(
  canvas: ReturnType<typeof within>,
  name: string
): Element {
  return canvas.getByRole("columnheader", { name: new RegExp(name) });
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(columnHeader(canvas, "Name")).toHaveAttribute(
      "aria-sort",
      getAriaSort(true, "desc")
    );
    await expect(columnHeader(canvas, "Updated")).toHaveAttribute(
      "aria-sort",
      AriaSort.None
    );
  },
};

export const Unsorted: Story = {
  args: {
    initialSortBy: null,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(columnHeader(canvas, "Name")).toHaveAttribute(
      "aria-sort",
      AriaSort.None
    );
    await expect(columnHeader(canvas, "Updated")).toHaveAttribute(
      "aria-sort",
      AriaSort.None
    );
  },
};

export const Ascending: Story = {
  args: {
    initialSortBy: "updatedAt",
    initialSortDir: "asc",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(columnHeader(canvas, "Updated")).toHaveAttribute(
      "aria-sort",
      AriaSort.Ascending
    );
  },
};

export const SortCycle: Story = {
  args: { initialSortBy: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "Name" }));
    await expect(columnHeader(canvas, "Name")).toHaveAttribute(
      "aria-sort",
      AriaSort.Descending
    );

    await userEvent.click(canvas.getByRole("button", { name: "Name" }));
    await expect(columnHeader(canvas, "Name")).toHaveAttribute(
      "aria-sort",
      AriaSort.Ascending
    );

    await userEvent.click(canvas.getByRole("button", { name: "Updated" }));
    await expect(columnHeader(canvas, "Updated")).toHaveAttribute(
      "aria-sort",
      AriaSort.Descending
    );
    await expect(columnHeader(canvas, "Name")).toHaveAttribute(
      "aria-sort",
      AriaSort.None
    );
  },
};
