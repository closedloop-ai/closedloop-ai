import { TimelineStackGrouping } from "@repo/app/agents/lib/session-timeline-stacks";
import {
  TIMELINE_VISIBLE_COLUMNS,
  TimelineScale,
} from "@repo/app/shared/lib/timeline-column-clock";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import {
  SessionTimelineControls,
  SessionTimelineScrubber,
} from "./session-timeline-controls";

const meta: Meta<typeof SessionTimelineControls> = {
  component: SessionTimelineControls,
  parameters: { layout: "padded" },
  title: "Composites v1.0/Agents/Detail/Session Timeline Controls",
  tags: ["deprecated"],
};

export default meta;

type Story = StoryObj<typeof SessionTimelineControls>;

export const Default: Story = {
  render: () => <LiveControls />,
};

export const CoarsestScale: Story = {
  render: () => <LiveControls initialScale={TimelineScale.TwelveHours} />,
};

export const GroupedByModel: Story = {
  render: () => <LiveControls initialGrouping={TimelineStackGrouping.Model} />,
};

export const InterpolatedScale: Story = {
  render: () => <LiveControls subColumnSource />,
};

export const ScrubberAtStart: Story = {
  render: () => <LiveScrubber />,
};

export const ScrubberAtEnd: Story = {
  render: () => <LiveScrubber initialPosition={LONG_SESSION_COLUMNS - 1} />,
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => (
    <div className="w-[340px]">
      <LiveControls />
    </div>
  ),
};

const LONG_SESSION_COLUMNS = TIMELINE_VISIBLE_COLUMNS + 16;

function LiveControls({
  initialGrouping = TimelineStackGrouping.TokenType,
  initialScale = TimelineScale.FiveMinutes,
  subColumnSource = false,
}: {
  initialGrouping?: TimelineStackGrouping;
  initialScale?: TimelineScale;
  subColumnSource?: boolean;
}) {
  const [scale, setScale] = useState<TimelineScale>(initialScale);
  const [grouping, setGrouping] =
    useState<TimelineStackGrouping>(initialGrouping);
  return (
    <SessionTimelineControls
      grouping={grouping}
      onGroupingChange={setGrouping}
      onScaleChange={setScale}
      scale={scale}
      subColumnSource={subColumnSource}
    />
  );
}

function LiveScrubber({ initialPosition = 0 }: { initialPosition?: number }) {
  const [position, setPosition] = useState(initialPosition);
  return (
    <SessionTimelineScrubber
      onPositionChange={setPosition}
      position={Math.min(position, LONG_SESSION_COLUMNS - 1)}
      totalColumns={LONG_SESSION_COLUMNS}
    />
  );
}
