import { Button } from "@repo/design-system/components/ui/button";
import { GridTableToolbar } from "@repo/design-system/components/ui/grid-table-toolbar";
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import { ListSurfaceDemo } from "./grid-table-toolbar-demo/list-surface-demo";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Grid Table Toolbar",
  component: GridTableToolbar,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableToolbar>;

// No controls: these stories compose fixed control slots to show their layout contract.

export default meta;

type Story = StoryObj;

const REPOSITORY_OPTION_PATTERN = /Repository/;

const GROUPED_BY_STATUS: TableGroupingState = {
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
  secondary: {
    fieldId: null,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

const GROUPED_BY_STATUS_THEN_OWNER: TableGroupingState = {
  primary: GROUPED_BY_STATUS.primary,
  secondary: {
    fieldId: "owner",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

export const Default: Story = {
  render: () => <ListSurfaceDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("button", { name: "Sort" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Group" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Options" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Views" })).toBeVisible();
    await expect(canvas.getByLabelText("Go to next page")).toBeVisible();
  },
};

export const GroupedByStatus: Story = {
  render: () => <ListSurfaceDemo initialGrouping={GROUPED_BY_STATUS} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("button", { name: "Groups: 1" })
    ).toBeVisible();
    await expect(canvas.getAllByRole("rowgroup").length).toBeGreaterThan(1);
    await expect(canvas.queryByLabelText("Go to next page")).toBeNull();
  },
};

export const GroupedTwoLevels: Story = {
  render: () => (
    <ListSurfaceDemo initialGrouping={GROUPED_BY_STATUS_THEN_OWNER} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("button", { name: "Groups: 2" })
    ).toBeVisible();
  },
};

export const WithActiveFilters: Story = {
  render: () => <ListSurfaceDemo initialStatuses={["Active"]} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("Status: Active")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Remove Status: Active filter" })
    ).toBeVisible();
    await expect(canvas.getByLabelText("Go to next page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  },
};

export const HidingAColumnDropsItsTrack: Story = {
  render: () => <ListSurfaceDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvasElement.querySelector('[data-column-id="repository"]')
    ).not.toBeNull();

    await userEvent.click(canvas.getByRole("button", { name: "Options" }));
    const repositorySwitch = await within(globalThis.document.body).findByRole(
      "menuitem",
      { name: REPOSITORY_OPTION_PATTERN }
    );
    await userEvent.click(repositorySwitch);

    await expect(
      canvasElement.querySelector('[data-column-id="repository"]')
    ).toBeNull();
  },
};

export const SortingFromTheToolbar: Story = {
  render: () => <ListSurfaceDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("button", { name: "Sort" })).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Sort" }));
    const costItem = await within(globalThis.document.body).findByRole(
      "menuitem",
      { name: "Cost" }
    );
    await userEvent.click(costItem);

    const sortTrigger = canvas.getByRole("button", { name: "Sorted by Cost" });
    await expect(sortTrigger).toBeVisible();
    await expect(within(sortTrigger).getByText("1")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Clear sort" })
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Clear sort" }));
    await expect(canvas.getByRole("button", { name: "Sort" })).toBeVisible();
  },
};

export const CompactWidth: Story = {
  globals: { viewport: { value: "mobile1" } },
  render: () => <ListSurfaceDemo />,
};

export const MeasuredCompactSlot: Story = {
  render: () => <MeasuredToolbar mode="compact" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "View" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Options" })).toBeNull();
  },
};

export const MeasuredExpandedSlot: Story = {
  globals: { viewport: { value: "mobile1" } },
  render: () => <MeasuredToolbar mode="expanded" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Options" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "View" })).toBeNull();
  },
};

function MeasuredToolbar({ mode }: { mode: "compact" | "expanded" }) {
  return (
    <GridTableToolbar
      compact={<Button variant="outline">View</Button>}
      expanded={<Button variant="outline">Options</Button>}
      leading={<Button variant="outline">Filter</Button>}
      mode={mode}
    />
  );
}
