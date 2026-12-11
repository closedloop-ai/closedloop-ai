import { BADGE_VARIANTS, Badge } from "@repo/design-system/components/ui/badge";
import { ToneLabel } from "@repo/design-system/components/ui/tone-label";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Composites v1.0/Feedback & Status/Tone Label",
  component: ToneLabel,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    children: { control: "text" },
    variant: {
      options: BADGE_VARIANTS,
      control: { type: "radio" },
    },
  },
  args: {
    children: "Manual",
    variant: "accent",
  },
  parameters: {
    layout: "centered",
  },
} satisfies Meta<typeof ToneLabel>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const LabelVsBadge: Story = {
  tags: ["!manifest"],
  parameters: {
    controls: { disable: true },
  },
  render: () => (
    <div className="flex flex-col gap-3">
      {(
        [
          "accent",
          "info",
          "success",
          "warning",
          "muted",
          "error",
          "outline",
          "ai",
          "neutral",
        ] as const
      ).map((variant) => (
        <div className="flex items-center gap-4" key={variant}>
          <ToneLabel variant={variant}>{variant}</ToneLabel>
          <Badge variant={variant}>{variant}</Badge>
        </div>
      ))}
    </div>
  ),
};
