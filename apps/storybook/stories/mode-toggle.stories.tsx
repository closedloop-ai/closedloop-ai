import { ModeToggle } from "@repo/design-system/components/ui/mode-toggle";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Composites v1.0/Navigation/Mode Toggle",
  component: ModeToggle,
  tags: ["deprecated", "autodocs"],
  parameters: {
    themeInteractive: true,
  },
} satisfies Meta<typeof ModeToggle>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
