import { Priority } from "@repo/api/src/types/common";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { AgentSessionsDataSource } from "../../data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "../../data-source/provider";
import { createSessionTableRowFixture } from "./session-list-fixtures";
import { SessionPriorityCell } from "./session-priority-cell";

const meta = {
  title: "Composites v1.0/Sessions/Session Priority Cell",
  component: SessionPriorityCell,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "padded",
    appCore: {
      apiRoutes: [
        { method: "PATCH", path: "/agent-sessions/*", respond: () => ({}) },
      ],
    },
  },
  decorators: [inTrack],
  args: {
    row: createSessionTableRowFixture({ priority: Priority.High }),
  },
} satisfies Meta<typeof SessionPriorityCell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithValue: Story = {};

export const Unset: Story = {
  args: { row: createSessionTableRowFixture({ priority: null }) },
};

export const Omitted: Story = {
  args: { row: createSessionTableRowFixture() },
};

export const UnknownMember: Story = {
  args: {
    row: createSessionTableRowFixture({ priority: "CRITICAL" as Priority }),
  },
};

export const ReadOnly: Story = {
  decorators: [withReadOnlySource],
};

function inTrack(Story: Parameters<Decorator>[0]) {
  return (
    <div className="w-[120px] border-border border-x border-dashed px-3">
      <Story />
    </div>
  );
}

function withReadOnlySource(Story: Parameters<Decorator>[0]) {
  return (
    <AgentSessionsDataSourceProvider dataSource={READ_ONLY_SOURCE}>
      <Story />
    </AgentSessionsDataSourceProvider>
  );
}

const unread = () => Promise.reject(new Error("not read by this story"));

const READ_ONLY_SOURCE: AgentSessionsDataSource = {
  scope: "story-read-only",
  listPage: () => Promise.reject(new Error("listPage unused")),
  listGroups: () => Promise.reject(new Error("listGroups unused")),
  list: unread,
  detail: unread,
  usage: unread,
  analytics: unread,
  pageData: unread,
};
