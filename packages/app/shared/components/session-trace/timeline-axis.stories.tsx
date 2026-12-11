import type { SessionSpan } from "@repo/api/src/types/agent-session";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { SessionTimelineAxis } from "./timeline-axis";

function makeSpan(overrides: Partial<SessionSpan> = {}): SessionSpan {
  return {
    first: "10:00",
    last: "14:54",
    ...overrides,
  };
}

function TimelineAxisFrame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="sd3-actbar" style={{ maxWidth: 640 }}>
      <div className="sd3-act-head">
        <span className="sd3-act-title">Session Timeline</span>
      </div>
      {children}
    </div>
  );
}

const meta = {
  title: "Composites v1.0/Agents/Detail/Session Timeline Axis",
  component: SessionTimelineAxis,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <TimelineAxisFrame>
        <Story />
      </TimelineAxisFrame>
    ),
  ],
} satisfies Meta<typeof SessionTimelineAxis>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    axisDurationLabel: "4h 54m",
    span: makeSpan(),
  },
};

export const ShortSpan: Story = {
  args: {
    axisDurationLabel: "5m 5s",
    span: makeSpan({ first: "12:00", last: "12:05" }),
  },
};

export const CrowdedTicks: Story = {
  args: {
    axisDurationLabel: "93h 42m",
    span: makeSpan({
      first: "Jun 10, 2026, 10:00:00",
      last: "Jun 14, 2026, 07:42:00",
    }),
  },
};

export const MissingEndTick: Story = {
  args: {
    axisDurationLabel: "1h 0m",
    span: makeSpan({ last: "" }),
  },
};
