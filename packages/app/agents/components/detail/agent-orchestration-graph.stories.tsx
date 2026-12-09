import { AGENT_FAILED_STATUS_PATTERN } from "@repo/api/src/agent-session-status";
import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ComponentProps } from "react";
import { expect, within } from "storybook/test";
import { AgentOrchestrationGraph } from "./agent-orchestration-graph";
import {
  createAgentSessionDetailFixture,
  emptyAgentsAgentSessionDetailFixture,
  populatedAgentSessionDetailFixture,
} from "./agent-session-detail-fixtures";

type GraphArgs = ComponentProps<typeof AgentOrchestrationGraph>;

const ROSTER_START_MS = Date.parse("2026-06-10T12:00:00.000Z");

const FLAT_ROSTER_NOTE =
  "All agents are top-level (no parent/child relationships detected).";

const NARROW_COLUMN_PX = 320;

const meta = {
  title: "Composites v1.0/Agents/Detail/Agent Orchestration Graph",
  component: AgentOrchestrationGraph,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof AgentOrchestrationGraph>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Hierarchy: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    events: populatedAgentSessionDetailFixture.events,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText("2 sub")).toBeVisible();
    expect(canvas.queryByText(FLAT_ROSTER_NOTE)).not.toBeInTheDocument();
  },
};

export const FlatRoster: Story = {
  args: flatRoster(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText(FLAT_ROSTER_NOTE)).toBeVisible();
    expect(canvas.queryByText("2 sub")).not.toBeInTheDocument();
  },
};

export const StatusPalette: Story = {
  args: statusPaletteRoster(),
};

export const DeepChain: Story = {
  args: deepChainRoster(),
};

export const WideFanOut: Story = {
  args: wideFanOutRoster(),
};

export const LongNames: Story = {
  args: longNameRoster(),
};

export const NarrowColumn: Story = {
  args: deepChainRoster(),
  decorators: [columnAtWidth(NARROW_COLUMN_PX)],
};

export const NoAgentData: Story = {
  args: {
    agents: emptyAgentsAgentSessionDetailFixture.agents,
    events: emptyAgentsAgentSessionDetailFixture.events,
  },
};

function at(minutes: number): string {
  return new Date(ROSTER_START_MS + minutes * 60_000).toISOString();
}

function eventsForRoster(
  agents: SyncedAgentSessionAgent[]
): SyncedAgentSessionEvent[] {
  return agents.flatMap((agent, index) => {
    const toolEvent: SyncedAgentSessionEvent = {
      externalEventId: `${agent.externalAgentId}-tool`,
      agentExternalId: agent.externalAgentId,
      eventType: "tool_use",
      toolName: "rg",
      summary: `${agent.name} searched the worktree.`,
      createdAt: at(index),
    };
    if (!AGENT_FAILED_STATUS_PATTERN.test(agent.status)) {
      return [toolEvent];
    }
    const errorEvent: SyncedAgentSessionEvent = {
      externalEventId: `${agent.externalAgentId}-error`,
      agentExternalId: agent.externalAgentId,
      eventType: "tool_error",
      toolName: "vitest",
      summary: `${agent.name} failed a check.`,
      createdAt: at(index + 1),
    };
    return [toolEvent, errorEvent];
  });
}

function rosterArgs(agents: SyncedAgentSessionAgent[]): GraphArgs {
  const session = createAgentSessionDetailFixture({
    agents,
    events: eventsForRoster(agents),
  });
  return { agents: session.agents, events: session.events };
}

function flatRoster(): GraphArgs {
  return rosterArgs(
    populatedAgentSessionDetailFixture.agents.map((agent) => ({
      ...agent,
      parentExternalAgentId: null,
    }))
  );
}

function statusPaletteRoster(): GraphArgs {
  const statuses = [
    { status: "completed", task: "Finished and reported a result." },
    { status: "failed", task: "Threw before it could report." },
    { status: "running", task: "Still working." },
    { status: "awaiting_input", task: "Blocked on a human answer." },
    {
      status: "queued",
      task: "A producer word this build classifies as neither.",
    },
  ];
  return rosterArgs(
    statuses.map(({ status, task }, index) => ({
      externalAgentId: `palette-${status}`,
      name: `${status} worker`,
      type: "subagent",
      subagentType: "worker",
      status,
      task,
      startedAt: at(index),
      updatedAt: at(index + 1),
      endedAt: status === "completed" ? at(index + 2) : null,
      parentExternalAgentId: null,
    }))
  );
}

