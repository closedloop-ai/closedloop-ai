import { BranchKpiState } from "@repo/api/src/types/branch";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import type { Meta, StoryObj } from "@storybook/react";
import { DashboardEmptySurface } from "./dashboard-empty-surface";

const meta: Meta<typeof DashboardEmptySurface> = {
  title: "Composites v1.0/Insights/Dashboard Empty Surface",
  component: DashboardEmptySurface,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
};

export default meta;
type Story = StoryObj<typeof DashboardEmptySurface>;

export const LocalRead: Story = {
  args: { readsCloud: false },
};

export const CloudRead: Story = {
  args: { readsCloud: true },
};

export const GitHubGated: Story = {
  args: {
    readsCloud: false,
    githubConnect: {
      action: GitHubConnectAction.Connect,
      href: "#connect-github",
    },
    getTileAvailability: (tile) => ({
      state: GITHUB_TRUTH_IDS.has(tile.id)
        ? BranchKpiState.Gated
        : BranchKpiState.Available,
    }),
  },
};

export const LocallyUnavailable: Story = {
  args: {
    readsCloud: false,
    getTileAvailability: (tile) => ({
      state: CLOUD_ONLY_IDS.has(tile.id)
        ? BranchKpiState.Unavailable
        : BranchKpiState.Available,
    }),
  },
};

const GITHUB_TRUTH_IDS = new Set<string>([
  "kpi:merged",
  "kpi:kloc",
  "kpi:pr-size",
]);

const CLOUD_ONLY_IDS = new Set<string>(["kpi:kloc", "kpi:pr-size"]);
