import type { Meta, StoryObj } from "@storybook/react";
import { useLayoutEffect, useRef, useState } from "react";
import { expect } from "storybook/test";
import {
  getTimelineTooltipAnchor,
  type TooltipAnchor,
  useViewportTooltipStyle,
  ViewportTooltipPortal,
} from "./viewport-tooltip";

const TooltipAnchorPreset = {
  LeftEdge: "leftEdge",
  RightEdge: "rightEdge",
  Roomy: "roomy",
  TopEdge: "topEdge",
} as const;
type TooltipAnchorPreset =
  (typeof TooltipAnchorPreset)[keyof typeof TooltipAnchorPreset];

const BAR_WIDTH = 18;
const BAR_HEIGHT = 64;

const UNMEASURED_ANCHOR: TooltipAnchor = {
  bottom: 0,
  height: 0,
  left: 0,
  right: 0,
  top: 0,
  width: 0,
};

function barAnchor(left: number, top: number): TooltipAnchor {
  return {
    bottom: top + BAR_HEIGHT,
    height: BAR_HEIGHT,
    left,
    right: left + BAR_WIDTH,
    top,
    width: BAR_WIDTH,
  };
}

const ANCHOR_PRESETS: Readonly<
  Record<TooltipAnchorPreset, (width: number, height: number) => TooltipAnchor>
> = {
  [TooltipAnchorPreset.LeftEdge]: (_width, height) =>
    barAnchor(0, Math.round(height / 2)),
  [TooltipAnchorPreset.RightEdge]: (width, height) =>
    barAnchor(width - BAR_WIDTH, Math.round(height / 2)),
  [TooltipAnchorPreset.Roomy]: (width, height) =>
    barAnchor(Math.round(width / 2 - BAR_WIDTH / 2), Math.round(height / 2)),
  [TooltipAnchorPreset.TopEdge]: (width) =>
    barAnchor(Math.round(width / 2 - BAR_WIDTH / 2), 8),
};

const PLACEMENT_READOUT = "[data-readout='placement']";
const VISIBILITY_READOUT = "[data-readout='visibility']";

const SHORT_ROWS = ["claude-opus-4  ·  $6.75", "claude-sonnet-4  ·  $0.46"];

const TALL_ROWS = Array.from(
  { length: 40 },
  (_entry, index) => `bucket ${String(index).padStart(2, "0")}  ·  $0.0${index}`
);

function ViewportTooltipDemo({
  attached = true,
  caption,
  label,
  preset,
  rows = SHORT_ROWS,
}: Readonly<{
  attached?: boolean;
  caption: string;
  label: string;
  preset: TooltipAnchorPreset;
  rows?: readonly string[];
}>) {
  const [anchor, setAnchor] = useState<TooltipAnchor>(UNMEASURED_ANCHOR);
  const { placement, ref, style } = useViewportTooltipStyle(anchor);

  useLayoutEffect(() => {
    setAnchor(
      ANCHOR_PRESETS[preset](globalThis.innerWidth, globalThis.innerHeight)
    );
  }, [preset]);

  return (
    <div className="flex flex-col gap-3 p-6">
      <p className="max-w-2xl text-muted-foreground text-sm">{caption}</p>
      <dl className="grid max-w-xs grid-cols-2 gap-x-4 text-xs">
        <dt className="text-muted-foreground">placement</dt>
        <dd data-readout="placement">{placement}</dd>
        <dt className="text-muted-foreground">visibility</dt>
        <dd data-readout="visibility">{String(style.visibility)}</dd>
      </dl>
      <div
        aria-hidden
        style={{
          border: "2px solid var(--primary)",
          borderRadius: 2,
          height: anchor.height,
          left: anchor.left,
          pointerEvents: "none",
          position: "fixed",
          top: anchor.top,
          width: anchor.width,
        }}
      />
      <ViewportTooltipPortal>
        <div
          className="sd3-tip"
          data-placement={placement}
          ref={attached ? ref : undefined}
          style={style}
        >
          <div className="sd3-tip-h">
            <b>{label}</b>
          </div>
          {rows.map((row) => (
            <div className="sd3-tip-meta" key={row}>
              {row}
            </div>
          ))}
        </div>
      </ViewportTooltipPortal>
    </div>
  );
}

