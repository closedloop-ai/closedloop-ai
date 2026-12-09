import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { AGENTS_PAGE_SIZE } from "../../lib/agents-timeframe";
import { createAgentSessionListItemFixture } from "../sessions/session-list-fixtures";
import { makeComponent } from "./agent-component-fixtures";
import { DetailSessionsTab } from "./detail-sessions-tab";

const STARTED_AT = new Date("2026-06-10T10:00:00.000Z");

const component = makeComponent({
  id: "uuid-sub-1",
  slug: "subagent::orchestrator",
  name: "My Orchestrator Agent",
});

const componentWithUsage = makeComponent({
  id: "uuid-sub-1",
  slug: "subagent::orchestrator",
  name: "My Orchestrator Agent",
  sessions: 7,
});

const componentWithHeavyUsage = makeComponent({
  id: "uuid-sub-3",
  slug: "tool::bash",
  name: "Bash",
  sessions: 1218,
});

const componentWithoutUsage = makeComponent({
  id: "uuid-sub-2",
  slug: "subagent::unused",
  name: "Never Invoked Agent",
  sessions: 0,
});

const componentWithUnknownUsage = makeComponent({
  id: "uuid-sub-3",
  slug: "subagent::unknown-count",
  name: "Unmeasured Agent",
  sessions: null,
  invocations: null,
});

const ordinarySessions = [
  createAgentSessionListItemFixture({
    id: "session-ordinary-1",
    name: "Wire the checkout retry",
    startedAt: STARTED_AT,
    lastActivityAt: new Date("2026-06-10T13:33:00.000Z"),
    wallClock: "3h 33m",
  }),
  createAgentSessionListItemFixture({
    id: "session-ordinary-2",
    name: "Backfill the session index",
    startedAt: STARTED_AT,
    lastActivityAt: new Date("2026-06-10T10:12:00.000Z"),
    wallClock: "12m",
  }),
];

const durationRuleSessions = [
  createAgentSessionListItemFixture({
    id: "session-unmeasurable",
    name: "Terminal, no end instant (unmeasurable)",
    status: SESSION_STATUS.INACTIVE,
    startedAt: STARTED_AT,
    lastActivityAt: STARTED_AT,
    endedAt: null,
    wallClock: null,
  }),
  createAgentSessionListItemFixture({
    id: "session-inflated",
    name: "Completed, sync-inflated wallClock",
    status: SESSION_STATUS.INACTIVE,
    startedAt: new Date("2026-07-28T14:58:31.028Z"),
    endedAt: new Date("2026-07-29T22:02:53.365Z"),
    lastActivityAt: new Date("2026-08-04T17:28:37.425Z"),
    wallClock: "170h 30m",
  }),
];

const manySessions = Array.from(
  { length: AGENTS_PAGE_SIZE + 12 },
  (_unused, index) =>
    createAgentSessionListItemFixture({
      id: `session-bulk-${index}`,
      name: `Bulk session ${index + 1}`,
      startedAt: STARTED_AT,
      lastActivityAt: new Date(STARTED_AT.getTime() + index * 60_000),
      wallClock: `${index + 1}m`,
    })
);

const versions: AgentComponentDetail["versions"] = [
  {
    hash: "abc1234def5678",
    source: "acme/repo",
    format: "md",
    createdAt: "2026-06-10T00:00:00.000Z",
    isCurrent: true,
    content: "You are an expert orchestrator agent.",
  },
  {
    hash: "0999888777666",
    source: "acme/repo",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent: false,
    content: "You are an orchestrator agent.",
  },
];

const usageSessions: AgentComponentDetail["usageSessions"] = Array.from(
  { length: AGENTS_PAGE_SIZE },
  (_unused, index) => ({
    sessionId: `session-bulk-${index}`,
    invocationCount: 1,
    versionHash: index % 2 === 0 ? "abc1234def5678" : "0999888777666",
  })
);

function PanelFrame({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="max-w-5xl p-6">{children}</div>;
}

const storyDecorator: Decorator = (Story) => (
  <PanelFrame>
    <Story />
  </PanelFrame>
);

const meta = {
  title: "Composites v1.0/Agents/Workspace/Detail Sessions Tab",
  tags: ["deprecated"],
  component: DetailSessionsTab,
  parameters: { layout: "fullscreen" },
  args: {
    component,
    sessions: ordinarySessions,
    getSessionHref: (row: { id: string }) => `/sessions/${row.id}`,
  },
  decorators: [storyDecorator],
} satisfies Meta<typeof DetailSessionsTab>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const EmptyTrueZero: Story = {
  args: { component: componentWithoutUsage, sessions: [] },
};

export const EmptyDetailsUnavailable: Story = {
  args: { component: componentWithUsage, sessions: [] },
};

export const EmptyCountUnavailable: Story = {
  args: { component: componentWithUnknownUsage, sessions: [] },
};

export const TruncatedWithVersionColumn: Story = {
  args: {
    component: componentWithHeavyUsage,
    sessions: manySessions,
    usageSessions,
    versions,
  },
};

export const TruncatedWithUnknownTotal: Story = {
  args: {
    component: componentWithUsage,
    sessions: manySessions,
  },
};

export const TruncatedAtTheBoundWithUnknownTotal: Story = {
  args: {
    component: componentWithUsage,
    sessions: manySessions.slice(0, AGENTS_PAGE_SIZE),
    sessionsTabTruncated: true,
  },
};

export const DurationRule: Story = {
  args: { component: componentWithUsage, sessions: durationRuleSessions },
};
