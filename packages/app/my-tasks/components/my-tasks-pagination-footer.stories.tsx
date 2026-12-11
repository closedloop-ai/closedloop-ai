import type { Meta, StoryObj } from "@storybook/react";
import {
  MyTasksPagedUnit,
  resolveMyTasksRangeReadout,
  resolveMyTasksTruncation,
} from "../lib/my-tasks-range-readout";
import { MyTasksPaginationFooter } from "./my-tasks-pagination-footer";

const COMPLETE_TOTAL = resolveMyTasksRangeReadout({
  from: 1,
  isTotalPartial: false,
  to: 50,
  total: 137,
  unit: MyTasksPagedUnit.Tasks,
});

const BOUNDED_READ = resolveMyTasksTruncation(500, 620);
const PARTIAL_TOTAL = resolveMyTasksRangeReadout({
  from: 1,
  isTotalPartial: BOUNDED_READ.isTotalPartial,
  to: 50,
  total: 550,
  unit: MyTasksPagedUnit.TopLevelTasks,
});

const meta = {
  title: "Composites v1.0/My Tasks/My Tasks Pagination Footer",
  component: MyTasksPaginationFooter,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    onPageChange: () => undefined,
    page: 0,
    readout: COMPLETE_TOTAL,
    totalPages: 3,
    truncationNote: null,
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

export const SinglePage: Story = {
  args: {
    readout: resolveMyTasksRangeReadout({
      from: 1,
      isTotalPartial: false,
      to: 12,
      total: 12,
      unit: MyTasksPagedUnit.Tasks,
    }),
    totalPages: 1,
  },
};

export const MultiPage: Story = {};

export const MiddlePage: Story = {
  args: {
    page: 4,
    readout: resolveMyTasksRangeReadout({
      from: 201,
      isTotalPartial: false,
      to: 250,
      total: 1233,
      unit: MyTasksPagedUnit.Tasks,
    }),
    totalPages: 25,
  },
};

export const TruncatedTotal: Story = {
  args: {
    readout: PARTIAL_TOTAL,
    truncationNote: BOUNDED_READ.note,
  },
};

export const NarrowColumn: Story = {
  args: {
    readout: PARTIAL_TOTAL,
    truncationNote: BOUNDED_READ.note,
  },
  decorators: [
    (Story) => (
      <div className="flex w-72 flex-col border">
        <Story />
      </div>
    ),
  ],
};
