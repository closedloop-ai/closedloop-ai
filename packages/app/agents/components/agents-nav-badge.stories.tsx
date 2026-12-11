import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useState } from "react";
import type { AgentSessionsDataSource } from "../data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "../data-source/provider";
import { agentsLastVisitedKey } from "../lib/agents-activity-storage-key";
import { AgentsNavBadge } from "./agents-nav-badge";

const ORG_ID = "org_test";
const LAST_VISITED_KEY = agentsLastVisitedKey(ORG_ID);
const LAST_VISITED_AT = "2026-05-01T00:00:00.000Z";

function sessionCountSource(total: number): AgentSessionsDataSource {
  return {
    scope: "storybook-nav-badge",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () =>
      Promise.resolve({
        items: [],
        total,
        viewerScope: AgentSessionViewerScope.Organization,
      } satisfies AgentSessionListResponse),
    detail: () => Promise.reject(new Error("detail unused in this story")),
    usage: () => Promise.reject(new Error("usage unused in this story")),
    analytics: () =>
      Promise.reject(new Error("analytics unused in this story")),
    pageData: () => Promise.reject(new Error("pageData unused in this story")),
  };
}

const PENDING_SOURCE: AgentSessionsDataSource = {
  scope: "storybook-nav-badge-pending",
  listPage: () => Promise.reject(new Error("listPage unused")),
  listGroups: () => Promise.reject(new Error("listGroups unused")),
  list: () => new Promise<never>(() => undefined),
  detail: () => Promise.reject(new Error("detail unused in this story")),
  usage: () => Promise.reject(new Error("usage unused in this story")),
  analytics: () => Promise.reject(new Error("analytics unused in this story")),
  pageData: () => Promise.reject(new Error("pageData unused in this story")),
};

function VisitMarkerSeed({
  children,
  lastVisitedAt,
}: Readonly<{ children: ReactNode; lastVisitedAt: string | null }>) {
  useState(() => {
    try {
      if (lastVisitedAt === null) {
        window.localStorage.removeItem(LAST_VISITED_KEY);
      } else {
        window.localStorage.setItem(
          LAST_VISITED_KEY,
          JSON.stringify(lastVisitedAt)
        );
      }
    } catch {}
    return null;
  });
  return <>{children}</>;
}

function navBadgeDecorator(
  dataSource: AgentSessionsDataSource,
  lastVisitedAt: string | null = LAST_VISITED_AT
): Decorator {
  return (Story) => (
    <VisitMarkerSeed lastVisitedAt={lastVisitedAt}>
      <AgentSessionsDataSourceProvider dataSource={dataSource}>
        <div className="flex w-56 items-center justify-between rounded-md border bg-sidebar p-2 text-sidebar-foreground text-sm">
          <span>Agents</span>
          <Story />
        </div>
      </AgentSessionsDataSourceProvider>
    </VisitMarkerSeed>
  );
}

const meta = {
  title: "Composites v1.0/Agents/General/Agents Nav Badge",
  component: AgentsNavBadge,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: { isActive: false },
} satisfies Meta<typeof AgentsNavBadge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const BelowCap: Story = {
  decorators: [navBadgeDecorator(sessionCountSource(3))],
};

export const AtCapOverflow: Story = {
  decorators: [navBadgeDecorator(sessionCountSource(24))],
};

export const Zero: Story = {
  decorators: [navBadgeDecorator(sessionCountSource(0))],
};

export const Loading: Story = {
  decorators: [navBadgeDecorator(PENDING_SOURCE)],
};

export const ActiveRoute: Story = {
  args: { isActive: true },
  decorators: [navBadgeDecorator(sessionCountSource(3))],
};