const meta = {
  title: "Composites v1.0/Agents/Detail/Viewport Tooltip",
  tags: ["deprecated"],
  component: ViewportTooltipDemo,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ViewportTooltipDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AbovePreferred: Story = {
  args: {
    caption:
      "Room above the control, so the card takes the preferred placement and leaves the strip itself uncovered.",
    label: "14:00 - 14:15",
    preset: TooltipAnchorPreset.Roomy,
  },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector<HTMLElement>(PLACEMENT_READOUT)
    ).toHaveTextContent("above");
  },
};

export const BelowNearTopEdge: Story = {
  args: {
    caption:
      "No room above: the preferred placement would leave the card off screen, so it flips below the control.",
    label: "00:00 - 00:15",
    preset: TooltipAnchorPreset.TopEdge,
  },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector<HTMLElement>(PLACEMENT_READOUT)
    ).toHaveTextContent("below");
  },
};

export const ClampedToLeftEdge: Story = {
  args: {
    caption:
      "Control flush with the left edge: centring would push half the card off screen, so it clamps to the 12px gutter.",
    label: "First bucket",
    preset: TooltipAnchorPreset.LeftEdge,
  },
};

export const ClampedToRightEdge: Story = {
  args: {
    caption:
      "Control flush with the right edge, which is where the production strip's last bucket sits and where the widest cards overhang.",
    label: "Last bucket",
    preset: TooltipAnchorPreset.RightEdge,
  },
};

export const TallerThanViewport: Story = {
  args: {
    caption:
      "A card taller than the window: the head stays clamped on screen and the body scrolls, rather than the card running off the bottom.",
    label: "40 buckets",
    preset: TooltipAnchorPreset.Roomy,
    rows: TALL_ROWS,
  },
};

export const HiddenBeforeMeasurement: Story = {
  args: {
    attached: false,
    caption:
      "Pre-measurement: the card is rendered but hidden until the hook has measured it, so a hover never shows it jumping into position.",
    label: "Never painted",
    preset: TooltipAnchorPreset.Roomy,
  },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector<HTMLElement>(VISIBILITY_READOUT)
    ).toHaveTextContent("hidden");
  },
};

export const ReachColumnAnchor: Story = {
  args: {
    caption:
      "Column hit target: the readout hangs off the outlined column the pointer actually lights up, not off the short bar at its foot.",
    label: "Quiet bucket",
    preset: TooltipAnchorPreset.Roomy,
  },
  parameters: {
    controls: { include: ["caption", "label"] },
  },
  render: (args) => (
    <ReachAnchorStage caption={args.caption} label={args.label} />
  ),
};

const STRIP_HEIGHT = 120;
const STRIP_PADDING_TOP = 16;

const SHORT_BAR_HEIGHT = 14;

function ReachAnchorStage({
  caption,
  label,
}: Readonly<{ caption: string; label: string }>) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [anchor, setAnchor] = useState<TooltipAnchor>(UNMEASURED_ANCHOR);
  const { placement, ref, style } = useViewportTooltipStyle(anchor);

  useLayoutEffect(() => {
    if (barRef.current) {
      setAnchor(getTimelineTooltipAnchor(barRef.current));
    }
  }, []);

  return (
    <div className="flex flex-col gap-3 p-6">
      <p className="max-w-2xl text-muted-foreground text-sm">{caption}</p>
      <div
        style={{
          alignItems: "flex-end",
          display: "flex",
          height: STRIP_HEIGHT,
          paddingTop: STRIP_PADDING_TOP,
        }}
      >
        <div
          className="reach"
          ref={barRef}
          style={{
            background: "var(--muted)",
            borderRadius: 2,
            height: SHORT_BAR_HEIGHT,
            width: BAR_WIDTH,
          }}
        />
      </div>
      <div
        aria-hidden
        style={{
          border: "2px solid var(--primary)",
          borderRadius: 2,
          height: anchor.height,
          left: anchor.left,
          pointerEvents: "none",
          position: "fixed",
          top: anchor.top,
          width: anchor.width,
        }}
      />
      <ViewportTooltipPortal>
        <div
          className="sd3-tip"
          data-placement={placement}
          ref={ref}
          style={style}
        >
          <div className="sd3-tip-h">
            <b>{label}</b>
          </div>
          <div className="sd3-tip-meta">0 events | 0 tool calls</div>
        </div>
      </ViewportTooltipPortal>
    </div>
  );
}
