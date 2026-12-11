import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import {
  TimelineStackGrouping,
  type TimelineStackSegment,
} from "@repo/app/agents/lib/session-timeline-stacks";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { BucketJumpBlock } from "./activity-bucket-rendering";
import { ActivityBucketTooltip } from "./activity-bucket-tooltip";
import { getTooltipAnchor, type TooltipAnchor } from "./viewport-tooltip";

const meta = {
  title: "Composites v1.0/Agents/Detail/Activity Bucket Tooltip",
  tags: ["deprecated"],
  component: ActivityBucketTooltip,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ActivityBucketTooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

function BucketTooltipStage({
  anchor: initialAnchor,
  block,
  bucket,
  caption,
  costsUnpublished = false,
  costUnmeasured = false,
  grouping,
  segments,
}: Readonly<{
  anchor: TooltipAnchor;
  block: BucketJumpBlock | null;
  bucket: ActivityBucket;
  caption: ReactNode;
  costsUnpublished?: boolean;
  costUnmeasured?: boolean;
  grouping?: TimelineStackGrouping;
  segments?: readonly TimelineStackSegment[];
}>) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [anchor, setAnchor] = useState<TooltipAnchor>(initialAnchor);

  useLayoutEffect(() => {
    if (barRef.current) {
      setAnchor(getTooltipAnchor(barRef.current));
    }
  }, []);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        minHeight: "60vh",
        padding: 24,
      }}
    >
      <p style={{ fontSize: 13, margin: 0, maxWidth: "48rem", opacity: 0.75 }}>
        {caption}
      </p>
      <div
        ref={barRef}
        style={{
          background: "var(--muted, #8884)",
          borderRadius: 2,
          height: 64,
          width: 18,
        }}
      />
      <ActivityBucketTooltip
        anchor={anchor}
        block={block}
        bucket={bucket}
        costsUnpublished={costsUnpublished}
        costUnmeasured={costUnmeasured}
        grouping={grouping}
        segments={segments}
      />
    </div>
  );
}

const UNMEASURED_ANCHOR: TooltipAnchor = {
  bottom: 0,
  height: 0,
  left: 0,
  right: 0,
  top: 0,
  width: 0,
};

export const Idle: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: BucketJumpBlock.NoTurn,
    bucket: {
      label: "02:15 – 02:30",
      cIn: 0,
      cOut: 0,
      cCache: 0,
      total: 0,
      toolStart: 0,
      tl0: null,
      byModel: {},
    },
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Idle bucket: no tokens billed, so the card states that in words instead of tabulating zeros."
    />
  ),
};

export const PricedMultiModel: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: null,
    bucket: {
      label: "14:00 – 14:15",
      cIn: 0.64,
      cOut: 2.17,
      cCache: 4.4,
      total: 128,
      toolStart: 31,
      tl0: 412,
      byModel: {
        "claude-opus-4": { cIn: 0.6, cOut: 2.05, cCache: 4.1 },
        "claude-sonnet-4": { cIn: 0.04, cOut: 0.12, cCache: 0.3 },
        "claude-3-5-haiku": { cIn: 0.0002, cOut: 0.0003, cCache: 0.0001 },
      },
    },
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Priced bucket, multi-model: header $7.21 over rows at whole cents. The haiku row flooring to $0.00 is deliberate at this magnitude."
    />
  ),
};

export const SubCentBucket: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: null,
    bucket: {
      label: "09:45 – 10:00",
      cIn: 0.0002,
      cOut: 0.0009,
      cCache: 0.0031,
      total: 3,
      toolStart: 1,
      tl0: 88,
      byModel: {
        "claude-3-5-haiku": { cIn: 0.0002, cOut: 0.0009, cCache: 0.0031 },
      },
    },
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Sub-cent bucket: header and rows must state ONE magnitude. Both use the precise formatter here, so the decomposition adds up to the total above it."
    />
  ),
};

