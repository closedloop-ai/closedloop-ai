import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ComponentProps } from "react";
import { expect, userEvent, within } from "storybook/test";
import {
  AgentSessionAnalyticsTab,
  AgentSessionDetailAnalyticsTabs,
} from "./agent-session-detail-analytics-tabs";
import {
  createAgentSessionDetailFixture,
  emptyAgentsAgentSessionDetailFixture,
  populatedAgentSessionDetailFixture,
} from "./agent-session-detail-fixtures";

type AnalyticsTabsArgs = ComponentProps<typeof AgentSessionDetailAnalyticsTabs>;

const CARD_TITLE = "Agent Analytics";

const ORCHESTRATION_MARKER = "2 sub";

const ERROR_MAP_MARKER = "1 error event total";

const NARROW_VIEWPORT_PX = 360;

const meta = {
  title: "Composites v1.0/Agents/Detail/Agent Session Detail Analytics Tabs",
  component: AgentSessionDetailAnalyticsTabs,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof AgentSessionDetailAnalyticsTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    events: populatedAgentSessionDetailFixture.events,
  },
};

export const EffectivenessTab: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    defaultTab: AgentSessionAnalyticsTab.Effectiveness,
    events: populatedAgentSessionDetailFixture.events,
  },
};

export const ToolFlowTab: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    defaultTab: AgentSessionAnalyticsTab.ToolFlow,
    events: populatedAgentSessionDetailFixture.events,
  },
};

export const ErrorsTab: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    defaultTab: AgentSessionAnalyticsTab.Errors,
    events: populatedAgentSessionDetailFixture.events,
  },
};

export const TelemetryWithoutAgents: Story = {
  args: telemetryOnlyArgs(),
};

export const HiddenWithoutTelemetry: Story = {
  args: noTelemetryArgs(),
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvas.queryByText(CARD_TITLE)).not.toBeInTheDocument();
    expect(canvas.queryByRole("tab")).not.toBeInTheDocument();
  },
};

export const NarrowViewport: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    events: populatedAgentSessionDetailFixture.events,
  },
  decorators: [viewportAtWidth(NARROW_VIEWPORT_PX)],
};

export const TabSwitching: Story = {
  args: {
    agents: populatedAgentSessionDetailFixture.agents,
    events: populatedAgentSessionDetailFixture.events,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(await canvas.findByText(ORCHESTRATION_MARKER)).toBeVisible();

    await userEvent.click(canvas.getByRole("tab", { name: "Error Map" }));

    expect(await canvas.findByText(ERROR_MAP_MARKER)).toBeVisible();
    expect(canvas.queryByText(ORCHESTRATION_MARKER)).not.toBeInTheDocument();
    expect(canvas.getByRole("tab", { name: "Error Map" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    await userEvent.click(canvas.getByRole("tab", { name: "Orchestration" }));

    expect(await canvas.findByText(ORCHESTRATION_MARKER)).toBeVisible();
    expect(canvas.queryByText(ERROR_MAP_MARKER)).not.toBeInTheDocument();
  },
};

function rosterArgs(
  agents: SyncedAgentSessionAgent[],
  events: SyncedAgentSessionEvent[]
): AnalyticsTabsArgs {
  const session = createAgentSessionDetailFixture({ agents, events });
  return { agents: session.agents, events: session.events };
}

function telemetryOnlyArgs(): AnalyticsTabsArgs {
  return rosterArgs(
    [],
    [
      {
        externalEventId: "unsynced-tool-0",
        agentExternalId: "agent-never-synced",
        eventType: "tool_use",
        toolName: "rg",
        summary: "Searched the worktree before the agent row synced.",
        createdAt: "2026-06-10T12:02:00.000Z",
      },
      {
        externalEventId: "unsynced-tool-1",
        agentExternalId: "agent-never-synced",
        eventType: "tool_error",
        toolName: "vitest",
        summary: "Suite failed while the agent row was still pending.",
        createdAt: "2026-06-10T12:09:00.000Z",
      },
    ]
  );
}

function noTelemetryArgs(): AnalyticsTabsArgs {
  return rosterArgs(emptyAgentsAgentSessionDetailFixture.agents, [
    {
      externalEventId: "lifecycle-start",
      agentExternalId: null,
      eventType: "session_started",
      summary: "Session opened.",
      createdAt: "2026-06-10T12:00:00.000Z",
    },
    {
      externalEventId: "lifecycle-end",
      agentExternalId: null,
      eventType: "session_ended",
      summary: "Session closed.",
      createdAt: "2026-06-10T12:20:00.000Z",
    },
  ]);
}

function viewportAtWidth(widthPx: number): Decorator {
  return (Story) => (
    <div className="overflow-hidden p-3" style={{ width: widthPx }}>
      <Story />
    </div>
  );
}
