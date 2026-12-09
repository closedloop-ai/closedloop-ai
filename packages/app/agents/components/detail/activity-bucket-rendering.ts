import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { TraceRowBucketWindow } from "@repo/app/agents/lib/timeline-row-space";
import {
  formatCompact,
  formatCostPrecise,
} from "@repo/app/shared/lib/format-utils";

export function getBucketCost(bucket: ActivityBucket): number {
  return bucket.cIn + bucket.cOut + bucket.cCache;
}

export const BucketJumpBlock = {
  NoTurn: "no-turn",
  NotInReadTranscript: "not-in-read-transcript",
} as const;

export type BucketJumpBlock =
  (typeof BucketJumpBlock)[keyof typeof BucketJumpBlock];

export function getBucketJumpBlock(
  bucket: ActivityBucket,
  isRowInReadTranscript: (
    row: number,
    bucketWindow?: TraceRowBucketWindow
  ) => boolean
): BucketJumpBlock | null {
  if (bucket.tl0 == null) {
    return BucketJumpBlock.NoTurn;
  }
  return isRowInReadTranscript(bucket.tl0, bucket)
    ? null
    : BucketJumpBlock.NotInReadTranscript;
}

export function getBucketButtonLabel(
  bucket: ActivityBucket,
  block: BucketJumpBlock | null = null,
  costLabel: string | null = null
): string {
  const action =
    bucket.tl0 == null || block != null
      ? `Activity bucket ${bucket.label}`
      : `Jump to activity bucket ${bucket.label}`;
  return costLabel == null ? action : `${action}, ${costLabel}`;
}

export function getBucketJumpHint(
  bucket: ActivityBucket,
  block: BucketJumpBlock | null
): string {
  if (block === BucketJumpBlock.NoTurn) {
    return " | nothing to open here";
  }
  if (block === BucketJumpBlock.NotInReadTranscript) {
    return " | not in the transcript on screen";
  }
  return bucket.tl0 == null ? "" : " | click to open in trace";
}

export function getBucketKey(
  bucket: ActivityBucket | undefined,
  index: number
): string {
  if (!bucket) {
    return `missing-bucket-${index}`;
  }
  if (bucket.key) {
    return bucket.key;
  }
  return [
    index,
    bucket.label,
    bucket.tl0 ?? "idle",
    bucket.total,
    bucket.toolStart,
    bucket.cCache,
    bucket.cOut,
    bucket.cIn,
  ].join(":");
}

export const BucketBarClass = {
  Gap: "cb-gap",
  Idle: "idle",
  Stacked: "stacked",
} as const;

export type BucketBarClass =
  (typeof BucketBarClass)[keyof typeof BucketBarClass];

export function getBarStyle(
  cost: number,
  maxCost: number,
  gap: boolean
): { height: number; barClass: BucketBarClass; showLabel: boolean } {
  if (gap) {
    return { height: 4, barClass: BucketBarClass.Gap, showLabel: false };
  }
  if (cost === 0) {
    return { height: 0, barClass: BucketBarClass.Idle, showLabel: false };
  }
  return {
    height: Math.max(
      9,
      Math.round((Math.sqrt(cost) / Math.sqrt(maxCost)) * 100)
    ),
    barClass: BucketBarClass.Stacked,
    showLabel: cost >= maxCost * 0.16,
  };
}

export function isInteriorGap(
  index: number,
  buckets: readonly ActivityBucket[]
): boolean {
  if (getBucketCost(buckets[index]) !== 0) {
    return false;
  }
  let hasBefore = false;
  for (let i = 0; i < index; i++) {
    if (getBucketCost(buckets[i]) > 0) {
      hasBefore = true;
      break;
    }
  }
  if (!hasBefore) {
    return false;
  }
  for (let i = index + 1; i < buckets.length; i++) {
    if (getBucketCost(buckets[i]) > 0) {
      return true;
    }
  }
  return false;
}

export const UNREAD_BAR_STYLE = {
  height: 100,
  barClass: "unread",
  showLabel: false,
} as const;

export const SYNTHESIZED_BAR_CLASS = "synthesized";

export const TIMELINE_SYNTHESIZED_COST_LEGEND =
  "Cost over time wasn't recorded for this session; taller bars saw more activity.";

export const TIMELINE_SYNTHESIZED_COST_TOOLTIP =
  "Cost over time wasn't recorded | taller bars saw more activity";

export const TIMELINE_SYNTHESIZED_IDLE_TOOLTIP =
  "Nothing recorded in this slice";

export function getUnreadFromIndex(
  buckets: readonly ActivityBucket[],
  eventsTruncated: boolean
): number {
  if (!eventsTruncated) {
    return buckets.length;
  }
  for (let index = buckets.length - 1; index >= 0; index--) {
    const bucket = buckets[index];
    if (bucket.total > 0 || getBucketCost(bucket) > 0) {
      return index + 1;
    }
  }
  return 0;
}

export function getBucketReachClass(
  bucket: ActivityBucket,
  disabled = false,
  block: BucketJumpBlock | null = null
): string {
  if (!disabled && block == null && bucket.tl0 != null) {
    return "reach";
  }
  return "";
}

export function getRowPercent(
  activeRow: number | null,
  buckets: readonly ActivityBucket[]
): number {
  if (buckets.length === 0 || activeRow == null) {
    return 0;
  }
  let bucketIndex = 0;
  for (const [index, bucket] of buckets.entries()) {
    if (bucket.tl0 != null && bucket.tl0 <= activeRow) {
      bucketIndex = index;
    }
  }
  return ((bucketIndex + 0.5) / buckets.length) * 100;
}

export function formatBucketBarLabel(cost: number): string {
  if (cost >= BAR_LABEL_ABBREVIATION_FLOOR) {
    return `~$${formatCompact(cost)}`;
  }
  return formatCostPrecise(cost);
}

export function formatBucketTooltipMoney(
  value: number,
  bucketTotal: number
): string {
  if (bucketTotal < 0.01) {
    return formatCostPrecise(value);
  }
  return `$${value < 0.01 ? "0.00" : value.toFixed(2)}`;
}

export function formatBucketTooltipTotal(value: number): string {
  return formatCostPrecise(value);
}

const BAR_LABEL_ABBREVIATION_FLOOR = 1000;
