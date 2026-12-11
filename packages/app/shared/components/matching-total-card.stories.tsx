import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { KPI_NO_VALUE } from "../lib/format-utils";
import {
  MATCHING_TOTAL_CAPTION,
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  MatchingTotalPhase,
} from "../lib/matching-total";
import { MatchingTotalCard } from "./matching-total-card";

function MatchingTotalCardInRow({
  label,
  phase,
  total,
}: {
  label: string;
  phase: MatchingTotalPhase;
  total: number;
}) {
  return (
    <SummaryCardRow density={CardDensity.Compact}>
      <MatchingTotalCard
        className="w-[var(--summary-card-min)]"
        label={label}
        matchingTotal={matchingTotalOf(phase, total)}
      />
    </SummaryCardRow>
  );
}

const meta = {
  title: "Composites/Shared/Artifact List/Matching Total Card",
  tags: ["experimental"],
  component: MatchingTotalCardInRow,
  parameters: { layout: "padded" },
  args: { label: "Branches", phase: MatchingTotalPhase.Exact, total: 1234 },
  argTypes: {
    label: { control: "text" },
    phase: {
      control: "inline-radio",
      options: ["exact", "pending", "unavailable"],
    },
    total: { control: { type: "number", min: 0, step: 1 } },
  },
} satisfies Meta<typeof MatchingTotalCardInRow>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Exact: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("1,234")).toBeInTheDocument();
    await expect(canvas.getByText(MATCHING_TOTAL_CAPTION)).toBeInTheDocument();
  },
};

export const Loading: Story = {
  args: { phase: MatchingTotalPhase.Pending },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-slot="skeleton"]')
    ).not.toBeNull();
  },
};

export const Empty: Story = {
  args: { total: 0 },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("0")).toBeInTheDocument();
  },
};

export const ErrorState: Story = {
  name: "Error",
  args: { phase: MatchingTotalPhase.Unavailable },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(KPI_NO_VALUE)
    ).toBeInTheDocument();
  },
};

function matchingTotalOf(
  phase: MatchingTotalPhase,
  total: number
): MatchingTotal {
  if (phase === MatchingTotalPhase.Exact) {
    return { phase, total };
  }
  return phase === MatchingTotalPhase.Pending
    ? MATCHING_TOTAL_PENDING
    : MATCHING_TOTAL_UNAVAILABLE;
}
