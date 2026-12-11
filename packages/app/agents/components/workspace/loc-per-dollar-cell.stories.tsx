import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { LocPerDollarColumnValue } from "./loc-per-dollar-cell";

function MetricColumnFrame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="w-32 border-t">
      <div className="flex h-10 items-center border-l px-3 font-medium text-muted-foreground text-xs">
        <span className="ml-auto">LOC / $</span>
      </div>
      {children}
    </div>
  );
}

function MetricRow({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex h-10 items-center gap-2 border-l px-3">{children}</div>
  );
}

const meta = {
  title: "Composites v1.0/Agents/Workspace/LOC Per Dollar Cell",
  component: LocPerDollarColumnValue,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <MetricColumnFrame>
        <Story />
      </MetricColumnFrame>
    ),
  ],
  render: (args) => (
    <MetricRow>
      <LocPerDollarColumnValue {...args} />
    </MetricRow>
  ),
} satisfies Meta<typeof LocPerDollarColumnValue>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Typical: Story = {
  args: { alignEnd: true, value: 12.4 },
};

export const BelowColumnPrecision: Story = {
  args: { alignEnd: true, value: 0.004 },
};

export const Unavailable: Story = {
  args: { alignEnd: true, value: null },
};

export const SortedStack: Story = {
  args: { alignEnd: true, value: 1234.5 },
  render: (args) => (
    <>
      <MetricRow>
        <LocPerDollarColumnValue {...args} />
      </MetricRow>
      <MetricRow>
        <LocPerDollarColumnValue alignEnd value={12.34} />
      </MetricRow>
      <MetricRow>
        <LocPerDollarColumnValue alignEnd value={0.88} />
      </MetricRow>
      <MetricRow>
        <LocPerDollarColumnValue alignEnd value={0.004} />
      </MetricRow>
      <MetricRow>
        <LocPerDollarColumnValue alignEnd value={null} />
      </MetricRow>
    </>
  ),
};

export const LeftAligned: Story = {
  args: { value: 1234.5 },
  render: (args) => (
    <>
      <MetricRow>
        <LocPerDollarColumnValue {...args} />
      </MetricRow>
      <MetricRow>
        <LocPerDollarColumnValue value={12.34} />
      </MetricRow>
      <MetricRow>
        <LocPerDollarColumnValue value={0.88} />
      </MetricRow>
    </>
  ),
};
