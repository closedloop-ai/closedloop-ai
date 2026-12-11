import { StatusRing } from "@repo/design-system/components/ui/status-icon-primitives";
import { StatusPercentageIcon } from "@repo/design-system/components/ui/status-percentage-icon";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";

const meta = {
  title: "Composites v1.0/Feedback & Status/Status Percentage Icon",
  component: StatusPercentageIcon,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    value: { control: { type: "range", min: 0, max: 100, step: 1 } },
    size: { control: "select", options: [16, 20] },
    thinking: { control: "boolean" },
    label: { control: "text" },
  },
  parameters: { layout: "centered" },
} satisfies Meta<typeof StatusPercentageIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { value: 50 },
};

export const Empty: Story = {
  args: { value: 0 },
};

export const EmptyPopulation: Story = {
  args: { value: null, label: "No documents or issues yet" },
};

export const EmptyVsZeroVsBacklog: Story = {
  args: { value: 0 },
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
      <SixteenPxSwatch label="empty (dash)">
        <StatusPercentageIcon
          label="No documents or issues yet"
          size={16}
          value={null}
        />
      </SixteenPxSwatch>
      <SixteenPxSwatch label="0% (ring)">
        <StatusPercentageIcon size={16} value={0} />
      </SixteenPxSwatch>
      <SixteenPxSwatch label="Backlog issue (dashed ring)">
        <StatusRing
          color="var(--progress-foreground)"
          dashed
          label="Backlog"
          percentage={0}
          size={16}
        />
      </SixteenPxSwatch>
    </div>
  ),
  parameters: { controls: { disable: true } },
};

export const EmptyVsZeroVsBacklogInRows: Story = {
  args: { value: 0 },
  render: () => (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minWidth: 260,
      }}
    >
      <DenseRow name="Closedloop Platform">
        <StatusPercentageIcon
          label="No documents or issues yet"
          size={16}
          value={null}
        />
      </DenseRow>
      <DenseRow name="Agent Monitor">
        <StatusPercentageIcon size={16} value={0} />
      </DenseRow>
      <DenseRow name="Reconcile branch attribution">
        <StatusRing
          color="var(--progress-foreground)"
          dashed
          label="Backlog"
          percentage={0}
          size={16}
        />
      </DenseRow>
      <DenseRow name="Split the session detail view">
        <StatusRing
          color="var(--progress-foreground)"
          label="In Progress"
          percentage={48.5}
          size={16}
        />
      </DenseRow>
    </div>
  ),
  parameters: { controls: { disable: true } },
};

export const Quarter: Story = {
  args: { value: 25 },
};

export const Half: Story = {
  args: { value: 50 },
};

export const ThreeQuarters: Story = {
  args: { value: 75 },
};

export const Full: Story = {
  args: { value: 100 },
};

export const AllIncrements: Story = {
  args: { value: 0 },
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
      {[0, 25, 50, 75, 100].map((pct) => (
        <div
          key={pct}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
          }}
        >
          <StatusPercentageIcon value={pct} />
          <span style={{ fontSize: 11 }}>{pct}%</span>
        </div>
      ))}
    </div>
  ),
  parameters: { controls: { disable: true } },
};

export const FineGrained: Story = {
  args: { value: 0 },
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((pct) => (
        <div
          key={pct}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
          }}
        >
          <StatusPercentageIcon value={pct} />
          <span style={{ fontSize: 11 }}>{pct}%</span>
        </div>
      ))}
    </div>
  ),
  parameters: { controls: { disable: true } },
};

export const Thinking: Story = {
  args: { value: 50, thinking: true },
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
      {[0, 25, 50, 75].map((pct) => (
        <div
          key={pct}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
          }}
        >
          <StatusPercentageIcon thinking value={pct} />
          <span style={{ fontSize: 11 }}>{pct}%</span>
        </div>
      ))}
    </div>
  ),
  parameters: { controls: { disable: true } },
};

export const NormalVsThinking: Story = {
  args: { value: 60 },
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      {[25, 50, 75].map((pct) => (
        <div
          key={pct}
          style={{ display: "flex", alignItems: "center", gap: 24 }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 4,
            }}
          >
            <StatusPercentageIcon size={20} value={pct} />
            <span style={{ fontSize: 11 }}>{pct}%</span>
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 4,
            }}
          >
            <StatusPercentageIcon size={20} thinking value={pct} />
            <span style={{ fontSize: 11 }}>{pct}% thinking</span>
          </div>
        </div>
      ))}
    </div>
  ),
  parameters: { controls: { disable: true } },
};

export const Labeled: Story = {
  args: { value: 49, label: "49% of documents and issues complete" },
};

export const Size20: Story = {
  args: { value: 50, size: 20 },
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
      {[0, 25, 50, 75, 100].map((pct) => (
        <div
          key={pct}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
          }}
        >
          <StatusPercentageIcon size={20} value={pct} />
          <span style={{ fontSize: 11 }}>{pct}%</span>
        </div>
      ))}
    </div>
  ),
};

function SixteenPxSwatch({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex max-w-28 flex-col items-center gap-2 text-center">
      {children}
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
}

function DenseRow({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-2 border-b px-2 text-sm last:border-b-0">
      <span className="flex size-4 shrink-0 items-center justify-center">
        {children}
      </span>
      <span className="truncate">{name}</span>
    </div>
  );
}