export const UnmeasuredPriced: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: null,
    bucket: {
      label: "14:00 – 14:15",
      cIn: 0.64,
      cOut: 2.17,
      cCache: 4.4,
      total: 128,
      toolStart: 31,
      tl0: 412,
      byModel: {
        "claude-opus-4": { cIn: 0.6, cOut: 2.05, cCache: 4.1 },
        "claude-sonnet-4": { cIn: 0.04, cOut: 0.12, cCache: 0.3 },
        "claude-3-5-haiku": { cIn: 0.0002, cOut: 0.0003, cCache: 0.0001 },
      },
    },
    costUnmeasured: true,
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Synthesized strip, priced bucket: the SAME bucket as PricedMultiModel. Header total and per-model table are both withdrawn; the measured event and tool-call counts stay."
    />
  ),
};

export const UnmeasuredIdle: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: BucketJumpBlock.NoTurn,
    bucket: {
      label: "02:15 – 02:30",
      cIn: 0,
      cOut: 0,
      cCache: 0,
      total: 0,
      toolStart: 0,
      tl0: null,
      byModel: {},
    },
    costUnmeasured: true,
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Synthesized strip, empty bucket: the transcript caught no turn here, which is a real observation — so this says that, without the measured line's 'no tokens billed' billing claim."
    />
  ),
};

export const UnpublishedPriced: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: null,
    bucket: {
      label: "14:00 – 14:15",
      cIn: 0.64,
      cOut: 2.17,
      cCache: 4.4,
      total: 128,
      toolStart: 31,
      tl0: 412,
      byModel: {
        "claude-opus-4": { cIn: 0.6, cOut: 2.05, cCache: 4.1 },
        "claude-sonnet-4": { cIn: 0.04, cOut: 0.12, cCache: 0.3 },
      },
    },
    costsUnpublished: true,
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Synthesized costs, disclosure flag off: no header total and no table, and no sentence either — the withdrawal is ungated, the copy explaining it is not."
    />
  ),
};

export const UnpublishedIdle: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: BucketJumpBlock.NoTurn,
    bucket: {
      label: "02:15 – 02:30",
      cIn: 0,
      cOut: 0,
      cCache: 0,
      total: 0,
      toolStart: 0,
      tl0: null,
      byModel: {},
    },
    costsUnpublished: true,
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Synthesized costs, disclosure flag off, empty bucket: no figure and no sentence, but the measured 0 events | 0 tool calls still says the slice was quiet."
    />
  ),
};

export const GroupedByModel: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: null,
    bucket: {
      label: "14:00 – 14:15",
      cIn: 0.64,
      cOut: 2.17,
      cCache: 4.4,
      total: 128,
      toolStart: 31,
      tl0: 412,
      byModel: {
        "claude-opus-4": { cIn: 0.6, cOut: 2.05, cCache: 4.1 },
        "claude-sonnet-4": { cIn: 0.04, cOut: 0.12, cCache: 0.3 },
      },
    },
    grouping: TimelineStackGrouping.Model,
    segments: [
      {
        colorVar: "var(--chart-1)",
        key: "claude-opus-4",
        label: "claude-opus-4",
        value: 6.75,
      },
      {
        colorVar: "var(--chart-2)",
        key: "claude-sonnet-4",
        label: "claude-sonnet-4",
        value: 0.46,
      },
    ],
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Group by model: two columns, header named for the dimension, and the two rows sum to the $7.21 header."
    />
  ),
};

export const UnpublishedGroupedByModel: Story = {
  args: {
    anchor: UNMEASURED_ANCHOR,
    block: null,
    bucket: {
      label: "14:00 – 14:15",
      cIn: 0.64,
      cOut: 2.17,
      cCache: 4.4,
      total: 128,
      toolStart: 31,
      tl0: 412,
      byModel: {
        "claude-opus-4": { cIn: 0.6, cOut: 2.05, cCache: 4.1 },
        "claude-sonnet-4": { cIn: 0.04, cOut: 0.12, cCache: 0.3 },
      },
    },
    costsUnpublished: true,
    grouping: TimelineStackGrouping.Model,
    segments: [
      {
        colorVar: "var(--chart-1)",
        key: "claude-opus-4",
        label: "claude-opus-4",
        value: 6.75,
      },
      {
        colorVar: "var(--chart-2)",
        key: "claude-sonnet-4",
        label: "claude-sonnet-4",
        value: 0.46,
      },
    ],
  },
  render: (args) => (
    <BucketTooltipStage
      {...args}
      caption="Group by model, costs unpublished: one column, not two — every swatch and label survives, and only the money comes off."
    />
  ),
};
