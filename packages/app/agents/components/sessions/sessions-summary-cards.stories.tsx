import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { Meta, StoryObj } from "@storybook/react";
import { createAgentSessionUsageSummaryFixture } from "./session-list-fixtures";
import { SessionsSummaryCards } from "./sessions-summary-cards";

function splitUsageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalSessions: 12,
      totalInputTokens: 4_820_000,
      totalOutputTokens: 612_000,
      totalEstimatedCost: 18_855,
      subscriptionEstimatedCost: 2030,
      apiEstimatedCost: 16_825,
      meteredEstimatedCost: 42,
      unknownEstimatedCost: 16_783,
      mergedPrCount: 9,
      mergedLocPerDollar: 132,
      ...overrides,
    }
  );
}

const meta = {
  title: "Composites v1.0/Sessions/Sessions Summary Cards",
  component: SessionsSummaryCards,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    isLoading: false,
    usage: splitUsageFixture(),
    wrapBelow: true,
  },
} satisfies Meta<typeof SessionsSummaryCards>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const CostVersionSkewFallback: Story = {
  args: {
    usage: splitUsageFixture({
      meteredEstimatedCost: undefined,
      unknownEstimatedCost: undefined,
    }),
  },
};

export const Loading: Story = {
  args: { isLoading: true },
};

export const LoadingWithComparison: Story = {
  args: {
    isLoading: true,
    deltas: {
      label: "vs. prior 30 days",
      sessions: { delta: 24, deltaPolarity: MetricPolarity.HigherIsBetter },
      tokens: { delta: 61, deltaPolarity: MetricPolarity.Neutral },
    },
  },
  name: "Loading: on a surface that compares",
};

export const ReadFailed: Story = {
  args: { isError: true, usage: undefined },
};

export const LocalFallback: Story = {
  args: {
    isError: true,
    usage: undefined,
    localUsage: splitUsageFixture(),
  },
};

export const LocalFallbackWithCostDisclosure: Story = {
  args: {
    isError: true,
    usage: undefined,
    localUsage: splitUsageFixture({ unknownEstimatedCost: undefined }),
  },
};

const REPORTED_TRACK_VIEWPORT = { viewport: { value: "1111-900" } };

const STORY_CONNECT_TARGET: GitHubConnectTarget = {
  action: GitHubConnectAction.Connect,
  onConnect: () => {},
};

const LAUNCH_TRACK_VIEWPORT = { viewport: { value: "1131-900" } };

export const DenseDefault: Story = {
  globals: REPORTED_TRACK_VIEWPORT,
  name: "Dense: default, at the reported 1079px track",
};

export const DenseLaunchTrack: Story = {
  globals: LAUNCH_TRACK_VIEWPORT,
  name: "Dense: the real 1099px desktop launch track",
};

export const DenseLoading: Story = {
  args: { isLoading: true },
  globals: REPORTED_TRACK_VIEWPORT,
  name: "Dense: loading (the skeleton IS the card)",
};

export const DenseReadFailed: Story = {
  args: { isError: true, usage: undefined },
  globals: REPORTED_TRACK_VIEWPORT,
  name: "Dense: read failed",
};

export const DenseLocalFallback: Story = {
  args: {
    isError: true,
    usage: undefined,
    localUsage: splitUsageFixture(),
  },
  globals: REPORTED_TRACK_VIEWPORT,
  name: "Dense: local fallback",
};

export const SignedOut: Story = {
  args: { authenticated: false, githubConnect: STORY_CONNECT_TARGET },
  name: "Signed out",
};

export const DenseSignedOut: Story = {
  args: { authenticated: false, githubConnect: STORY_CONNECT_TARGET },
  globals: REPORTED_TRACK_VIEWPORT,
  name: "Dense: signed out (the state that most strains the band)",
};

export const DenseSignedOutWithoutConnectTarget: Story = {
  args: { authenticated: false, githubConnect: undefined },
  globals: REPORTED_TRACK_VIEWPORT,
  name: "Dense: signed out, no connect target",
};

export const PeriodComparison: Story = {
  args: {
    deltas: {
      label: "vs. prior 30 days",
      sessions: { delta: 24, deltaPolarity: MetricPolarity.HigherIsBetter },
      tokens: { delta: 61, deltaPolarity: MetricPolarity.Neutral },
    },
  },
};

export const PeriodComparisonDown: Story = {
  args: {
    deltas: {
      label: "vs. prior 7 days",
      sessions: { delta: -18, deltaPolarity: MetricPolarity.HigherIsBetter },
      tokens: { delta: -9, deltaPolarity: MetricPolarity.Neutral },
    },
  },
};

export const PeriodComparisonCadence: Story = {
  args: {
    deltas: {
      deliveryCompared: true,
      label: "MoM",
      prsShipped: { delta: 33, deltaPolarity: MetricPolarity.HigherIsBetter },
      sessions: { delta: 24, deltaPolarity: MetricPolarity.HigherIsBetter },
      tokens: { delta: 61, deltaPolarity: MetricPolarity.Neutral },
    },
  },
  name: "Period comparison: cadence caption (FEA-4202)",
};

export const DensePeriodComparisonCadence: Story = {
  args: PeriodComparisonCadence.args,
  globals: REPORTED_TRACK_VIEWPORT,
  name: "Dense: period comparison, cadence caption (FEA-4202)",
};

export const PeriodComparisonDeliveryDeclined: Story = {
  args: {
    deltas: {
      deliveryCompared: true,
      label: "WoW",
      sessions: { delta: 12, deltaPolarity: MetricPolarity.HigherIsBetter },
      tokens: { delta: 4, deltaPolarity: MetricPolarity.Neutral },
    },
  },
  name: "Period comparison: delivery comparison declined (FEA-4202)",
};

export const NoPriorPeriod: Story = {
  args: { deltas: { label: null } },
};

export const UnpricedCohort: Story = {
  args: {
    usage: splitUsageFixture({
      totalSessions: 6535,
      totalInputTokens: 620_000_000,
      totalOutputTokens: 640_000_000,
      totalEstimatedCost: 0,
      subscriptionEstimatedCost: 0,
      apiEstimatedCost: 0,
      meteredEstimatedCost: 0,
      unknownEstimatedCost: 0,
    }),
  },
};

export const UnpricedCohortWithComparison: Story = {
  args: {
    ...UnpricedCohort.args,
    deltas: {
      label: "vs. prior 30 days",
      sessions: { delta: 12, deltaPolarity: MetricPolarity.HigherIsBetter },
      totalCost: { delta: -40, deltaPolarity: MetricPolarity.LowerIsBetter },
    },
  },
};
