import type { Meta, StoryObj } from "@storybook/react";
import { DashboardRowState } from "./dashboard-row-sections";
import { DashboardRowSlot } from "./dashboard-row-slot";
import { DASHBOARD_ROWS, DashboardRowTour } from "./dashboard-tiles";

const meta: Meta<typeof DashboardRowSlot> = {
  title: "Composites v1.0/Insights/Dashboard Row Slot",
  component: DashboardRowSlot,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: { onRetry: () => undefined },
};

export default meta;
type Story = StoryObj<typeof DashboardRowSlot>;

const statsRow =
  DASHBOARD_ROWS.find((row) => row.tour === DashboardRowTour.Stats) ??
  DASHBOARD_ROWS[0];
const chartRow =
  DASHBOARD_ROWS.find((row) => row.tour === DashboardRowTour.Models) ??
  DASHBOARD_ROWS[0];

function RowContent({ label }: { label: string }) {
  return (
    <div className="flex min-h-[112px] items-center justify-center rounded-xl border border-border/70 bg-card p-6 text-muted-foreground text-sm">
      {label}
    </div>
  );
}

export const Ready: Story = {
  args: {
    row: statsRow,
    state: DashboardRowState.Ready,
    retrying: false,
    children: <RowContent label="Headline metrics" />,
  },
};

export const Loading: Story = {
  args: {
    row: statsRow,
    state: DashboardRowState.Loading,
    retrying: false,
    children: <RowContent label="Headline metrics" />,
  },
};

export const Failed: Story = {
  args: {
    row: statsRow,
    state: DashboardRowState.Failed,
    retrying: false,
    children: <RowContent label="Headline metrics" />,
  },
};

export const FailedRetrying: Story = {
  args: {
    row: statsRow,
    state: DashboardRowState.Failed,
    retrying: true,
    children: <RowContent label="Headline metrics" />,
  },
};

export const FailedChartRow: Story = {
  args: {
    row: chartRow,
    state: DashboardRowState.Failed,
    retrying: false,
    children: <RowContent label="Model cost over time" />,
  },
};

export const DegradedAmongHealthyRows: Story = {
  render: () => (
    <div className="flex flex-col gap-5">
      <DashboardRowSlot
        onRetry={() => undefined}
        retrying={false}
        row={statsRow}
        state={DashboardRowState.Ready}
      >
        <RowContent label="Headline metrics" />
      </DashboardRowSlot>
      <DashboardRowSlot
        onRetry={() => undefined}
        retrying={false}
        row={chartRow}
        state={DashboardRowState.Failed}
      >
        <RowContent label="Model cost over time" />
      </DashboardRowSlot>
      <DashboardRowSlot
        onRetry={() => undefined}
        retrying={false}
        row={statsRow}
        state={DashboardRowState.Ready}
      >
        <RowContent label="Headline metrics" />
      </DashboardRowSlot>
    </div>
  ),
};
