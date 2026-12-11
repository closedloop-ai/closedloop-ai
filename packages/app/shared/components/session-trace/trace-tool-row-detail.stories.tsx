import type { ToolItem } from "@repo/api/src/types/agent-session-tool-call";
import type { Meta, StoryObj } from "@storybook/react";
import { SessionTraceToolRowDetail } from "./trace-tool-row-detail";

function buildTool(overrides: Partial<ToolItem> = {}): ToolItem {
  return {
    label: "Bash",
    detail: "pnpm turbo typecheck",
    err: false,
    ...overrides,
  };
}

const meta = {
  title: "Composites v1.0/Agents/Detail/Session Trace Tool Row Detail",
  component: SessionTraceToolRowDetail,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    tool: buildTool({
      input: "pnpm turbo typecheck --filter=api...",
      output: "Tasks:    39 successful, 39 total\nCached:    38 cached",
      durationMs: 4200,
      status: "exit 0",
    }),
  },
} satisfies Meta<typeof SessionTraceToolRowDetail>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Full: Story = {};

export const CommandOnly: Story = {
  args: { tool: buildTool({ input: "git status --porcelain" }) },
};

export const OutputOnly: Story = {
  args: {
    tool: buildTool({ output: "3 files changed, 47 insertions(+)" }),
  },
};

export const Truncated: Story = {
  args: {
    tool: buildTool({
      input: "rg --json 'lastAgentSessionSyncAttemptAt' packages apps",
      inputTruncated: true,
      output: "packages/api/src/types/agent-session.ts:855:  lastAgent",
      outputTruncated: true,
      detailState: "truncated",
    }),
  },
};

export const Redacted: Story = {
  args: { tool: buildTool({ detailState: "redacted" }) },
};

export const Unavailable: Story = {
  args: { tool: buildTool({ detailState: "unavailable" }) },
};

export const Malformed: Story = {
  args: { tool: buildTool({ detailState: "malformed" }) },
};

export const AvailableButEmptyFallback: Story = {
  args: { tool: buildTool({ detailState: "available" }) },
};
