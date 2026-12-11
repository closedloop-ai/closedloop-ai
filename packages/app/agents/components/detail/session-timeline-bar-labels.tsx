"use client";

import { hasPositiveCost } from "@repo/api/src/agent-session-filters";
import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import {
  formatBucketBarLabel,
  formatBucketTooltipTotal,
  getBarStyle,
  getBucketCost,
  isInteriorGap,
} from "./activity-bucket-rendering";
import { fitBucketBarLabels } from "./session-timeline-bar-label-fit";

export function SessionTimelineBarLabels({
  labels,
  peakIndex = null,
}: Readonly<{
  labels: readonly (string | null)[];
  peakIndex?: number | null;
}>) {
  const { measured, ref, width } = useContainerWidth<HTMLDivElement>();
  const fitted = fitBucketBarLabels({
    labels,
    peakIndex,
    railWidth: measured ? width : 0,
  });
  return (
    <div aria-hidden className="sd3-bars2-lbls" ref={ref}>
      {fitted.map((label, index) => (
        <span
          className="sd3-bar2-lbl"
          // biome-ignore lint/suspicious/noArrayIndexKey: positional rail cell
          key={index}
        >
          {label}
        </span>
      ))}
    </div>
  );
}

export function buildBucketBarLabels({
  buckets,
  costsSynthesized,
  maxCost,
  unreadFromIndex,
}: Readonly<{
  buckets: readonly ActivityBucket[];
  costsSynthesized: boolean;
  maxCost: number;
  unreadFromIndex: number;
}>): (string | null)[] {
  return buckets.map((bucket, index) => {
    if (costsSynthesized || index >= unreadFromIndex) {
      return null;
    }
    const cost = getBucketCost(bucket);
    const bar = getBarStyle(cost, maxCost, isInteriorGap(index, buckets));
    return bar.showLabel ? formatBucketBarLabel(cost) : null;
  });
}

export function getPeakBucketIndex(
  buckets: readonly ActivityBucket[]
): number | null {
  let peakIndex: number | null = null;
  let peakCost = 0;
  for (const [index, bucket] of buckets.entries()) {
    const cost = getBucketCost(bucket);
    if (cost > peakCost) {
      peakCost = cost;
      peakIndex = index;
    }
  }
  return peakIndex;
}

export function buildBucketAccessibleCosts({
  buckets,
  costsSynthesized,
}: Readonly<{
  buckets: readonly ActivityBucket[];
  costsSynthesized: boolean;
}>): (string | null)[] {
  return buckets.map((bucket) => {
    if (costsSynthesized) {
      return null;
    }
    const cost = getBucketCost(bucket);
    return cost > 0 ? formatBucketTooltipTotal(cost) : null;
  });
}

export function resolveTimelineCostDisclosure({
  costsSynthesized,
  disclosureEnabled,
  synthesized,
}: Readonly<{
  costsSynthesized: boolean;
  disclosureEnabled: boolean;
  synthesized: boolean;
}>): Readonly<{ barCostsUnpublished: boolean; costUnmeasured: boolean }> {
  const costUnmeasured = synthesized && disclosureEnabled;
  return {
    barCostsUnpublished: costUnmeasured || costsSynthesized,
    costUnmeasured,
  };
}

export function hasSynthesizedBucketCosts(
  session: Readonly<{
    activityBuckets?: readonly ActivityBucket[] | null;
    estimatedCost: number | null;
  }>
): boolean {
  const hasPersistedBuckets =
    session.activityBuckets != null && session.activityBuckets.length > 0;
  return !(hasPersistedBuckets || hasPositiveCost(session.estimatedCost));
}
