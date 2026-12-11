import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import {
  MyTasksPagedUnit,
  resolveMyTasksRangeReadout,
} from "../lib/my-tasks-range-readout";
import { MyTasksPaginationFooter } from "./my-tasks-pagination-footer";

const SETTLED_READOUT = resolveMyTasksRangeReadout({
  from: 51,
  isTotalPartial: false,
  to: 100,
  total: 279,
  unit: MyTasksPagedUnit.Tasks,
});

const meta = {
  title: "Composites/Labs/My Tasks/My Tasks Pagination Footer",
  component: MyTasksPaginationFooter,
  tags: ["preview"],
  parameters: { layout: "padded" },
  args: {
    disabled: true,
    onPageChange: fn(),
    page: 1,
    readout: SETTLED_READOUT,
    totalPages: 6,
    truncationNote: null,
  },
  argTypes: {
    disabled: { control: "boolean" },
    page: { control: { type: "number", min: 0 } },
    totalPages: { control: { type: "number", min: 1 } },
  },
  decorators: [
    (Story) => (
      <div className="flex w-full flex-col border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof MyTasksPaginationFooter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Locked: Story = {
  tags: ["!test"],
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const next = canvas.getByLabelText("Go to next page");
    await expect(next).toHaveAttribute("aria-disabled", "true");
    await expect(canvas.getByLabelText("Go to previous page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    const readout = canvas.getByText(SETTLED_READOUT);
    await expect(readout).not.toBeVisible();
    await expect(canvas.getByRole("status")).toContainElement(readout);
    const text = document.createRange();
    text.selectNodeContents(readout);
    const textWidth = text.getBoundingClientRect().width;
    const box = readout.parentElement;
    const leftGroup = box?.parentElement?.parentElement;
    await expect(textWidth).toBeGreaterThan(0);
    await expect(
      Math.abs((box?.getBoundingClientRect().width ?? 0) - textWidth)
    ).toBeLessThanOrEqual(1);
    await expect(
      leftGroup?.getBoundingClientRect().width ?? 0
    ).toBeGreaterThanOrEqual(textWidth);
    next.click();
    await expect(args.onPageChange).not.toHaveBeenCalled();
  },
};
