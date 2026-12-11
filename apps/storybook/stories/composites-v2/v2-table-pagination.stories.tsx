import {
  NARROW_STORY_VIEWPORT,
  NARROW_STORY_VIEWPORT_ID,
  NARROW_STORY_VIEWPORT_WIDTH,
} from "@repo/app/shared/storybook/narrow-story-viewport";
import { TablePagination } from "@repo/design-system/components/ui/table-pagination-v2";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { PagerLockedOnRequestedPage } from "../support/locked-pager-story-harness";

const meta = {
  title: "Composites/Shared/Artifact List/Table Pagination",
  component: TablePagination,
  tags: ["stable"],
  args: { onPageChange: fn(), page: 0, totalPages: 10 },
  argTypes: {
    disabled: { control: "boolean" },
    page: { control: { type: "number", min: 0 } },
    totalPages: { control: { type: "number", min: 1 } },
  },
  parameters: { layout: "padded" },
} satisfies Meta<typeof TablePagination>;

export default meta;
type Story = StoryObj<typeof meta>;

function pageLabels(canvasElement: HTMLElement): string[] {
  return Array.from(
    canvasElement.querySelectorAll(
      '[data-slot="pagination-link"]:not([aria-label])'
    ),
    (link) => link.textContent ?? ""
  );
}

export const Default: Story = {};

export const LockedOnRequestedPage: Story = {
  // No controls: the harness settles on page 1 and then locks, so a prop set
  parameters: { controls: { disable: true } },
  render: (args) => (
    <PagerLockedOnRequestedPage onPageChange={args.onPageChange} />
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const settledLabels = pageLabels(canvasElement);
    await expect(settledLabels).toEqual(["1", "2", "10"]);

    await userEvent.click(canvas.getByLabelText("Go to next page"));

    await expect(args.onPageChange).toHaveBeenCalledWith(1);
    await expect(pageLabels(canvasElement)).toEqual(settledLabels);
    await expect(
      canvas.getByRole("link", { current: "page" })
    ).toHaveTextContent("2");
    for (const link of canvas.getAllByRole("link")) {
      await expect(link).toHaveAttribute("aria-disabled", "true");
    }
  },
};

export const Narrow: Story = {
  args: { disabled: true, page: 3 },
  globals: { viewport: { value: NARROW_STORY_VIEWPORT_ID } },
  parameters: {
    // No controls: the play measures these fixed args.
    controls: { disable: true },
    viewport: {
      options: { [NARROW_STORY_VIEWPORT_ID]: NARROW_STORY_VIEWPORT },
    },
  },
  tags: ["!test"],
  play: async ({ canvasElement }) => {
    const pageWidth =
      canvasElement.ownerDocument.documentElement.getBoundingClientRect().width;
    await expect(pageWidth).toBeGreaterThan(0);
    await expect(pageWidth).toBeLessThanOrEqual(NARROW_STORY_VIEWPORT_WIDTH);
    const items = Array.from(
      canvasElement.querySelectorAll('[data-slot="pagination-item"]'),
      (item) => Math.round(item.getBoundingClientRect().top)
    );
    await expect(items).toHaveLength(9);
    await expect(new Set(items).size).toBe(1);
  },
};
