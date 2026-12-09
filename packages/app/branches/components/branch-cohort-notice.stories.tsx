import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { BRANCHES_COHORT_TRANSPARENCY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { BranchCohortNoticeKind } from "../lib/branch-cohort-transparency";
import { BranchCohortNotice } from "./branch-cohort-notice";

const withCohortTransparency: Decorator = (Story) => (
  <FeatureFlagAdapterProvider
    adapter={createStaticFeatureFlagAdapter({
      enabledFlags: [BRANCHES_COHORT_TRANSPARENCY_FEATURE_FLAG_KEY],
    })}
  >
    <Story />
  </FeatureFlagAdapterProvider>
);

const meta = {
  title: "Composites v1.0/Branches/Branch Cohort Notice",
  component: BranchCohortNotice,
  tags: ["deprecated", "autodocs"],
  decorators: [withCohortTransparency],
  args: {
    rangeLabel: "Last 7 days",
  },
} satisfies Meta<typeof BranchCohortNotice>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Updating: Story = {
  args: {
    model: { kind: BranchCohortNoticeKind.Updating, total: 21 },
  },
};

export const UpdateFailed: Story = {
  args: {
    model: { kind: BranchCohortNoticeKind.UpdateFailed, total: 21 },
  },
};
