import type { Meta, StoryObj } from "@storybook/react";
import { MyTasksLoadFailedState } from "./my-tasks-load-failed-state";

const meta = {
  title: "Composites v1.0/My Tasks/My Tasks Load Failed State",
  component: MyTasksLoadFailedState,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="flex min-h-80 w-full flex-col border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof MyTasksLoadFailedState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { onRetry: () => undefined },
};