function deepChainRoster(): GraphArgs {
  const chain: {
    id: string;
    name: string;
    status: string;
    sub: string | null;
  }[] = [
    {
      id: "orchestrator",
      name: "Session orchestrator",
      status: "running",
      sub: null,
    },
    { id: "planner", name: "Plan writer", status: "completed", sub: "plan" },
    {
      id: "implementer",
      name: "Implementation worker",
      status: "completed",
      sub: "implement",
    },
    { id: "reviewer", name: "Review lane", status: "failed", sub: "review" },
    {
      id: "fixer",
      name: "Review fix lane",
      status: "running",
      sub: "implement",
    },
  ];

  const agents: SyncedAgentSessionAgent[] = [];
  let parentId: string | null = null;
  for (const [index, entry] of chain.entries()) {
    agents.push({
      externalAgentId: entry.id,
      name: entry.name,
      type: index === 0 ? "main" : "subagent",
      subagentType: entry.sub,
      status: entry.status,
      task: `Depth ${index} of the delegation chain.`,
      currentTool: entry.status === "running" ? "bash" : null,
      startedAt: at(index * 2),
      updatedAt: at(index * 2 + 1),
      endedAt: entry.status === "running" ? null : at(index * 2 + 2),
      parentExternalAgentId: parentId,
    });
    parentId = entry.id;
  }
  return rosterArgs(agents);
}

function wideFanOutRoster(): GraphArgs {
  const specialities = [
    "schema",
    "api",
    "hooks",
    "table",
    "detail",
    "stories",
    "e2e",
    "docs",
  ];
  const root: SyncedAgentSessionAgent = {
    externalAgentId: "fan-out-root",
    name: "Session orchestrator",
    type: "main",
    status: "running",
    task: "Split the slice across eight lanes.",
    currentTool: "task",
    startedAt: at(0),
    updatedAt: at(1),
    endedAt: null,
    parentExternalAgentId: null,
  };
  const children = specialities.map((speciality, index) => ({
    externalAgentId: `fan-out-${speciality}`,
    name: `${speciality} lane`,
    type: "subagent",
    subagentType: speciality,
    status: index === 5 ? "failed" : "completed",
    task: `Own the ${speciality} half of the change.`,
    currentTool: null,
    startedAt: at(index + 1),
    updatedAt: at(index + 3),
    endedAt: at(index + 3),
    parentExternalAgentId: root.externalAgentId,
  }));
  return rosterArgs([root, ...children]);
}

function longNameRoster(): GraphArgs {
  const root: SyncedAgentSessionAgent = {
    externalAgentId: "long-root",
    name: "Session orchestrator for the shared agent session detail foundation",
    type: "main",
    status: "running",
    task: "Coordinate the whole shared detail foundation across every surface that mounts it.",
    currentTool: "task",
    startedAt: at(0),
    updatedAt: at(1),
    endedAt: null,
    parentExternalAgentId: null,
  };
  const child: SyncedAgentSessionAgent = {
    externalAgentId: "long-child",
    name: "Rendered-UI verification lane with a name long enough to wrap twice in a narrow column",
    type: "subagent",
    subagentType: "storybook-visual-verification",
    status: "failed",
    task: "Capture desktop and mobile screenshots of every state the panel can reach, then reconcile them against the plan.",
    currentTool: null,
    startedAt: at(2),
    updatedAt: at(6),
    endedAt: at(6),
    parentExternalAgentId: root.externalAgentId,
  };
  return rosterArgs([root, child]);
}

function columnAtWidth(widthPx: number): Decorator {
  return (Story) => (
    <div
      className="overflow-hidden rounded-md border p-3"
      style={{ width: widthPx }}
    >
      <Story />
    </div>
  );
}
