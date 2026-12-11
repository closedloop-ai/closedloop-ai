import type { TurnItem } from "@repo/api/src/types/agent-session";
import type { Meta, StoryObj } from "@storybook/react";
import { type TraceEventGroup, TraceEventRow } from "./trace-event-row";

function eventGroup(
  overrides: Partial<Extract<TurnItem, { type: "event" }>> = {}
): TraceEventGroup {
  return {
    kind: "event",
    row: 12,
    item: {
      type: "event",
      _row: 12,
      t: "2026-08-02T17:04:00.000Z",
      tMs: 0,
      dot: "b",
      text: "Session resumed",
      ...overrides,
    },
  };
}

const meta = {
  title: "Composites v1.0/Agents/Detail/Trace Event Row",
  component: TraceEventRow,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: { group: eventGroup() },
} satisfies Meta<typeof TraceEventRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Separator: Story = {};

export const ClickableSeparator: Story = {
  args: { onJump: () => undefined },
};

export const FoldedChipBlock: Story = {
  args: {
    group: eventGroup({
      text: "<local-command-stdout>Model set to Opus</local-command-stdout>",
    }),
    onJump: () => undefined,
  },
};

export const SuccessDot: Story = {
  args: { group: eventGroup({ dot: "g", text: "Tests passed" }) },
};

export const ErrorDot: Story = {
  args: { group: eventGroup({ dot: "r", text: "Build failed" }) },
};

export const Active: Story = {
  args: { active: true },
};
