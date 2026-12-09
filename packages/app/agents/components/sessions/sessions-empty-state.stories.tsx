import { Button } from "@repo/design-system/components/ui/button";
import { Link } from "@repo/navigation/link";
import type { Meta, StoryObj } from "@storybook/react";
import { SessionsEmptyState } from "./sessions-empty-state";
import { SessionsRecoveryAction } from "./sessions-recovery-action";

const meta = {
  title: "Composites v1.0/Sessions/Sessions Empty State",
  component: SessionsEmptyState,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-full max-w-3xl">
        <Story />
      </div>
    ),
  ],
  args: {
    signals: { isUnavailable: false, hasActiveFilters: false },
  },
} satisfies Meta<typeof SessionsEmptyState>;

export default meta;

type Story = StoryObj<typeof meta>;

export const GenuinelyEmpty: Story = {
  args: { hasConnectedAgent: true },
};

export const OnboardingNoAgentConnected: Story = {
  args: {
    hasConnectedAgent: false,
    onboardingAction: (
      <Button asChild size="sm">
        <Link href="/settings">Connect a compute target</Link>
      </Button>
    ),
  },
};

export const Filtered: Story = {
  args: {
    signals: { isUnavailable: false, hasActiveFilters: true },
    onClearFilters: () => undefined,
  },
};

export const FilteredByDateRange: Story = {
  args: {
    signals: { isUnavailable: false, hasActiveFilters: true },
    onShowAllTime: () => undefined,
  },
};

export const FilteredWithoutClearHandler: Story = {
  args: { signals: { isUnavailable: false, hasActiveFilters: true } },
};

export const Errored: Story = {
  args: {
    signals: { isUnavailable: true, hasActiveFilters: false },
    errorRecoveryAction: (
      <SessionsRecoveryAction
        href="/sessions"
        onClearFilters={() => undefined}
      />
    ),
  },
};

export const ErroredRetryFallback: Story = {
  args: {
    signals: { isUnavailable: true, hasActiveFilters: false },
    onRetry: () => undefined,
  },
};

export const Syncing: Story = {
  args: {
    signals: { isUnavailable: true, hasActiveFilters: false },
    isSyncing: true,
  },
};
