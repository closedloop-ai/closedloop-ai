import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import {
  getBarStyle,
  getBucketCost,
  isInteriorGap,
  UNREAD_BAR_STYLE,
} from "./activity-bucket-rendering";
import {
  buildBucketBarLabels,
  getPeakBucketIndex,
  SessionTimelineBarLabels,
} from "./session-timeline-bar-labels";

const meta = {
  title: "Composites v1.0/Agents/Detail/Session Timeline Bar Labels",
  tags: ["deprecated"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof SessionTimelineBarLabels>;

export default meta;
type Story = StoryObj<typeof meta>;

function bucketAt(cost: number, index: number): ActivityBucket {
  const cCache = cost * 0.59;
  const cOut = cost * 0.29;
  return {
    label: `bucket ${index}`,
    cCache,
    cOut,
    cIn: cost - cCache - cOut,
    total: cost > 0 ? 12 : 0,
    toolStart: cost > 0 ? 3 : 0,
    tl0: cost > 0 ? index : null,
    byModel: {},
  };
}

const STAGE_NARROW_WIDTH_PX = 560;

const STAGE_DETAIL_WIDTH_PX = 936;

function BarRailStage({
  buckets,
  caption,
  costsSynthesized = false,
  unreadFromIndex = Number.POSITIVE_INFINITY,
  widthPx = STAGE_NARROW_WIDTH_PX,
}: Readonly<{
  buckets: readonly ActivityBucket[];
  caption: ReactNode;
  costsSynthesized?: boolean;
  unreadFromIndex?: number;
  widthPx?: number;
}>) {
  const maxCost = Math.max(...buckets.map(getBucketCost));
  const labels = buildBucketBarLabels({
    buckets,
    costsSynthesized,
    maxCost,
    unreadFromIndex,
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <p style={{ fontSize: 13, margin: 0, maxWidth: "44rem", opacity: 0.75 }}>
        {caption}
      </p>
      <div className="sd3-actbar" style={{ maxWidth: widthPx }}>
        <div className="sd3-act-head">
          <span className="sd3-act-title">Session Timeline</span>
        </div>
        <div className="sd3-bars2-wrap">
          <SessionTimelineBarLabels
            labels={labels}
            peakIndex={getPeakBucketIndex(buckets)}
          />
          <div className="sd3-bars2">
            {buckets.map((bucket, index) => (
              <StageBar
                bucket={bucket}
                buckets={buckets}
                index={index}
                // biome-ignore lint/suspicious/noArrayIndexKey: positional bar
                key={index}
                maxCost={maxCost}
                unread={index >= unreadFromIndex}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function StageBar({
  bucket,
  buckets,
  index,
  maxCost,
  unread,
}: Readonly<{
  bucket: ActivityBucket;
  buckets: readonly ActivityBucket[];
  index: number;
  maxCost: number;
  unread: boolean;
}>) {
  if (unread) {
    return (
      <div
        aria-hidden
        className={`sd3-bar2 ${UNREAD_BAR_STYLE.barClass}`}
        style={{ height: `${UNREAD_BAR_STYLE.height}%` }}
      />
    );
  }

  const cost = getBucketCost(bucket);
  const bar = getBarStyle(cost, maxCost, isInteriorGap(index, buckets));

  return (
    <div
      aria-hidden
      className={`sd3-bar2 ${bar.barClass}`}
      style={{ height: `${bar.height}%` }}
    >
      {cost > 0 ? (
        <>
          <i
            className="cb-cache"
            style={{ height: `${(bucket.cCache / cost) * 100}%` }}
          />
          <i
            className="cb-out"
            style={{ height: `${(bucket.cOut / cost) * 100}%` }}
          />
          <i
            className="cb-in"
            style={{ height: `${(bucket.cIn / cost) * 100}%` }}
          />
        </>
      ) : null}
    </div>
  );
}

export const MeasuredDollars: Story = {
  render: () => (
    <BarRailStage
      buckets={[1.02, 0.94, 0.21, 0, 0.78, 1.01, 0.34, 0.88].map(bucketAt)}
      caption="Measured dollars: $1.02 rendered whole and centered over its own bar. This is the figure the pre-rail clip reduced to `1.0`."
    />
  ),
};

export const MeasuredSubCent: Story = {
  render: () => (
    <BarRailStage
      buckets={[0.0025, 0.0021, 0.0009, 0, 0.0018, 0.0024].map(bucketAt)}
      caption="Sub-cent strip: four decimals rather than a flattened $0.00. The widest exact label the rail carries — watch for collision with its neighbours."
    />
  ),
};

export const AbbreviatedThousands: Story = {
  render: () => (
    <BarRailStage
      buckets={[1108.86, 980.4, 1201.5, 0, 1044.2, 1150.75].map(bucketAt)}
      caption="Above $1,000 the label abbreviates and marks itself with `~`, so it reads as approximate rather than as a silently rounded exact figure."
    />
  ),
};

export const UnreadTail: Story = {
  render: () => (
    <BarRailStage
      buckets={[1.02, 0.9, 0.44, 0.81, 0, 0, 0, 0].map(bucketAt)}
      caption="Unread tail: the last four buckets were never read, so they draw as the full-height wash and the rail stays blank above them."
      unreadFromIndex={4}
    />
  ),
};

export const SynthesizedCosts: Story = {
  render: () => (
    <BarRailStage
      buckets={[0.004, 0.0035, 0.0012, 0, 0.0028, 0.0015].map(bucketAt)}
      caption="Synthesized costs: the bars still draw at their placeholder heights, but the rail publishes nothing. Compare with the sub-cent strip above, whose identical magnitudes ARE labelled because they were measured."
      costsSynthesized
    />
  ),
};

function denseBuckets(count: number): ActivityBucket[] {
  return Array.from({ length: count }, (_, index) =>
    bucketAt(8.55 + (index % 7) * 3.2, index)
  );
}

export const DenseReportedSession: Story = {
  render: () => (
    <BarRailStage
      buckets={denseBuckets(37)}
      caption="37 priced buckets (a 3h05m session) at the real detail width. Before ISS-5761 this rail printed $8.55$15.3$20.20 … $724.0 in one unreadable run; now it prints the peak alone."
      widthPx={STAGE_DETAIL_WIDTH_PX}
    />
  ),
};

export const DenseBucketCeiling: Story = {
  render: () => (
    <BarRailStage
      buckets={denseBuckets(40)}
      caption="40 buckets — the producer's cap. The rail keeps the peak and nothing else."
      widthPx={STAGE_DETAIL_WIDTH_PX}
    />
  ),
};

export const SparseSpikesAtCeiling: Story = {
  render: () => (
    <BarRailStage
      buckets={Array.from({ length: 40 }, (_, index) =>
        bucketAt(index % 13 === 0 ? 27.75 : 1.2, index)
      )}
      caption="40 columns, three spikes. Every printed label has room, so all three print — each one centred over its own bar, not its neighbour's."
      widthPx={STAGE_DETAIL_WIDTH_PX}
    />
  ),
};

export const DensityThreshold: Story = {
  render: () => (
    <BarRailStage
      buckets={denseBuckets(25)}
      caption="25 priced buckets — the width at which a full rail stops fitting on a real detail panel."
      widthPx={STAGE_DETAIL_WIDTH_PX}
    />
  ),
};
