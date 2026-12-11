import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ComponentProps } from "react";
import { expect, within } from "storybook/test";
import {
  createAgentSessionDetailFixture,
  emptyAgentsAgentSessionDetailFixture,
  noErrorAgentSessionDetailFixture,
  populatedAgentSessionDetailFixture,
} from "./agent-session-detail-fixtures";
import { ErrorPropagationMap } from "./error-propagation-map";

type ErrorMapArgs = ComponentProps<typeof ErrorPropagationMap>;

const ROSTER_START_MS = Date.parse("2026-06-10T12:00:00.000Z");

const ALL_CLEAR_HEADLINE = "No errors in this session";

const NARROW_COLUMN_PX = 320;

const meta = {
  title: "Composites v1.0/Agents/Detail/Error Propagation Map",
  component: ErrorPropagationMap,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof ErrorPropagationMap>;

export default meta;
type Story = StoryObj<typeof meta>;

export const IsolatedLeafFailure: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    events: populatedAgentSessionDetailFixture.events,
  },
};

export const PropagatedChain: Story = {
  args: propagatedChainRoster(),
};

export const FailedWithoutErrorEvents: Story = {
  args: failedWithoutTelemetryRoster(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText("0 error events total")).toBeVisible();
    expect(canvas.queryByText(ALL_CLEAR_HEADLINE)).not.toBeInTheDocument();
    expect(canvas.getAllByText("failed")).toHaveLength(2);
  },
};

export const NoErrors: Story = {
  args: {
    agents: noErrorAgentSessionDetailFixture.agents,
    events: noErrorAgentSessionDetailFixture.events,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText(ALL_CLEAR_HEADLINE)).toBeVisible();
    expect(
      canvas.getByText("All 3 agents completed without errors.")
    ).toBeVisible();
  },
};

export const UnattributedErrors: Story = {
  args: unattributedErrorsRoster(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText("4 error events total")).toBeVisible();
    expect(canvas.getByText("1 agent encountered errors")).toBeVisible();
    expect(canvas.getByText("3 errors")).toBeVisible();
  },
};

export const OnlyUnattributedErrors: Story = {
  args: orphanTelemetryOnlyRoster(),
};

export const NoAgentData: Story = {
  args: {
    agents: emptyAgentsAgentSessionDetailFixture.agents,
    events: emptyAgentsAgentSessionDetailFixture.events,
  },
};

export const NarrowColumn: Story = {
  args: propagatedChainRoster(),
  decorators: [columnAtWidth(NARROW_COLUMN_PX)],
};

function at(minutes: number): string {
  return new Date(ROSTER_START_MS + minutes * 60_000).toISOString();
}

function rosterArgs(
  agents: SyncedAgentSessionAgent[],
  events: SyncedAgentSessionEvent[]
): ErrorMapArgs {
  const session = createAgentSessionDetailFixture({ agents, events });
  return { agents: session.agents, events: session.events };
}

function errorEvent(
  agentId: string | null,
  index: number,
  summary: string
): SyncedAgentSessionEvent {
  return {
    externalEventId: `error-${index}`,
    agentExternalId: agentId,
    eventType: "tool_error",
    toolName: "vitest",
    summary,
    createdAt: at(index),
  };
}

function propagatedChainRoster(): ErrorMapArgs {
  const agents: SyncedAgentSessionAgent[] = [
    {
      externalAgentId: "chain-root",
      name: "Session orchestrator",
      type: "main",
      status: "failed",
      currentTool: null,
      startedAt: at(0),
      updatedAt: at(20),
      endedAt: at(20),
      parentExternalAgentId: null,
    },
    {
      externalAgentId: "chain-implement",
      name: "Implementation lane",
      type: "subagent",
      subagentType: "implement",
      status: "failed",
      currentTool: null,
      startedAt: at(2),
      updatedAt: at(16),
      endedAt: at(16),
      parentExternalAgentId: "chain-root",
    },
    {
      externalAgentId: "chain-migrate",
      name: "Migration lane",
      type: "subagent",
      subagentType: "database",
      status: "failed",
      currentTool: null,
      startedAt: at(4),
      updatedAt: at(9),
      endedAt: at(9),
      parentExternalAgentId: "chain-implement",
    },
  ];
  const events = [
    errorEvent("chain-migrate", 9, "Migration prefix collided with main."),
    errorEvent(
      "chain-implement",
      16,
      "Service build failed on the missing table."
    ),
    errorEvent(
      "chain-root",
      19,
      "Lane reported failure; aborting the session."
    ),
    errorEvent("chain-root", 20, "Cleanup could not roll the worktree back."),
  ];
  return rosterArgs(agents, events);
}

function failedWithoutTelemetryRoster(): ErrorMapArgs {
  const agents: SyncedAgentSessionAgent[] = [
    {
      externalAgentId: "reaped-root",
      name: "Session orchestrator",
      type: "main",
      status: "completed",
      currentTool: null,
      startedAt: at(0),
      updatedAt: at(12),
      endedAt: at(12),
      parentExternalAgentId: null,
    },
    {
      externalAgentId: "reaped-lane",
      name: "Reaped worker",
      type: "subagent",
      subagentType: "implement",
      status: "failed",
      currentTool: "bash",
      startedAt: at(1),
      updatedAt: at(11),
      endedAt: null,
      parentExternalAgentId: "reaped-root",
    },
  ];
  const events: SyncedAgentSessionEvent[] = [
    {
      externalEventId: "reaped-tool",
      agentExternalId: "reaped-lane",
      eventType: "tool_use",
      toolName: "bash",
      summary: "Started the long-running build.",
      createdAt: at(2),
    },
  ];
  return rosterArgs(agents, events);
}

function unattributedErrorsRoster(): ErrorMapArgs {
  const orphans = [
    errorEvent(
      "agent-never-synced",
      21,
      "Worker exited before its row synced."
    ),
    errorEvent(null, 22, "Harness reported a parse failure with no agent."),
    errorEvent(
      "agent-never-synced",
      23,
      "Retry also failed to attach an agent."
    ),
  ];
  return rosterArgs(populatedAgentSessionDetailFixture.agents, [
    ...populatedAgentSessionDetailFixture.events,
    ...orphans,
  ]);
}

function orphanTelemetryOnlyRoster(): ErrorMapArgs {
  return rosterArgs(
    [],
    [
      errorEvent(null, 3, "Transcript could not be parsed."),
      errorEvent("agent-never-synced", 4, "Gateway dropped the agent row."),
    ]
  );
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
