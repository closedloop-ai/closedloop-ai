import type { BranchRow } from "@repo/api/src/types/branch";
import { BranchStatus } from "@repo/api/src/types/branch";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { AGENTS_PAGE_SIZE } from "../../lib/agents-timeframe";
import { DetailBranchesTab } from "./detail-branches-tab";

function makeBranches(count: number): BranchRow[] {
  return Array.from({ length: count }, (_unused, index) => ({
    id: `owner%2Frepo::story-branch-${index}`,
    branchName: `feat/story-branch-${index}`,
    baseBranch: "main",
    repoFullName: "closedloop-ai/closedloop-ai",
    status: BranchStatus.Open,
    prNumber: null,
    prTitle: null,
    prState: null,
    prUrl: null,
    multiPrWarning: false,
    checksStatus: null,
    checksPassed: null,
    checksTotal: null,
    reviewDecision: null,
    ahead: null,
    behind: null,
    additions: null,
    deletions: null,
    filesChanged: null,
    estimatedCostUsd: null,
    lastActivityAt: new Date(
      Date.UTC(2026, 0, 1) + index * 60_000
    ).toISOString(),
    sessionIds: [],
  })) as unknown as BranchRow[];
}

const ordinaryBranches = makeBranches(6);
const manyBranches = makeBranches(AGENTS_PAGE_SIZE + 12);

function PanelFrame({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="max-w-5xl p-6">{children}</div>;
}

const storyDecorator: Decorator = (Story) => (
  <PanelFrame>
    <Story />
  </PanelFrame>
);

const meta = {
  title: "Composites v1.0/Agents/Workspace/Detail Branches Tab",
  tags: ["deprecated"],
  component: DetailBranchesTab,
  parameters: { layout: "fullscreen" },
  args: {
    branches: ordinaryBranches,
    getBranchHref: (item: { branchName: string }) =>
      `/branches/${item.branchName}`,
  },
  decorators: [storyDecorator],
} satisfies Meta<typeof DetailBranchesTab>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const TruncatedByTheRenderCap: Story = {
  args: { branches: manyBranches },
};

export const TruncatedByTheProducer: Story = {
  args: {
    branches: makeBranches(AGENTS_PAGE_SIZE),
    branchesTabTruncated: true,
  },
};

export const Empty: Story = {
  args: { branches: [] },
};
