import { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import type { Meta, StoryObj } from "@storybook/react";
import { TimelinePeakBucketFact } from "./timeline-peak-bucket-fact";

const meta = {
  title: "Composites/Artifacts/Timeline Peak Bucket Fact",
  tags: ["stable"],
  component: TimelinePeakBucketFact,
  args: {
    costUsd: 4.37,
    explainsFullSession: true,
    scale: TimelineScale.FifteenMinutes,
  },
  argTypes: {
    costUsd: { control: { type: "number", min: 0, step: 0.01 } },
    explainsFullSession: { control: "boolean" },
    scale: { control: "inline-radio", options: ["5m", "15m", "1h", "12h"] },
  },
  decorators: [
    (Story) => (
      <div className="text-muted-foreground text-xs">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TimelinePeakBucketFact>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Unavailable: Story = {
  args: { costUsd: null },
};

export const WithoutExplanation: Story = {
  args: { explainsFullSession: false, scale: TimelineScale.OneHour },
};
