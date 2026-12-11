import type { Meta, StoryObj } from "@storybook/react";
import {
  renderTraceLinks,
  TraceCommandChip,
  TraceTagChip,
} from "./trace-harness-tags";

const meta = {
  title: "Composites v1.0/Agents/Detail/Trace Harness Tags",
  component: TraceTagChip,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    name: "local-command-stdout",
    inner: "Model set to Opus\nContext window: 1M tokens",
    renderInner: renderTraceLinks,
  },
} satisfies Meta<typeof TraceTagChip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Collapsed: Story = {};

export const UnmappedTagName: Story = {
  args: {
    name: "some-unmapped-wrapper",
    inner: "raw inner text",
  },
};

export const EmptyInner: Story = {
  args: {
    name: "command-args",
    inner: "",
  },
};

export const CommandInvocation: StoryObj = {
  render: () => (
    <TraceCommandChip
      args="--fix packages/app"
      message={null}
      name="/review"
      renderValue={renderTraceLinks}
    />
  ),
};

export const CommandInvocationDetails: StoryObj = {
  render: () => (
    <TraceCommandChip
      args="--fix packages/app"
      message="review the open comments"
      name="/review"
      renderValue={renderTraceLinks}
    />
  ),
  play: ({ canvasElement }) => {
    canvasElement.querySelector<HTMLButtonElement>(".st-tag-head")?.click();
  },
};

export const CommandInvocationWithoutDetails: StoryObj = {
  render: () => (
    <TraceCommandChip
      args={null}
      message="clear"
      name="/clear"
      renderValue={renderTraceLinks}
    />
  ),
};
