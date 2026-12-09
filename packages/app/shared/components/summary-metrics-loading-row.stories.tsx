import { SUMMARY_COMPARISON_SHELL_SHIMMER } from "@repo/app/agents/components/sessions/sessions-summary-delta-slots";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import type { Meta, StoryObj } from "@storybook/react";
import { summaryCardClass } from "./summary-card-row";
import { SummaryMetricsLoadingRow } from "./summary-metrics-loading-row";

const COST_INFO = {
  what: "Spend not covered by a Claude subscription.",
  how: "Sums per-session API cost across the selected range.",
};

const SESSIONS_CARDS = [
  { key: "sessions", label: "Sessions" },
  { key: "tokens", label: "Total Tokens" },
  { key: "cost", label: "cost", info: COST_INFO },
  { key: "prs", label: "PRs Shipped" },
  { key: "locPerDollar", label: "LOC / $" },
];

const BRANCHES_CARDS = [
  { key: "approved", label: "Approved" },
  { key: "merged", label: "Merged" },
  { key: "cycleTime", label: "Cycle Time", info: COST_INFO },
  { key: "reviewDepth", label: "Review Depth" },
  { key: "locPerDollar", label: "LOC / $" },
  { key: "revertRate", label: "Revert Rate" },
];

const meta = {
  title: "Composites v1.0/App Shell/Summary Metrics Loading Row",
  tags: ["deprecated"],
  component: SummaryMetricsLoadingRow,
  parameters: { layout: "padded" },
  args: {
    cardClassName: summaryCardClass(true),
    cards: SESSIONS_CARDS,
    loadingDetail: LIST_SUMMARY_LOADING_DETAIL,
    wrapBelow: true,
  },
} satisfies Meta<typeof SummaryMetricsLoadingRow>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ComparingSurface: Story = {
  globals: { viewport: { value: "1512-900" } },
  args: { deltaPlaceholder: SUMMARY_COMPARISON_SHELL_SHIMMER },
  name: "Comparing surface: the delta slot shimmers, never claims",
};

export const NonComparingSurface: Story = {
  globals: { viewport: { value: "1512-900" } },
  args: { deltaPlaceholder: undefined },
  name: "Non-comparing surface: no delta row reserved",
};

export const BranchesFullSet: Story = {
  globals: { viewport: { value: "1131-900" } },
  args: {
    cards: BRANCHES_CARDS,
    deltaPlaceholder: SUMMARY_COMPARISON_SHELL_SHIMMER,
  },
  name: "Branches full set at the launch track",
};

export const TwoUpBelowMd: Story = {
  globals: { viewport: { value: "360-720" } },
  args: { deltaPlaceholder: SUMMARY_COMPARISON_SHELL_SHIMMER },
  name: "Two up below md, with the odd card spanning",
};
