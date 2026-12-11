import {
  type DotColor,
  getDotShapeClassName,
} from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { EventDotTooltip } from "./session-timeline-strip-parts";
import { getTooltipAnchor, type TooltipAnchor } from "./viewport-tooltip";

const meta = {
  title: "Composites v1.0/Agents/Detail/Session Timeline Strip Parts",
  tags: ["deprecated"],
  component: EventDotTooltip,
  parameters: { layout: "fullscreen" },
  argTypes: {
    color: {
      control: { type: "inline-radio" },
      options: ["b", "g", "r"],
      labels: {
        b: "b — human steering",
        g: "g — commits & PRs",
        r: "r — failures & limits",
      },
    },
  },
} satisfies Meta<typeof EventDotTooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

const UNMEASURED_ANCHOR: TooltipAnchor = {
  bottom: 0,
  height: 0,
  left: 0,
  right: 0,
  top: 0,
  width: 0,
};

export const SingleEvent: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    color: "b",
    events: [
      dotEvent("prompt", "Try the desktop adapter instead", "9:05 AM", 412),
    ],
  },
  render: (args) => (
    <EventDotStage
      {...args}
      caption="One event: the head names the lane, and there is no count line — 'N events' appears only past one, so a card that always printed it would read '1 events'."
    />
  ),
};

export const MultipleEvents: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    color: "r",
    events: [
      dotEvent("fail", "CI failed — flaky seed", "9:12 AM", 501),
      dotEvent("limit", "Throttled for 5m", "9:14 AM", 508),
      dotEvent("fail", "Retry failed — same seed", "9:19 AM", 530),
      dotEvent("limit", "Throttled for 5m", "9:21 AM", 537),
    ],
  },
  render: (args) => (
    <EventDotStage
      {...args}
      caption="Four events behind one dot, which is ordinary at a coarse scale: the rail draws one dot per lane per column however many events fell in it. The count line is what tells the reader that."
    />
  ),
};

export const LongMixedList: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    color: "g",
    events: [
      dotEvent(
        "commit",
        "refactor(sessions): move the timeline strip's presentational parts into a sibling module so the grandfathered detail view keeps shrinking",
        "9:31 AM",
        604
      ),
      dotEvent(
        "pr",
        "ISS-5819: give the Session Timeline a clock window and its three controls",
        "9:33 AM",
        611
      ),
      dotEvent("commit", "fix: exact locator", "9:36 AM", 620),
    ],
  },
  render: (args) => (
    <EventDotStage
      {...args}
      caption="Long, mixed-kind labels in one card — a transcript summary is free text and routinely overruns. This is the wrapping/overflow check the markup cannot answer for itself."
    />
  ),
};

function EventDotStage({
  anchor: initialAnchor,
  caption,
  color,
  events,
}: Readonly<{
  anchor: TooltipAnchor;
  caption: ReactNode;
  color: DotColor;
  events: Omit<ActivityMarker, "x">[];
}>) {
  const dotRef = useRef<HTMLDivElement | null>(null);
  const [anchor, setAnchor] = useState<TooltipAnchor>(initialAnchor);

  useLayoutEffect(() => {
    if (dotRef.current) {
      setAnchor(getTooltipAnchor(dotRef.current));
    }
  }, []);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        minHeight: "60vh",
        padding: 24,
      }}
    >
      <p style={{ fontSize: 13, margin: 0, maxWidth: "48rem", opacity: 0.75 }}>
        {caption}
      </p>
      <div
        className={`sd3-dot d-${color} ${getDotShapeClassName(color)}`}
        ref={dotRef}
      />
      <EventDotTooltip anchor={anchor} color={color} events={events} />
    </div>
  );
}

function dotEvent(
  kind: ActivityMarker["kind"],
  label: string,
  t: string,
  row: number
): Omit<ActivityMarker, "x"> {
  return { kind, label, t, tl: row };
}
