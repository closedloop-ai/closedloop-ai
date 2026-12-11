import { UNIVERSAL_ARTIFACT_STATUS_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { CostAvailability } from "@repo/app/agents/lib/cost-availability";
import { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SessionRepositoryDisplayKind } from "@repo/app/agents/lib/session-repository-label";
import type { Meta, StoryObj } from "@storybook/react";
import { SessionsTable } from "./session-detail-table";
import { createSessionTableRowFixture } from "./session-list-fixtures";

const meta = {
  title: "Composites v1.0/Sessions/Session Detail Table",
  tags: ["deprecated"],
  component: SessionsTable,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <main className="h-[400px] overflow-auto">
        <Story />
      </main>
    ),
  ],
} satisfies Meta<typeof SessionsTable>;

export default meta;

type Story = StoryObj<typeof meta>;

const ROWS: SessionTableRow[] = [
  createSessionTableRowFixture({
    autonomy: 88,
    branch: "fea-2036",
    durationLabel: "12m 04s",
    id: "ses_1",
    lastActivityLabel: "2h ago",
    mergeStatusLabel: "Not merged",
    model: "opus-4.8",
    pullRequestSummaryLabel: "#42 open",
    pullRequests: [
      {
        label: "#42 open",
        numberLabel: "#42",
        statusLabel: "open",
        title: "Add session PR columns",
      },
    ],
    repo: "closedloop/closedloop-ai",
    user: { avatarUrl: null, name: "Pascoe Birchall" },
  }),
  createSessionTableRowFixture({
    autonomy: 42,
    branch: "main",
    costAvailability: CostAvailability.Subscription,
    costLabel: "$1.08",
    costTooltip: "Billed through your subscription",
    durationLabel: "3m 41s",
    harness: "codex",
    id: "ses_2",
    lastActivityLabel: "5h ago",
    mergeStatusLabel: "Merged",
    model: "sonnet-4.6",
    name: "agent/seed-generator",
    pullRequestSummaryLabel: "#84 merged",
    pullRequests: [
      {
        label: "#84 merged",
        numberLabel: "#84",
        statusLabel: "merged",
        title: "Merge session sync",
      },
    ],
    repo: "closedloop/closedloop-web",
    startedLabel: "5h ago",
    status: "completed",
    user: { avatarUrl: null, name: "Alex Rivera" },
  }),
  createSessionTableRowFixture({
    branch: null,
    costLabel: "$0.24",
    durationLabel: "0m 52s",
    harness: "cursor",
    id: "ses_3",
    lastActivityLabel: "yesterday",
    model: null,
    name: "fix/token-rounding",
    repo: null,
    repositoryDisplay: { kind: SessionRepositoryDisplayKind.Malformed },
    startedLabel: "yesterday",
    status: "failed",
    user: null,
  }),
  createSessionTableRowFixture({
    branch: "feat/schema-explore",
    costAvailability: CostAvailability.Unavailable,
    costLabel: "$0.00",
    costTooltip: "No pricing data for this model",
    durationLabel: "4m 18s",
    id: "ses_4",
    lastActivityLabel: "3h ago",
    model: "unknown-model-2026",
    name: "agent/explore-schema",
    repo: "closedloop/closedloop-ai",
    startedLabel: "3h ago",
    status: "completed",
    user: { avatarUrl: null, name: "Dana Kim" },
  }),
  createSessionTableRowFixture({
    branch: null,
    costAvailability: CostAvailability.NoUsage,
    costLabel: "",
    durationLabel: "0m 01s",
    id: "ses_5",
    lastActivityLabel: "1d ago",
    model: "sonnet-4.6",
    name: "bot/health-check",
    repo: null,
    repositoryDisplay: { kind: SessionRepositoryDisplayKind.Absent },
    startedLabel: "1d ago",
    status: "completed",
    user: null,
  }),
];

export const WithLinks: Story = {
  args: {
    items: ROWS,
    renderName: (row, className) => (
      <a className={className} href={`#/sessions/${row.id}`}>
        {row.name}
      </a>
    ),
  },
};

export const WithButtons: Story = {
  args: {
    items: ROWS,
    renderName: (row, className) => (
      <button
        className={`${className} text-left`}
        onClick={() => {}}
        type="button"
      >
        {row.name}
      </button>
    ),
  },
};

export const GroupedByStatus: Story = {
  args: {
    items: ROWS,
    groupBy: SessionGroupBy.Status,
    renderName: (row, className) => (
      <a className={className} href={`#/sessions/${row.id}`}>
        {row.name}
      </a>
    ),
  },
};

export const GroupedByUniversalStatus: Story = {
  args: {
    items: ROWS,
    groupBy: SessionGroupBy.Status,
    renderName: (row, className) => (
      <a className={className} href={`#/sessions/${row.id}`}>
        {row.name}
      </a>
    ),
  },
  parameters: {
    appCore: { enabledFlags: [] },
  },
};

export const GroupedByHarnessWithCounts: Story = {
  args: {
    items: ROWS,
    groupBy: SessionGroupBy.Harness,
    showGroupCount: true,
    renderName: (row, className) => (
      <a className={className} href={`#/sessions/${row.id}`}>
        {row.name}
      </a>
    ),
  },
};

export const GroupedByOwner: Story = {
  args: {
    items: ROWS,
    groupBy: SessionGroupBy.Owner,
    renderName: (row, className) => (
      <a className={className} href={`#/sessions/${row.id}`}>
        {row.name}
      </a>
    ),
  },
};
