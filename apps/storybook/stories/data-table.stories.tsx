import { Button } from "@repo/design-system/components/ui/button";
import {
  type Column,
  DataTable,
  type FilterOption,
  type SortOption,
} from "@repo/design-system/components/ui/data-table";
import {
  TableChoiceCell,
  TableDateCell,
  TablePersonCell,
  TableTextCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import {
  type MockProjectRow,
  mockProjectRows,
} from "@repo/design-system/storybook/mock-data";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { action } from "storybook/actions";
import { expect, screen, userEvent, within } from "storybook/test";

const NEXT_PAGE_LABEL = "Go to next page";
const PREVIOUS_PAGE_LABEL = "Go to previous page";
const PAGE_SIZE_LABEL = "Rows per page";

const columns: Column<MockProjectRow>[] = [
  {
    key: "name",
    header: "Project",
    sortable: true,
    render: (item) => <TableTextCell value={item.name} />,
  },
  {
    key: "owner",
    header: "Owner",
    sortable: true,
    render: (item) => <TablePersonCell person={{ name: item.owner }} />,
  },
  {
    key: "status",
    header: "Status",
    sortable: true,
    render: (item) => <TableChoiceCell label={item.status} />,
  },
  {
    key: "updatedAt",
    header: "Updated",
    sortable: true,
    render: (item) => <TableDateCell value={item.updatedAt} />,
  },
];

type ProjectDataTableProps = {
  data: MockProjectRow[];
  columns: Column<MockProjectRow>[];
  searchPlaceholder?: string;
  searchKey?: keyof MockProjectRow;
  sortOptions?: SortOption[];
  filterOptions?: FilterOption[];
  filterKey?: keyof MockProjectRow;
  onRowClick?: (item: MockProjectRow) => void;
  rowHref?: (item: MockProjectRow) => string | undefined;
  renderRowActions?: (item: MockProjectRow) => ReactNode;
  pageSize?: number;
  pageSizeOptions?: number[];
  onPageSizeChange?: (pageSize: number) => void;
  emptyMessage?: string;
};

const ProjectDataTable = (props: ProjectDataTableProps) => (
  <DataTable<MockProjectRow> {...props} />
);

const meta = {
  title: "Composites v1.0/Data Display/Tables/Data Table",
  component: ProjectDataTable,
  tags: ["deprecated", "autodocs"],
  args: {
    data: mockProjectRows,
    columns,
    searchKey: "name",
    searchPlaceholder: "Search projects...",
    filterKey: "status",
    filterOptions: [
      { label: "Active", value: "Active" },
      { label: "Backlog", value: "Backlog" },
      { label: "Paused", value: "Paused" },
    ],
    sortOptions: [
      { label: "Updated (newest)", value: "updatedAt:desc" },
      { label: "Project name", value: "name:asc" },
    ],
    renderRowActions: (item: MockProjectRow) => (
      <Button
        onClick={() => action("row-action")(item)}
        size="sm"
        variant="ghost"
      >
        Open
      </Button>
    ),
    onRowClick: (item: MockProjectRow) => action("row-click")(item),
  },
  argTypes: {
    searchKey: {
      control: { type: "select" },
      options: ["id", "name", "status", "owner", "updatedAt"],
    },
    filterKey: {
      control: { type: "select" },
      options: ["id", "name", "status", "owner", "updatedAt"],
    },
  },
} satisfies Meta<typeof ProjectDataTable>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(projectNamesInOrder(canvas)).toEqual([
      "Editor refresh",
      "Billing v2",
      "Mobile onboarding",
      "Usage reporting",
      "Compute target audit",
    ]);

    await expect(canvas.queryByLabelText("Sort")).not.toBeInTheDocument();
    await expect(canvas.getByLabelText("Filter")).toBeVisible();

    await expect(canvas.getByText("5 items total")).toBeVisible();
    await expect(
      canvas.queryByLabelText(NEXT_PAGE_LABEL)
    ).not.toBeInTheDocument();

    await userEvent.click(canvas.getByRole("button", { name: "Project" }));
    await expect(projectNamesInOrder(canvas)[0]).toBe("Billing v2");

    await userEvent.click(canvas.getByRole("button", { name: "Project" }));
    await expect(projectNamesInOrder(canvas)[0]).toBe("Usage reporting");
  },
};

export const Paginated: Story = {
  args: {
    pageSize: 2,
    pageSizeOptions: [2, 5],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const nextPage = () => canvas.getByLabelText(NEXT_PAGE_LABEL);
    const previousPage = () => canvas.getByLabelText(PREVIOUS_PAGE_LABEL);

    await expect(canvas.getByText("Page 1 of 3")).toBeVisible();
    await expect(previousPage()).toBeDisabled();
    await expect(nextPage()).toBeEnabled();
    await expect(projectNamesInOrder(canvas)).toHaveLength(2);

    await userEvent.click(nextPage());
    await expect(canvas.getByText("Page 2 of 3")).toBeVisible();
    await expect(previousPage()).toBeEnabled();
    await expect(nextPage()).toBeEnabled();

    await userEvent.click(nextPage());
    await expect(canvas.getByText("Page 3 of 3")).toBeVisible();
    await expect(nextPage()).toBeDisabled();
    await expect(projectNamesInOrder(canvas)).toHaveLength(1);

    await userEvent.click(canvas.getByLabelText(PAGE_SIZE_LABEL));
    await userEvent.click(await screen.findByRole("option", { name: "5" }));

    await expect(projectNamesInOrder(canvas)).toHaveLength(5);
    await expect(
      canvas.queryByLabelText(NEXT_PAGE_LABEL)
    ).not.toBeInTheDocument();
  },
};

export const SingleRow: Story = {
  args: {
    data: mockProjectRows.slice(0, 1),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("1 item total")).toBeVisible();
    await expect(projectNamesInOrder(canvas)).toEqual(["Billing v2"]);
    await expect(
      canvas.queryByLabelText(NEXT_PAGE_LABEL)
    ).not.toBeInTheDocument();
  },
};

export const Empty: Story = {
  args: {
    data: [],
    emptyMessage: "No projects match these filters.",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByText("No projects match these filters.")
    ).toBeVisible();
    await expect(canvas.getByText("0 items total")).toBeVisible();
    await expect(
      canvas.queryByLabelText(NEXT_PAGE_LABEL)
    ).not.toBeInTheDocument();
  },
};

export const SortDropdown: Story = {
  args: {
    columns: columns.map((column) => ({ ...column, sortable: false })),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByLabelText("Sort")).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Project" })
    ).not.toBeInTheDocument();

    await expect(projectNamesInOrder(canvas)[0]).toBe("Editor refresh");
  },
};

function projectNamesInOrder(canvas: ReturnType<typeof within>): string[] {
  const [, ...bodyRows] = canvas.getAllByRole("row");
  return bodyRows.map(
    (row) => within(row).getAllByRole("cell")[0]?.textContent ?? ""
  );
}
