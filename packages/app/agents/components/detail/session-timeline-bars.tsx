"use client";

import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { TimelineStackSegment } from "@repo/app/agents/lib/session-timeline-stacks";
import type { TraceRowBucketWindow } from "@repo/app/agents/lib/timeline-row-space";
import type { TraceScrollOutcome } from "@repo/app/agents/lib/trace-scroll-target";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { SESSION_TIMELINE_RESOLVABLE_REACH_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { cn } from "@repo/design-system/lib/utils";
import {
  BucketBarClass,
  type BucketJumpBlock,
  getBarStyle,
  getBucketButtonLabel,
  getBucketCost,
  getBucketKey,
  getBucketReachClass,
  isInteriorGap,
  SYNTHESIZED_BAR_CLASS,
  UNREAD_BAR_STYLE,
} from "./activity-bucket-rendering";
import {
  getTimelineTooltipAnchor,
  type TooltipAnchor,
} from "./viewport-tooltip";

export function SessionTimelineBars({
  accessibleCosts,
  buckets,
  costUnmeasured,
  disabled,
  hoverIndex,
  jumpBlocks,
  maxCost,
  onHover,
  onJump,
  stacks = null,
  unreadFromIndex,
}: Readonly<{
  accessibleCosts: readonly (string | null)[];
  buckets: readonly ActivityBucket[];
  costUnmeasured: boolean;
  disabled: boolean;
  hoverIndex: number | null;
  jumpBlocks: readonly (BucketJumpBlock | null)[];
  maxCost: number;
  onHover: (hover: { anchor: TooltipAnchor; index: number } | null) => void;
  onJump: (
    row: number | null,
    flash?: boolean,
    missingRowOutcome?: TraceScrollOutcome,
    bucketWindow?: TraceRowBucketWindow
  ) => void;
  stacks?: readonly TimelineStackSegment[][] | null;
  unreadFromIndex: number;
}>) {
  const resolvableReachEnabled = useFeatureFlagEnabledOptional(
    SESSION_TIMELINE_RESOLVABLE_REACH_FEATURE_FLAG_KEY
  );
  return (
    <div className="sd3-bars2">
      {buckets.map((bucket, index) => {
        const cost = getBucketCost(bucket);
        const gap = isInteriorGap(index, buckets);
        if (index >= unreadFromIndex) {
          return (
            <div
              aria-hidden
              className={cn("sd3-bar2", UNREAD_BAR_STYLE.barClass)}
              key={getBucketKey(bucket, index)}
              style={{ height: `${UNREAD_BAR_STYLE.height}%` }}
            />
          );
        }
        const bar = getBarStyle(cost, maxCost, gap);
        const block = jumpBlocks[index] ?? null;
        return (
          <button
            aria-disabled={block != null}
            aria-label={getBucketButtonLabel(
              bucket,
              block,
              accessibleCosts[index] ?? null
            )}
            className={cn(
              "sd3-bar2",
              bar.barClass,
              hoverIndex === index && "hot",
              costUnmeasured &&
                bar.barClass === BucketBarClass.Stacked &&
                SYNTHESIZED_BAR_CLASS,
              getBucketReachClass(
                bucket,
                disabled,
                resolvableReachEnabled ? block : null
              ),
              block != null && "no-jump"
            )}
            disabled={disabled}
            key={getBucketKey(bucket, index)}
            onClick={() => onJump(bucket.tl0, true, undefined, bucket)}
            onMouseEnter={(event) =>
              onHover({
                anchor: getTimelineTooltipAnchor(event.currentTarget),
                index,
              })
            }
            onMouseLeave={() => onHover(null)}
            style={{ height: `${bar.height}%` }}
            type="button"
          >
            {renderBarStack({
              cost,
              costUnmeasured,
              segments: stacks?.[index] ?? null,
              stackedBucket: bucket,
            })}
          </button>
        );
      })}
    </div>
  );
}

function renderBarStack({
  cost,
  costUnmeasured,
  segments,
  stackedBucket,
}: {
  cost: number;
  costUnmeasured: boolean;
  segments: readonly TimelineStackSegment[] | null;
  stackedBucket: ActivityBucket;
}) {
  if (cost <= 0 || costUnmeasured) {
    return null;
  }
  if (segments) {
    return segments.map((segment) => (
      <i
        key={segment.key}
        style={{
          background: segment.colorVar,
          height: `${(segment.value / cost) * 100}%`,
        }}
      />
    ));
  }
  return (
    <>
      <i
        className="cb-cache"
        style={{ height: `${(stackedBucket.cCache / cost) * 100}%` }}
      />
      <i
        className="cb-out"
        style={{ height: `${(stackedBucket.cOut / cost) * 100}%` }}
      />
      <i
        className="cb-in"
        style={{ height: `${(stackedBucket.cIn / cost) * 100}%` }}
      />
    </>
  );
}
