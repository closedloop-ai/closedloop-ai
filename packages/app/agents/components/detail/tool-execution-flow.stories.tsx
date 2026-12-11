import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ComponentProps } from "react";
import { expect, within } from "storybook/test";
import {
  createAgentSessionDetailFixture,
  noErrorAgentSessionDetailFixture,
  populatedAgentSessionDetailFixture,
} from "./agent-session-detail-fixtures";
import { ToolExecutionFlow } from "./tool-execution-flow";

type ToolFlowArgs = ComponentProps<typeof ToolExecutionFlow>;

const ROSTER_START_MS = Date.parse("2026-06-10T12:00:00.000Z");

const UNATTRIBUTED_LANE = "Unattributed telemetry";

const NARROW_COLUMN_PX = 320;

const meta = {
  title: "Composites v1.0/Agents/Detail/Tool Execution Flow",
  component: ToolExecutionFlow,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof ToolExecutionFlow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SpreadTimeline: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    events: populatedAgentSessionDetailFixture.events,
  },
};

export const SingleInstant: Story = {
  args: singleInstantRoster(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText("4")).toBeVisible();
    expect(canvas.getByText("3")).toBeVisible();
  },
};

export const DenseLane: Story = {
  args: denseLaneRoster(),
};

export const UnattributedLane: Story = {
  args: unattributedLaneRoster(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText(UNATTRIBUTED_LANE)).toBeVisible();
    expect(canvas.getByText("3")).toBeVisible();
    expect(canvas.getByText("2")).toBeVisible();
  },
};

export const UnparseableTimestamps: Story = {
  args: unparseableTimestampRoster(),
};

export const DeepLaneLabels: Story = {
  args: deepLaneRoster(),
};

export const NoToolInvocations: Story = {
  args: {
    agents: noErrorAgentSessionDetailFixture.agents,
    events: noErrorAgentSessionDetailFixture.events.map((event) => ({
      ...event,
      toolName: null,
    })),
  },
};

export const NarrowColumn: Story = {
  args: denseLaneRoster(),
  decorators: [columnAtWidth(NARROW_COLUMN_PX)],
};

function at(minutes: number): string {
  return new Date(ROSTER_START_MS + minutes * 60_000).toISOString();
}

function rosterArgs(
  agents: SyncedAgentSessionAgent[],
  events: SyncedAgentSessionEvent[]
): ToolFlowArgs {
  const session = createAgentSessionDetailFixture({ agents, events });
  return { agents: session.agents, events: session.events };
}

function worker(
  externalAgentId: string,
  name: string,
  parentExternalAgentId: string | null,
  status = "completed"
): SyncedAgentSessionAgent {
  return {
    externalAgentId,
    name,
    type: parentExternalAgentId === null ? "main" : "subagent",
    subagentType: parentExternalAgentId === null ? null : "implement",
    status,
    currentTool: null,
    startedAt: at(0),
    updatedAt: at(30),
    endedAt: at(30),
    parentExternalAgentId,
  };
}

function toolEvent(
  externalEventId: string,
  agentExternalId: string | null,
  toolName: string,
  createdAt: string,
  isError = false
): SyncedAgentSessionEvent {
  return {
    externalEventId,
    agentExternalId,
    eventType: isError ? "tool_error" : "tool_use",
    toolName,
    summary: `${toolName} ran on the worktree.`,
    createdAt,
  };
}

function singleInstantRoster(): ToolFlowArgs {
  const flushedAt = at(6);
  const agents = [
    worker("burst-root", "Session orchestrator", null),
    worker("burst-lane", "Implementation lane", "burst-root"),
  ];
  const rootTools = ["rg", "read", "edit", "bash"].map((toolName, index) =>
    toolEvent(`burst-root-${index}`, "burst-root", toolName, flushedAt)
  );
  const laneTools = ["vitest", "biome", "tsc"].map((toolName, index) =>
    toolEvent(`burst-lane-${index}`, "burst-lane", toolName, flushedAt)
  );
  return rosterArgs(agents, [...rootTools, ...laneTools]);
}

function denseLaneRoster(): ToolFlowArgs {
  const tools = ["rg", "read", "edit", "bash", "vitest"];
  const events = Array.from({ length: 40 }, (_, index) =>
    toolEvent(
      `dense-${index}`,
      "dense-lane",
      tools[index % tools.length],
      at(index * 0.75),
      index % 11 === 3
    )
  );
  return rosterArgs(
    [
      worker("dense-root", "Session orchestrator", null),
      worker("dense-lane", "Implementation lane", "dense-root", "running"),
    ],
    [
      toolEvent("dense-root-0", "dense-root", "task", at(0)),
      toolEvent("dense-root-1", "dense-root", "task", at(30)),
      ...events,
    ]
  );
}

function unattributedLaneRoster(): ToolFlowArgs {
  return rosterArgs(
    [worker("orphan-root", "Session orchestrator", null)],
    [
      toolEvent("orphan-known-0", "orphan-root", "rg", at(0)),
      toolEvent("orphan-known-1", "orphan-root", "edit", at(20)),
      toolEvent("orphan-known-2", "orphan-root", "read", at(26)),
      toolEvent("orphan-0", "agent-never-synced", "bash", at(8)),
      toolEvent("orphan-1", null, "vitest", at(14), true),
    ]
  );
}

function unparseableTimestampRoster(): ToolFlowArgs {
  return rosterArgs(
    [worker("skew-root", "Session orchestrator", null)],
    [
      toolEvent("skew-0", "skew-root", "rg", at(0)),
      toolEvent("skew-1", "skew-root", "bash", "not-a-timestamp"),
      toolEvent("skew-2", "skew-root", "vitest", "0000-00-00T00:00:00Z", true),
      toolEvent("skew-3", "skew-root", "edit", at(30)),
    ]
  );
}

function deepLaneRoster(): ToolFlowArgs {
  const chain = [
    { id: "deep-root", name: "Session orchestrator", parent: null },
    {
      id: "deep-plan",
      name: "Plan writer lane",
      parent: "deep-root",
    },
    {
      id: "deep-implement",
      name: "Implementation worker lane",
      parent: "deep-plan",
    },
    {
      id: "deep-review",
      name: "Rendered-UI verification lane with a long name",
      parent: "deep-implement",
    },
  ];
  const agents = chain.map((entry) =>
    worker(entry.id, entry.name, entry.parent)
  );
  const events = chain.flatMap((entry, depth) =>
    ["rg", "read", "edit"].map((toolName, index) =>
      toolEvent(
        `${entry.id}-${index}`,
        entry.id,
        toolName,
        at(depth * 6 + index * 2)
      )
    )
  );
  return rosterArgs(agents, events);
}

function columnAtWidth(widthPx: number): Decorator {
  return (Story) => (
    <div className="rounded-md border p-3" style={{ width: widthPx }}>
      <Story />
    </div>
  );
}
