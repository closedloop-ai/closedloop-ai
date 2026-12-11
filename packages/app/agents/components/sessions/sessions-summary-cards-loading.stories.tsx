import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { summaryCardClass } from "@repo/app/shared/components/summary-card-row";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { SESSIONS_METRIC_CARD_LABEL } from "./sessions-summary-card-labels";
import { SessionsSummaryCardsLoading } from "./sessions-summary-cards-loading";

const LOADING_DETAIL = "Loading…";

const IMPORTING_HISTORY_DETAIL = "Importing your history";

const meta = {
  title: "Composites v1.0/Sessions/Sessions Summary Cards Loading",
  component: SessionsSummaryCardsLoading,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    cardClassName: summaryCardClass(true),
    loadingDetail: LOADING_DETAIL,
    locPerDollarLabel: LOC_PER_DOLLAR_LABEL,
    reservesDeltaSlot: true,
    wrapBelow: true,
  },
} satisfies Meta<typeof SessionsSummaryCardsLoading>;

export default meta;

type Story = StoryObj<typeof meta>;

const LAUNCH_TRACK_VIEWPORT = { viewport: { value: "1131-900" } };

/**
 * Skeleton count in a shell that reserves the delta slot: six values, six deltas.
 * ISS-14615 added the estimated session cost card as the sixth.
 */
const COMPARING_SKELETON_COUNT = 12;

/** Skeleton count without the delta reservation: the six value slots alone. */
const NON_COMPARING_SKELETON_COUNT = 6;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(SESSIONS_METRIC_CARD_LABEL)).toBeVisible();
    await expect(
      canvas.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeVisible();
    await expect(canvas.getByText(LOC_PER_DOLLAR_LABEL)).toBeVisible();

    await expect(canvas.queryByText(FABRICATED_ZERO)).not.toBeInTheDocument();
    await expect(
      canvas.queryByText(FABRICATED_ZERO_COST)
    ).not.toBeInTheDocument();

    await expect(
      canvas.queryByText(SETTLED_NO_PRIOR_PERIOD_COPY)
    ).not.toBeInTheDocument();
    await expect(
      canvasElement.querySelectorAll(SKELETON_SELECTOR)
    ).toHaveLength(COMPARING_SKELETON_COUNT);
  },
};

export const NonComparingSurface: Story = {
  args: { reservesDeltaSlot: false },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelectorAll(SKELETON_SELECTOR)
    ).toHaveLength(NON_COMPARING_SKELETON_COUNT);
  },
};

export const ImportingHistory: Story = {
  args: { loadingDetail: IMPORTING_HISTORY_DETAIL },
};

export const DenseLaunchTrack: Story = {
  globals: LAUNCH_TRACK_VIEWPORT,
  name: "Dense: the 1099px desktop launch track",
};

export const MobilePairedRank: Story = {
  globals: { viewport: { value: "390-844" } },
};

export const FixedWidthScrollingRow: Story = {
  args: { cardClassName: summaryCardClass(false), wrapBelow: false },
};

const FABRICATED_ZERO = "0";

const FABRICATED_ZERO_COST = "$0.00";

const SETTLED_NO_PRIOR_PERIOD_COPY = "No prior period";

const SKELETON_SELECTOR = '[data-slot="skeleton"]';
