import {
  Progress,
  ProgressTone,
} from "@repo/design-system/components/ui/progress";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Primitives v1.0/Feedback & Status/Progress",
  component: Progress,
  tags: ["deprecated", "autodocs"],
  argTypes: {},
  args: {
    value: 30,
    max: 100,
  },
} satisfies Meta<typeof Progress>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Indeterminate: Story = {
  args: {
    value: null,
  },
};

export const Paused: Story = {
  args: {
    value: null,
    paused: true,
  },
};

export const SuccessTone: Story = {
  args: {
    value: 100,
    tone: ProgressTone.Success,
  },
};

export const NeutralTone: Story = {
  args: {
    value: 30,
    tone: ProgressTone.Neutral,
  },
};

export const WarningTonePaused: Story = {
  args: {
    value: null,
    paused: true,
    tone: ProgressTone.Warning,
  },
};

export const DestructiveTone: Story = {
  args: {
    value: 95,
    tone: ProgressTone.Destructive,
  },
};

export const Completed: Story = {
  args: {
    value: 100,
  },
};
