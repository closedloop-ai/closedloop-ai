import { SESSION_COST_FILTER_OPTIONS } from "@repo/api/src/agent-session-filters";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "../../lib/session-filter-adapter";
import { createAgentSessionUsageSummaryFixture } from "./session-list-fixtures";
import { SessionsActiveFiltersBar } from "./sessions-active-filters-bar";

const PROJECT_ID = "019f8008-1969-74f9-b056-99c13cca9a07";

const usage = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  {
    byUser: [
      {
        userId: "user-ada",
        userName: "Ada Lovelace",
        userEmail: "ada@closedloop.ai",
        userAvatarUrl: null,
        sessionCount: 12,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 0,
      },
    ],
    byRepository: [
      "closedloop-ai/closedloop-ai",
      "closedloop-ai/design-system",
      "closedloop-ai/collector-host",
      "closedloop-ai/mcp-server",
      "closedloop-ai/desktop-gateway",
    ].map((repositoryFullName) => ({
      repositoryFullName,
      sessionCount: 3,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCost: 0,
      errorCount: 0,
    })),
    byHarness: ["claude", "codex"].map((harness) => ({
      harness,
      sessionCount: 4,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: 0,
    })),
    modelFilterOptions: ["claude-opus-4", "gpt-5.5", "claude-sonnet-4"].map(
      (model) => ({ model, sessionCount: 4 })
    ),
    byProject: [
      {
        projectId: PROJECT_ID,
        projectName: "ClosedLoop AI",
        sessionCount: 9,
      },
      {
        projectId: "019f8008-1969-74f9-b056-99c13cca9a08",
        projectName: "Relay Host",
        sessionCount: 2,
      },
    ],
  }
);

const MANY_FACET_FILTERS: SessionFacetFilters = {
  ...DEFAULT_SESSION_FACET_FILTERS,
  statuses: [SESSION_STATUS.INACTIVE, SESSION_STATUS.ERROR],
  userIds: ["user-ada"],
  repositories: [
    "closedloop-ai/closedloop-ai",
    "closedloop-ai/design-system",
    "closedloop-ai/collector-host",
    "closedloop-ai/mcp-server",
    "closedloop-ai/desktop-gateway",
  ],
  harnesses: ["claude", "codex"],
  models: ["claude-opus-4", "gpt-5.5", "claude-sonnet-4"],
  costBuckets: [SESSION_COST_FILTER_OPTIONS[0].id],
};

const meta = {
  title: "Composites v1.0/Sessions/Sessions Active Filters Bar",
  component: SessionsActiveFiltersBar,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    filters: DEFAULT_SESSION_FACET_FILTERS,
    onFiltersChange: () => undefined,
    usage,
  },
  argTypes: {
    filters: { control: false },
    usage: { control: false },
    onFiltersChange: { control: false },
    onClearAll: { control: false },
    onRemoveScopeUser: { control: false },
  },
} satisfies Meta<typeof SessionsActiveFiltersBar>;

export default meta;
type Story = StoryObj<typeof meta>;

function InteractiveBar({
  filters: initialFilters,
  includeProjectFilter,
}: {
  filters: SessionFacetFilters;
  includeProjectFilter?: boolean;
}) {
  const [filters, setFilters] = useState<SessionFacetFilters>(initialFilters);
  return (
    <SessionsActiveFiltersBar
      filters={filters}
      includeProjectFilter={includeProjectFilter}
      onClearAll={() => setFilters(DEFAULT_SESSION_FACET_FILTERS)}
      onFiltersChange={setFilters}
      usage={usage}
    />
  );
}

function renderInteractiveBar(args: {
  filters: SessionFacetFilters;
  includeProjectFilter?: boolean;
}) {
  return (
    <InteractiveBar
      filters={args.filters}
      includeProjectFilter={args.includeProjectFilter}
      key={remountKey(args.filters, args.includeProjectFilter)}
    />
  );
}

export const NoActiveFilters: Story = {};

export const SingleChip: Story = {
  args: {
    filters: {
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: [SESSION_STATUS.INACTIVE],
    },
  },
  render: renderInteractiveBar,
};

export const StatusAndOwner: Story = {
  args: {
    filters: {
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: [SESSION_STATUS.INACTIVE],
      userIds: ["user-ada"],
    },
  },
  render: renderInteractiveBar,
};

export const ManyChipsWrap: Story = {
  args: { filters: MANY_FACET_FILTERS },
  render: renderInteractiveBar,
};

export const ProjectFilterFromProjectDetail: Story = {
  args: {
    filters: {
      ...DEFAULT_SESSION_FACET_FILTERS,
      projectIds: [PROJECT_ID],
      statuses: [SESSION_STATUS.ACTIVE],
    },
    includeProjectFilter: true,
  },
  render: renderInteractiveBar,
};

export const ProjectFilterOutOfRange: Story = {
  args: {
    filters: {
      ...DEFAULT_SESSION_FACET_FILTERS,
      projectIds: ["019f8008-1969-74f9-b056-000000000000"],
    },
    includeProjectFilter: true,
  },
  render: renderInteractiveBar,
};

export const ProjectFilterNotOfferedOnThisSurface: Story = {
  args: {
    filters: {
      ...DEFAULT_SESSION_FACET_FILTERS,
      projectIds: [PROJECT_ID],
      statuses: [SESSION_STATUS.ACTIVE],
    },
  },
  render: renderInteractiveBar,
};
