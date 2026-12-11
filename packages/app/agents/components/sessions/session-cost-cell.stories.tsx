import type { Meta, StoryObj } from "@storybook/react";
import { CostAvailability } from "../../lib/cost-availability";
import { SessionCostCell } from "./session-cost-cell";

const meta: Meta<typeof SessionCostCell> = {
  component: SessionCostCell,
  title: "Composites v1.0/Sessions/Session Cost Cell",
  tags: ["deprecated"],
};

export default meta;

type Story = StoryObj<typeof SessionCostCell>;

export const Available: Story = {
  args: {
    availability: CostAvailability.Available,
    label: "$1.01",
    tooltip: null,
  },
};

export const Subscription: Story = {
  args: {
    availability: CostAvailability.Subscription,
    label: "$658.29",
    tooltip: "Billed through your subscription",
  },
};

export const Unpriced: Story = {
  args: {
    availability: CostAvailability.Unavailable,
    label: "—",
    tooltip: "No pricing data for this model",
  },
};

export const NoTokenUsage: Story = {
  args: {
    availability: CostAvailability.NoTokenUsage,
    label: "—",
    tooltip: "No token usage recorded to price",
  },
};

export const NoUsage: Story = {
  args: {
    availability: CostAvailability.NoUsage,
    label: "—",
    tooltip: null,
  },
};

export const Column: Story = {
  render: () => (
    <div className="w-[112px] space-y-1">
      {COLUMN_ROWS.map((row) => (
        <div className="flex justify-end" key={row.label}>
          <SessionCostCell
            availability={row.availability}
            label={row.label}
            tooltip={row.tooltip}
          />
        </div>
      ))}
    </div>
  ),
};

export const OversizeValue: Story = {
  render: () => (
    <div className="w-[112px] border border-dashed">
      <div className="flex justify-end">
        <SessionCostCell
          availability={CostAvailability.Available}
          label={OVERSIZE_COST_LABEL}
          tooltip={null}
        />
      </div>
    </div>
  ),
};

const COLUMN_ROWS: Array<{
  availability: CostAvailability;
  label: string;
  tooltip: string | null;
}> = [
  {
    availability: CostAvailability.Subscription,
    label: "$1,226.40",
    tooltip: "Billed through your subscription",
  },
  {
    availability: CostAvailability.Subscription,
    label: "$658.29",
    tooltip: "Billed through your subscription",
  },
  {
    availability: CostAvailability.Subscription,
    label: "$49.89",
    tooltip: "Billed through your subscription",
  },
  { availability: CostAvailability.Available, label: "$1.01", tooltip: null },
  {
    availability: CostAvailability.Subscription,
    label: "$0.22",
    tooltip: "Billed through your subscription",
  },
  {
    availability: CostAvailability.Unavailable,
    label: "—",
    tooltip: "No pricing data for this model",
  },
  { availability: CostAvailability.NoUsage, label: "—", tooltip: null },
];

const OVERSIZE_COST_LABEL = "$1,226,540.10";
