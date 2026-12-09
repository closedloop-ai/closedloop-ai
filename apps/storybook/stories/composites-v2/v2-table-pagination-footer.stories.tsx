import { TablePaginationFooter } from "@repo/design-system/components/ui/table-pagination-footer";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  FooterLockedWithoutReadout,
  MIDDLE_PAGE,
  MIDDLE_PAGE_READOUT,
  PAGE_SIZE,
  SETTLED_READOUT,
  TOTAL_PAGES,
} from "../support/locked-pager-story-harness";

const SM_VIEWPORT_WIDTH = 640;
const SM_VIEWPORT_ID = "640-900";

const meta = {
  title: "Composites/Shared/Artifact List/Table Pagination Footer",
  component: TablePaginationFooter,
  tags: ["stable"],
  args: { onPageChange: fn(), page: 0, totalPages: 10 },
  argTypes: {
    disabled: { control: "boolean" },
    page: { control: { type: "number", min: 0 } },
    readout: { control: "text" },
    totalPages: { control: { type: "number", min: 1 } },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TablePaginationFooter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { readout: SETTLED_READOUT },
};

export const LockedWithoutReadout: Story = {
  // No controls: the harness settles first and then locks, so a prop set from
  parameters: { controls: { disable: true } },
  render: (args) => (
    <FooterLockedWithoutReadout onPageChange={args.onPageChange} />
  ),
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent(SETTLED_READOUT);

    await userEvent.click(canvas.getByLabelText("Go to next page"));

    await expect(args.onPageChange).toHaveBeenCalledWith(1);
    await expect(canvas.getByLabelText("Go to next page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    const kept = canvas.getByText(SETTLED_READOUT);
    await expect(canvas.getByRole("status")).toContainElement(kept);
    await expect(kept).toHaveClass("invisible");
  },
};

export const Wrapped: Story = {
  args: {
    onPageSizeChange: fn(),
    page: MIDDLE_PAGE,
    pageSize: PAGE_SIZE,
    readout: MIDDLE_PAGE_READOUT,
    totalPages: TOTAL_PAGES,
  },
  globals: { viewport: { value: SM_VIEWPORT_ID } },
  parameters: {
    viewport: {
      options: {
        [SM_VIEWPORT_ID]: {
          name: "640 × 900",
          styles: { width: `${SM_VIEWPORT_WIDTH}px`, height: "900px" },
          type: "desktop",
        },
      },
    },
  },
  tags: ["!test"],
  play: async ({ canvasElement }) => {
    const pageWidth =
      canvasElement.ownerDocument.documentElement.getBoundingClientRect().width;
    await expect(pageWidth).toBe(SM_VIEWPORT_WIDTH);
    const canvas = within(canvasElement);
    const pager = canvas.getByRole("navigation", { name: "pagination" });
    const strip = pager.parentElement;
    if (!strip) {
      throw new Error("Expected the footer strip around the pager");
    }
    await expect(pager.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      canvas.getByRole("status").getBoundingClientRect().bottom
    );
    await expect(strip.scrollWidth).toBeLessThanOrEqual(strip.clientWidth);
    const stripBox = strip.getBoundingClientRect();
    for (const name of ["Go to previous page", "Go to next page"]) {
      const box = canvas.getByRole("link", { name }).getBoundingClientRect();
      await expect(box.left).toBeGreaterThanOrEqual(stripBox.left);
      await expect(box.right).toBeLessThanOrEqual(stripBox.right);
    }
  },
};
