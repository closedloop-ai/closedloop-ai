import { GridTableV2LeadingRail } from "@repo/design-system/components/ui/grid-table-v2-leading-rail";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import type { Meta, StoryObj } from "@storybook/react";
import { expect } from "storybook/test";
import {
  LeadingRailDemo,
  type LeadingRailDemoProps,
} from "./support/grid-table-v2-leading-rail-demo";

const meta = {
  title: "Primitives/Data Display/Tables/Grid Table V2 Leading Rail",
  component: GridTableV2LeadingRail,
  tags: ["stable", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableV2LeadingRail>;

export default meta;

type Story = StoryObj<LeadingRailDemoProps>;

const ARG_TYPES = { showHandle: { control: "boolean" } } as const;

function firstRow(canvasElement: HTMLElement): HTMLElement {
  return canvasElement.querySelector<HTMLElement>(
    '[data-grid-row-id="artifact-1"]'
  ) as HTMLElement;
}

export const Default: Story = {
  args: { showHandle: false },
  argTypes: ARG_TYPES,
  render: (args) => <LeadingRailDemo {...args} />,
  play: async ({ canvasElement }) => {
    const row = firstRow(canvasElement);
    await expect(row.style.gridTemplateColumns).toMatch(
      new RegExp(`^${GRID_TABLE_V2_FAVORITE_TRACK} `)
    );
    await expect(row.querySelector('[role="checkbox"]')).toBeNull();
    await expect(row.querySelector("[data-grid-row-drag-handle]")).toBeNull();
  },
};

export const WithDragHandle: Story = {
  args: { showHandle: true },
  argTypes: ARG_TYPES,
  render: (args) => <LeadingRailDemo {...args} />,
  play: async ({ canvasElement }) => {
    const row = firstRow(canvasElement);
    const handle = row.querySelector("[data-grid-row-drag-handle]");
    const star = row.querySelector('[aria-label$="to favorites"]');
    const lead = row.querySelector("[data-grid-lead-cell]");
    await expect(row.style.gridTemplateColumns).toMatch(
      new RegExp(`^${GRID_TABLE_V2_FAVORITE_TRACK} `)
    );
    await expect(
      Array.from(
        row.querySelectorAll(
          '[data-grid-row-drag-handle], [aria-label$="to favorites"], [data-grid-lead-cell]'
        )
      )
    ).toEqual([handle, star, lead]);
  },
};
