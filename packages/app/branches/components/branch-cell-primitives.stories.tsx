import { GitHubPRState } from "@repo/api/src/types/github-status";
import type { Meta, StoryObj } from "@storybook/react";
import { BranchBehindAheadBar } from "./branch-behind-ahead-bar";
import { BranchChangesBar } from "./branch-changes-bar";
import { BranchPRBadge } from "./branch-pr-badge";

const meta = {
  title: "Primitives v1.0/Data Display/Tables/Branch Cell Primitives",
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const PrBadgeLifecycle: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <BranchPRBadge prNumber={1270} prState="OPEN" repoShortName="web" />
      <BranchPRBadge prNumber={1271} prState="MERGED" repoShortName="web" />
      <BranchPRBadge prNumber={1272} prState="CLOSED" repoShortName="web" />
      <BranchPRBadge
        prNumber={1273}
        prState="OPEN"
        prUrl="https://github.com/acme/web/pull/1273"
        repoShortName="web"
      />
      <BranchPRBadge prNumber={1274} prState={null} repoShortName="web" />
      <BranchPRBadge prNumber={null} />
    </div>
  ),
};

export const PrBadgeUnobservedAtColumnWidth: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex flex-col gap-3">
      {["web", "closedloop-designer"].map((repo) => (
        <div className="w-[176px] border border-dashed" key={repo}>
          <BranchPRBadge prNumber={1274} prState={null} repoShortName={repo} />
        </div>
      ))}
      <div className="w-[36px] border border-dashed">
        <BranchPRBadge prNumber={1274} prState={null} repoShortName="web" />
      </div>
    </div>
  ),
};

export const PrBadgeNarrowColumn: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex w-32 flex-col gap-2 border border-dashed">
      <BranchPRBadge
        prNumber={4242}
        prState={GitHubPRState.Open}
        repoShortName="acme/frontend"
      />
      <BranchPRBadge
        prNumber={1270}
        prState={GitHubPRState.Merged}
        repoShortName="closedloop-ai/closedloop-ai"
      />
      <BranchPRBadge
        prNumber={9}
        prState={GitHubPRState.Closed}
        repoShortName="web"
      />
      <BranchPRBadge prNumber={331} prState={GitHubPRState.Open} />
    </div>
  ),
};

export const BehindAhead: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex flex-col gap-3">
      <BranchBehindAheadBar ahead={2} behind={0} />
      <BranchBehindAheadBar ahead={14} behind={3} />
      <BranchBehindAheadBar ahead={null} behind={null} />
    </div>
  ),
};

export const Changes: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex w-40 flex-col gap-3">
      <BranchChangesBar additions={261} deletions={150} />
      <BranchChangesBar additions={12} deletions={480} />
      <BranchChangesBar additions={null} deletions={null} />
    </div>
  ),
};
