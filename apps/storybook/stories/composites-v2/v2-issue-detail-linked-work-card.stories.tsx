import {
  LINKED_WORK_FIELD_SOURCES,
  LinkedWorkCard,
} from "@repo/app/issues/components/linked-work/linked-work-card";
import {
  BRANCH_CLOSED,
  BRANCH_IN_PROGRESS,
  BRANCH_IN_REVIEW,
  BRANCH_MERGED,
  BRANCH_ON_SUB_ISSUE,
  BRANCH_UNCONFIRMED,
} from "@repo/app/issues/components/linked-work/linked-work-card.fixtures";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/Linked Work Card",
  component: LinkedWorkCard,
  tags: ["preview"],
  parameters: { layout: "padded" },
  args: {
    branches: [BRANCH_IN_REVIEW],
    showSources: false,
  },
  argTypes: {
    branches: {
      control: "select",
      options: [
        "In review",
        "In progress",
        "Merged",
        "Closed without merge",
        "Unconfirmed",
        "Several branches",
        "No branch yet",
      ],
      mapping: {
        "In review": [BRANCH_IN_REVIEW],
        "In progress": [BRANCH_IN_PROGRESS],
        Merged: [BRANCH_MERGED],
        "Closed without merge": [BRANCH_CLOSED],
        Unconfirmed: [BRANCH_UNCONFIRMED],
        "Several branches": [
          BRANCH_IN_REVIEW,
          BRANCH_ON_SUB_ISSUE,
          BRANCH_CLOSED,
        ],
        "No branch yet": [],
      },
      table: { category: "State" },
    },
    showSources: { control: "boolean", table: { category: "Annotations" } },
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof LinkedWorkCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("In review")).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: BRANCH_IN_REVIEW.name })
    ).toBeVisible();
    await expect(canvas.queryByText("Data pending")).toBeNull();
  },
};

export const DataSources: Story = {
  args: {
    branches: [BRANCH_IN_REVIEW, BRANCH_ON_SUB_ISSUE],
    showSources: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByText(LINKED_WORK_FIELD_SOURCES.checks)[0]
    ).toBeVisible();
  },
};

export const InProgress: Story = {
  args: { branches: [BRANCH_IN_PROGRESS] },
};

export const Merged: Story = {
  args: { branches: [BRANCH_MERGED] },
};

export const ClosedWithoutMerge: Story = {
  args: { branches: [BRANCH_CLOSED] },
};

export const Unconfirmed: Story = {
  args: { branches: [BRANCH_UNCONFIRMED] },
};

export const MultipleBranches: Story = {
  args: { branches: [BRANCH_IN_REVIEW, BRANCH_ON_SUB_ISSUE, BRANCH_CLOSED] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      within(canvas.getByRole("list", { name: "Branches" })).getAllByRole(
        "article"
      )
    ).toHaveLength(3);
  },
};

export const NoBranchYet: Story = {
  args: { branches: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No branch yet")).toBeVisible();
  },
};

export const Dark: Story = {
  args: { branches: [BRANCH_IN_REVIEW, BRANCH_ON_SUB_ISSUE] },
  globals: { theme: "dark" },
};
