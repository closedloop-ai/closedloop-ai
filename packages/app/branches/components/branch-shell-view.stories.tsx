import type { Meta, StoryObj } from "@storybook/react";
import { BranchShellView } from "./branch-shell-view";
import { populatedDetail } from "./branch-story-metric-fixtures";

const meta: Meta<typeof BranchShellView> = {
  title: "Surfaces v1.0/Branches/Branch Shell View",
  tags: ["deprecated"],
  component: BranchShellView,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
  decorators: [
    (Story) => (
      <div className="flex h-screen min-h-0 flex-col bg-background">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof meta>;

const base = {
  backHref: "/branches",
  branchId: "b-1",
  isError: false,
  isLoading: false,
} as const;

export const Populated: Story = {
  args: { ...base, detail: populatedDetail() },
};

export const WithoutMeasuredChanges: Story = {
  args: {
    ...base,
    detail: { ...populatedDetail(), additions: null, deletions: null },
  },
};

export const Loading: Story = {
  args: { ...base, isLoading: true },
};
