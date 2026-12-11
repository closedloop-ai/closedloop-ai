import { AGENT_FAILED_STATUS_PATTERN } from "@repo/api/src/agent-session-status";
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
  populatedAgentSessionDetailFixture,
} from "./agent-session-detail-fixtures";
import { SubagentEffectivenessPanel } from "./subagent-effectiveness-panel";

type PanelArgs = ComponentProps<typeof SubagentEffectivenessPanel>;

const ROSTER_START_MS = Date.parse("2026-06-10T12:00:00.000Z");

const UNAVAILABLE_DURATION = "—";

const NARROW_VIEWPORT_PX = 380;

const meta = {
  title: "Composites v1.0/Agents/Detail/Subagent Effectiveness Panel",
  component: SubagentEffectivenessPanel,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof SubagentEffectivenessPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const MixedRoster: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    events: populatedAgentSessionDetailFixture.events,
  },
};

export const UnavailableVersusZero: Story = {
  args: unavailableVersusZeroRoster(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText(UNAVAILABLE_DURATION)).toBeVisible();
    expect(canvas.getByText("0ms")).toBeVisible();
    expect(canvas.getByText("5.0s")).toBeVisible();
  },
};

export const NoTerminalStatuses: Story = {
  args: inFlightRoster(),
};

export const DeepNesting: Story = {
  args: deepNestingRoster(),
};

export const LargeRoster: Story = {
  args: largeRoster(),
};

export const NarrowViewport: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    events: populatedAgentSessionDetailFixture.events,
  },
  decorators: [viewportAtWidth(NARROW_VIEWPORT_PX)],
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

function rosterArgs(
  agents: SyncedAgentSessionAgent[],
  events: SyncedAgentSessionEvent[]
): PanelArgs {
  const session = createAgentSessionDetailFixture({ agents, events });
  return { agents: session.agents, events: session.events };
}

function eventsFor(
  agentExternalId: string,
  count: number,
  errors: number
): SyncedAgentSessionEvent[] {
  return Array.from({ length: count }, (_, index) => ({
    externalEventId: `${agentExternalId}-event-${index}`,
    agentExternalId,
    eventType: index < errors ? "tool_error" : "tool_use",
    toolName: "bash",
    summary: `${agentExternalId} invoked bash.`,
    createdAt: at(index),
  }));
}

function unavailableVersusZeroRoster(): PanelArgs {
  const agents: SyncedAgentSessionAgent[] = [
    {
      externalAgentId: "measured-root",
      name: "Session orchestrator",
      type: "main",
      status: "completed",
      currentTool: null,
      startedAt: at(0),
      updatedAt: at(20),
      endedAt: at(20),
      parentExternalAgentId: null,
    },
    {
      externalAgentId: "unmeasured-lane",
      name: "Lane with no recorded end",
      type: "subagent",
      subagentType: "implement",
      status: "running",
      currentTool: "bash",
      startedAt: at(1),
      updatedAt: at(4),
      endedAt: null,
      parentExternalAgentId: "measured-root",
    },
    {
      externalAgentId: "instant-lane",
      name: "Lane that ended on its start instant",
      type: "subagent",
      subagentType: "review",
      status: "completed",
      currentTool: null,
      startedAt: at(5),
      updatedAt: at(5),
      endedAt: at(5),
      parentExternalAgentId: "measured-root",
    },
    {
      externalAgentId: "brief-lane",
      name: "Lane that ran five seconds",
      type: "subagent",
      subagentType: "review",
      status: "failed",
      currentTool: null,
      startedAt: at(6),
      updatedAt: at(6),
      endedAt: new Date(ROSTER_START_MS + 6 * 60_000 + 5000).toISOString(),
      parentExternalAgentId: "measured-root",
    },
  ];
  return rosterArgs(agents, [
    ...eventsFor("measured-root", 9, 0),
    ...eventsFor("instant-lane", 1, 0),
    ...eventsFor("brief-lane", 3, 2),
  ]);
}

function inFlightRoster(): PanelArgs {
  const statuses = ["running", "awaiting_input", "queued"];
  const agents = statuses.map((status, index) => ({
    externalAgentId: `live-${status}`,
    name: `${status} lane`,
    type: index === 0 ? "main" : "subagent",
    subagentType: index === 0 ? null : "implement",
    status,
    currentTool: status === "running" ? "bash" : null,
    startedAt: at(index),
    updatedAt: at(index + 2),
    endedAt: null,
    parentExternalAgentId: index === 0 ? null : "live-running",
  }));
  return rosterArgs(
    agents,
    agents.flatMap((agent, index) =>
      eventsFor(agent.externalAgentId, index + 2, 0)
    )
  );
}

function deepNestingRoster(): PanelArgs {
  const names = [
    "Session orchestrator",
    "Plan writer lane",
    "Implementation worker lane",
    "Review lane",
    "Review fix lane",
  ];
  const agents: SyncedAgentSessionAgent[] = [];
  let parentId: string | null = null;
  for (const [index, name] of names.entries()) {
    const externalAgentId = `depth-${index}`;
    agents.push({
      externalAgentId,
      name,
      type: index === 0 ? "main" : "subagent",
      subagentType: index === 0 ? null : "implement",
      status: index === 3 ? "failed" : "completed",
      currentTool: null,
      startedAt: at(index * 2),
      updatedAt: at(index * 2 + 3),
      endedAt: at(index * 2 + 3),
      parentExternalAgentId: parentId,
    });
    parentId = externalAgentId;
  }
  return rosterArgs(
    agents,
    agents.flatMap((agent, index) =>
      eventsFor(agent.externalAgentId, index + 1, index === 3 ? 2 : 0)
    )
  );
}

function largeRoster(): PanelArgs {
  const specialities = [
    "schema",
    "api",
    "hooks",
    "table",
    "detail",
    "stories",
    "e2e",
    "docs",
    "telemetry",
    "migration",
    "flags",
    "cleanup",
  ];
  const root: SyncedAgentSessionAgent = {
    externalAgentId: "large-root",
    name: "Session orchestrator",
    type: "main",
    status: "completed",
    currentTool: null,
    startedAt: at(0),
    updatedAt: at(180),
    endedAt: at(180),
    parentExternalAgentId: null,
  };
  const children = specialities.map((speciality, index) => ({
    externalAgentId: `large-${speciality}`,
    name: `${speciality} lane`,
    type: "subagent",
    subagentType: speciality,
    status: index % 5 === 2 ? "failed" : "completed",
    currentTool: null,
    startedAt: at(index),
    updatedAt: at(index + 12),
    endedAt: at(index + 12),
    parentExternalAgentId: root.externalAgentId,
  }));
  const agents = [root, ...children];
  return rosterArgs(
    agents,
    agents.flatMap((agent, index) =>
      eventsFor(
        agent.externalAgentId,
        index === 0 ? 1284 : (index * 37) % 400,
        AGENT_FAILED_STATUS_PATTERN.test(agent.status) ? index * 3 : 0
      )
    )
  );
}

function viewportAtWidth(widthPx: number): Decorator {
  return (Story) => (
    <div
      className="overflow-hidden rounded-md border p-3"
      style={{ width: widthPx }}
    >
      <Story />
    </div>
  );
}
