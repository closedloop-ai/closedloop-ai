import { ListSurface } from "@repo/app/shared/components/list-surface/list-surface";
import type { ListSurfaceCapabilities } from "@repo/app/shared/components/list-surface/list-surface-capabilities";
import {
  GRID_TABLE_METRIC_BAND_TEST_ID,
  GRID_TABLE_PAGINATION_BAND_TEST_ID,
  GRID_TABLE_SCROLL_BAND_TEST_ID,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

const meta = {
  title: "Composites/Shared/Artifact List/List Surface",
  component: ListSurface,
  tags: ["stable", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ListSurface>;

// No controls: capabilities are host-driven slots, fixed per story.

export default meta;

type Story = StoryObj<typeof meta>;

function Slot({ name }: { name: string }) {
  return (
    <div className="px-4 py-3 text-sm" data-capability={name}>
      {name}
    </div>
  );
}

const EVERY_CAPABILITY: ListSurfaceCapabilities = {
  bulk: <Slot name="bulk" />,
  pagination: { footer: <Slot name="pagination" /> },
  summary: <Slot name="summary" />,
  table: <Slot name="rows" />,
  toolbar: <Slot name="toolbar" />,
};

function Frame({ capabilities }: { capabilities: ListSurfaceCapabilities }) {
  return (
    <div className="flex h-[480px] flex-col">
      <ListSurface capabilities={capabilities} />
    </div>
  );
}

export const Default: Story = {
  args: { capabilities: EVERY_CAPABILITY },
  render: () => <Frame capabilities={EVERY_CAPABILITY} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)
    ).toBeInTheDocument();
    await expect(
      canvas.getByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeInTheDocument();
    await expect(
      canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
    ).toHaveTextContent("rows");
  },
};

export const WithoutSummary: Story = {
  args: { capabilities: { ...EVERY_CAPABILITY, summary: undefined } },
  render: () => (
    <Frame capabilities={{ ...EVERY_CAPABILITY, summary: undefined }} />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)
    ).toBeNull();
  },
};

export const WithoutPagination: Story = {
  args: { capabilities: { ...EVERY_CAPABILITY, pagination: undefined } },
  render: () => (
    <Frame capabilities={{ ...EVERY_CAPABILITY, pagination: undefined }} />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeNull();
  },
};

export const WithoutBulk: Story = {
  args: { capabilities: { ...EVERY_CAPABILITY, bulk: undefined } },
  render: () => (
    <Frame capabilities={{ ...EVERY_CAPABILITY, bulk: undefined }} />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-capability="bulk"]')
    ).toBeNull();
  },
};

const BOARD_CAPABILITIES: ListSurfaceCapabilities = {
  ...EVERY_CAPABILITY,
  board: { active: true, content: <Slot name="board" /> },
};

export const BoardActive: Story = {
  args: { capabilities: BOARD_CAPABILITIES },
  render: () => <Frame capabilities={BOARD_CAPABILITIES} />,
  play: async ({ canvasElement }) => {
    const scrollBand = within(canvasElement).getByTestId(
      GRID_TABLE_SCROLL_BAND_TEST_ID
    );
    await expect(scrollBand).toHaveTextContent("board");
    await expect(scrollBand).not.toHaveTextContent("rows");
  },
};
