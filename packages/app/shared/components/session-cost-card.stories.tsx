import { SummaryCardRow } from "@repo/app/shared/components/summary-card-row";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { formatCostPreciseOrDash, KPI_NO_VALUE } from "../lib/format-utils";
import {
  SESSION_COST_PENDING,
  SESSION_COST_UNAVAILABLE,
  type SessionCost,
  SessionCostPhase,
  sessionCostCoverageCaption,
} from "../lib/session-cost";
import { ATTRIBUTED_SESSION_COST_LABEL } from "../lib/session-cost-labels";
import { SessionCostCard } from "./session-cost-card";

/**
 * ISS-14615: the session cost card the Sessions, Branches, Documents, Issues
 * and Project lists share. Each state sits in a compact summary row, the
 * geometry every host mounts it in, so the pending shimmer, the unavailable
 * dash, a measured zero and a partial subtotal can be compared for size.
 */
function SessionCostCardInRow({
  amountUsd,
  label,
  phase,
}: {
  amountUsd: number;
  label: string;
  phase: SessionCostPhase;
}) {
  return (
    <SummaryCardRow density={CardDensity.Compact}>
      <SessionCostCard
        className="w-[var(--summary-card-min)]"
        label={label}
        sessionCost={sessionCostOf(phase, amountUsd)}
      />
    </SummaryCardRow>
  );
}

const meta = {
  title: "Composites/Shared/Artifact List/Session Cost Card",
  tags: ["experimental"],
  component: SessionCostCardInRow,
  parameters: { layout: "padded" },
  args: {
    amountUsd: 1234.5,
    label: ATTRIBUTED_SESSION_COST_LABEL,
    phase: SessionCostPhase.Complete,
  },
  argTypes: {
    amountUsd: { control: { type: "number", min: 0, step: 0.01 } },
    label: { control: "text" },
    phase: {
      control: "inline-radio",
      options: ["pending", "unavailable", "partial", "complete"],
    },
  },
} satisfies Meta<typeof SessionCostCardInRow>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Complete: Story = {
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(formatCostPreciseOrDash(1234.5))
    ).toBeInTheDocument();
  },
};

export const Loading: Story = {
  args: { phase: SessionCostPhase.Pending },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-slot="skeleton"]')
    ).not.toBeNull();
  },
};

export const Unavailable: Story = {
  args: { phase: SessionCostPhase.Unavailable },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(KPI_NO_VALUE)
    ).toBeInTheDocument();
  },
};

export const MeasuredZero: Story = {
  args: { amountUsd: 0 },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(formatCostPreciseOrDash(0))
    ).toBeInTheDocument();
  },
};

export const Partial: Story = {
  args: { phase: SessionCostPhase.Partial },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(
        sessionCostCoverageCaption(PARTIAL_COVERAGE)
      )
    ).toBeInTheDocument();
  },
};

const PARTIAL_COVERAGE = { measuredCount: 8, populationCount: 12 };

function sessionCostOf(
  phase: SessionCostPhase,
  amountUsd: number
): SessionCost {
  switch (phase) {
    case SessionCostPhase.Complete:
      return { phase, amountUsd };
    case SessionCostPhase.Partial:
      return { phase, amountUsd, coverage: PARTIAL_COVERAGE };
    case SessionCostPhase.Pending:
      return SESSION_COST_PENDING;
    case SessionCostPhase.Unavailable:
      return SESSION_COST_UNAVAILABLE;
    default:
      return SESSION_COST_UNAVAILABLE;
  }
}
