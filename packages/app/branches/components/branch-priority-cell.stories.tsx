import { Priority } from "@repo/api/src/types/common";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { BRANCH_SAMPLE_ROWS } from "../lib/branch-sample-data";
import { BranchPriorityCell } from "./branch-priority-cell";

const meta = {
  title: "Primitives v1.0/Data Display/Branch Priority Cell",
  component: BranchPriorityCell,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "padded",
    appCore: {
      apiRoutes: [
        {
          method: "PATCH",
          path: "/branches/*",
          respond: () => ({ id: "artifact-1", priority: Priority.High }),
        },
      ],
    },
  },
  decorators: [inTrack],
  args: {
    item: {
      ...BRANCH_SAMPLE_ROWS[0],
      artifactId: "artifact-1",
      priority: Priority.High,
    },
    readOnly: false,
  },
  argTypes: { readOnly: { control: "boolean" } },
} satisfies Meta<typeof BranchPriorityCell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithValue: Story = {};

export const Unset: Story = {
  args: {
    item: {
      ...BRANCH_SAMPLE_ROWS[0],
      artifactId: "artifact-1",
      priority: null,
    },
  },
};

export const Omitted: Story = {
  args: { item: { ...BRANCH_SAMPLE_ROWS[0], artifactId: "artifact-1" } },
};

export const UnknownMember: Story = {
  args: {
    item: {
      ...BRANCH_SAMPLE_ROWS[0],
      artifactId: "artifact-1",
      priority: "CRITICAL" as Priority,
    },
  },
};

export const ReadOnly: Story = {
  args: { readOnly: true },
};

function inTrack(Story: Parameters<Decorator>[0]) {
  return (
    <div className="w-[120px] border-border border-x border-dashed px-3">
      <Story />
    </div>
  );
}
