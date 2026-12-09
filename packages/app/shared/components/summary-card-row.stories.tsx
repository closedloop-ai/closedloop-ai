import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { SummaryCardRow, summaryCardClass } from "./summary-card-row";

const COST_INFO = {
  what: "Spend not covered by a Claude subscription.",
  how: "Sums per-session API cost across the selected range.",
};

/**
 * The five cards the Sessions summary strip ships, in order. The Cost card
 * carried the only label long enough to wrap when these stories were written
 * ("Non-subscription Cost"), which is what made the shared label baseline
 * visible in them too. That label has since been shortened to "cost", which
 * BUYS slack and does not license lowering any floor — but it also means no
 * label in this strip reaches a second line at the widths rendered below, so
 * the wrapped renderings the band stories describe are what the layout WOULD
 * produce for a label that long, not what these fixtures paint today.
 */
function SessionsStripCards() {
  return (
    <>
      <MetricCard
        className={summaryCardClass(true)}
        detail="in the selected range"
        label="Sessions"
        value="1,284"
      />
      <MetricCard
        className={summaryCardClass(true)}
        detail="input + output"
        label="Total Tokens"
        value="41.2M"
      />
      <MetricCard
        className={summaryCardClass(true)}
        detail="+$412 if billed to API"
        info={COST_INFO}
        label="cost"
        value="$19,608"
      />
      <MetricCard
        className={summaryCardClass(true)}
        detail="merged in range"
        label="PRs Shipped"
        value="96"
      />
      <MetricCard
        className={summaryCardClass(true)}
        detail="across sessions in range"
        label="LOC / $"
        value="18.4"
      />
    </>
  );
}

function DerivedStrip() {
  return (
    <SummaryCardRow wrapBelow>
      <SessionsStripCards />
    </SummaryCardRow>
  );
}

const meta = {
  title: "Composites v1.0/App Shell/Summary Card Row",
  component: SummaryCardRow,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: { children: null as ReactNode },
} satisfies Meta<typeof SummaryCardRow>;

export default meta;

type Story = StoryObj<typeof meta>;

export const TierComfortableAboveTheBand: Story = {
  globals: { viewport: { value: "1512-900" } },
  render: () => <DerivedStrip />,
  name: "Comfortable above the band, where five already fit",
};

export const TierCompactInsideTheBand: Story = {
  globals: { viewport: { value: "1111-900" } },
  render: () => <DerivedStrip />,
  name: "Compact inside the band: one rank, zero empty cells",
};

export const DenseLaunchTrack: Story = {
  globals: { viewport: { value: "1131-900" } },
  render: () => <DerivedStrip />,
  name: "Compact at the real 1099px desktop launch track",
};

export const TierComfortableBelowTheBand: Story = {
  globals: { viewport: { value: "1000-900" } },
  render: () => <DerivedStrip />,
  name: "Comfortable below the band: three and two, never four and one",
};

export const DenseLabelTriggerOrphanBand: Story = {
  globals: { viewport: { value: "1150-900" } },
  render: () => <DerivedStrip />,
  name: "Compact: the width band that used to orphan the label's info trigger",
};

export const TwoUpBelowMd: Story = {
  globals: { viewport: { value: "360-720" } },
  render: () => <DerivedStrip />,
  name: "Two up below md, with the odd card spanning",
};
