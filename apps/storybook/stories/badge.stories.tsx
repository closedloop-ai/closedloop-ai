import { BADGE_VARIANTS, Badge } from "@repo/design-system/components/ui/badge";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Primitives v1.0/Data Display/Badge",
  component: Badge,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    children: {
      control: "text",
    },
    variant: {
      options: BADGE_VARIANTS,
      control: { type: "radio" },
    },
  },
  args: {
    children: "Badge",
  },
  parameters: {
    layout: "centered",
  },
} satisfies Meta<typeof Badge>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    variant: "default",
  },
};

export const Secondary: Story = {
  args: {
    variant: "secondary",
  },
};

export const Destructive: Story = {
  args: {
    variant: "destructive",
  },
};

export const ErrorVariant: Story = {
  args: {
    variant: "error",
  },
};

export const Success: Story = {
  args: {
    variant: "success",
  },
};

export const Warning: Story = {
  args: {
    variant: "warning",
  },
};

export const Info: Story = {
  args: {
    variant: "info",
  },
};

export const Accent: Story = {
  args: {
    variant: "accent",
  },
};

export const Ai: Story = {
  args: {
    variant: "ai",
  },
};

export const Muted: Story = {
  args: {
    variant: "muted",
  },
};

export const Neutral: Story = {
  args: {
    variant: "neutral",
  },
};

export const Outline: Story = {
  args: {
    variant: "outline",
  },
};

export const AllVariants: Story = {
  tags: ["!manifest"],
  parameters: {
    controls: { disable: true },
  },
  render: () => (
    <div className="flex flex-wrap gap-2">
      {BADGE_VARIANTS.map((variant) => (
        <Badge key={variant} variant={variant}>
          {variant}
        </Badge>
      ))}
    </div>
  ),
};
