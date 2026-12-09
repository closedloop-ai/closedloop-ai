import {
  StatusDot,
  ToneBadge,
} from "@repo/design-system/components/ui/primitives/status-badge";
import type { Tone } from "@repo/design-system/components/ui/types";
import type { Meta, StoryObj } from "@storybook/react";

const TONES: readonly Tone[] = [
  "default",
  "success",
  "warning",
  "danger",
  "info",
  "accent",
  "muted",
];

const ToneBadgeGallery = () => (
  <div className="space-y-6">
    <div className="flex flex-wrap gap-2">
      <ToneBadge label="Default" tone="default" />
      <ToneBadge label="Success" pulse tone="success" />
      <ToneBadge label="Warning" tone="warning" />
      <ToneBadge label="Danger" tone="danger" />
      <ToneBadge label="Info" tone="info" />
      <ToneBadge label="Accent" tone="accent" />
      <ToneBadge label="Muted" tone="muted" />
    </div>

    <div className="flex flex-wrap items-center gap-4">
      {TONES.map((tone) => (
        <span className="flex items-center gap-1.5 text-xs" key={tone}>
          <StatusDot tone={tone} />
          {tone}
        </span>
      ))}
    </div>

    <div className="flex flex-wrap items-center gap-2">
      <ToneBadge label="Active" pulseRing tone="success" />
      <ToneBadge label="Running" pulseRing tone="info" />
      <ToneBadge label="Active" pulse tone="success" />
    </div>

    <div className="flex flex-wrap items-center gap-2">
      <ToneBadge label="Awaiting input" tone="warning" />
      <ToneBadge label="Local only" tone="muted" />
      <ToneBadge label="+2" showDot={false} tone="muted" />
    </div>

    <div className="flex flex-wrap items-center gap-4">
      {TONES.map((tone) => (
        <span className="flex items-center gap-1.5 text-xs" key={tone}>
          <StatusDot pulse tone={tone} />
          {tone} pulse
        </span>
      ))}
    </div>

    <div className="flex flex-wrap items-center gap-4">
      <span className="flex items-center gap-1.5 text-info text-xs">
        <StatusDot />
        inherits `bg-current`
      </span>
      <span className="flex items-center gap-1.5 text-destructive text-xs">
        <StatusDot pulse />
        inherits, pulsing
      </span>
    </div>
  </div>
);

const meta = {
  title: "Primitives v1.0/Feedback & Status/Status Badge",
  component: ToneBadgeGallery,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof ToneBadgeGallery>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => <ToneBadge label="Default" tone="default" />,
};

export const AllTones: Story = {
  tags: ["!manifest"],
  parameters: { controls: { disable: true } },
};
