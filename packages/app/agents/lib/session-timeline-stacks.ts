import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { BasicUser } from "@repo/api/src/types/user";
import { getUserDisplayName } from "../../shared/lib/user-utils";
import { resolveSessionOwner, type SessionOwnerSubject } from "./session-owner";

export const TimelineStackGrouping = {
  TokenType: "token-type",
  Model: "model",
  Owner: "owner",
} as const;

export type TimelineStackGrouping =
  (typeof TimelineStackGrouping)[keyof typeof TimelineStackGrouping];

export const TIMELINE_STACK_GROUPINGS: readonly {
  readonly label: string;
  readonly value: TimelineStackGrouping;
}[] = [
  { label: "Token Type", value: TimelineStackGrouping.TokenType },
  { label: "Model", value: TimelineStackGrouping.Model },
  { label: "Session Owner", value: TimelineStackGrouping.Owner },
];

export type TimelineStackSegment = {
  readonly colorVar: string;
  readonly key: string;
  readonly label: string;
  readonly value: number;
};

export const UNKNOWN_OWNER_LABEL = "Unknown owner";

export const UNKNOWN_MODEL_LABEL = "Unknown model";

const TOKEN_TYPE_SEGMENTS = [
  { colorVar: "var(--chart-3)", key: "cache", label: "Cache" },
  { colorVar: "var(--chart-2)", key: "output", label: "Output" },
  { colorVar: "var(--chart-1)", key: "input", label: "Input" },
] as const;

const MODEL_FALLBACK_COLOR_VAR = "var(--chart-1)";
const MODEL_COLOR_SLOTS = 5;

export function getTimelineStackGroupingLabel(
  grouping: TimelineStackGrouping
): string {
  return (
    TIMELINE_STACK_GROUPINGS.find((option) => option.value === grouping)
      ?.label ?? "Group"
  );
}

export function buildTimelineModelColors(
  buckets: readonly ActivityBucket[]
): ReadonlyMap<string, string> {
  const models = new Set<string>();
  for (const bucket of buckets) {
    for (const model of Object.keys(bucket.byModel)) {
      models.add(model);
    }
  }
  return new Map(
    [...models]
      .sort()
      .map((model, index) => [
        model,
        `var(--chart-${(index % MODEL_COLOR_SLOTS) + 1})`,
      ])
  );
}

export function buildTimelineStacks({
  buckets,
  grouping,
  modelColors,
  ownerLabel,
}: {
  buckets: readonly ActivityBucket[];
  grouping: TimelineStackGrouping;
  modelColors: ReadonlyMap<string, string>;
  ownerLabel: string;
}): TimelineStackSegment[][] {
  return buckets.map((bucket) =>
    buildColumnStack({
      bucket,
      grouping,
      modelColors,
      ownerLabel,
    })
  );
}

function buildColumnStack({
  bucket,
  grouping,
  modelColors,
  ownerLabel,
}: {
  bucket: ActivityBucket;
  grouping: TimelineStackGrouping;
  modelColors: ReadonlyMap<string, string>;
  ownerLabel: string;
}): TimelineStackSegment[] {
  const cost = bucket.cIn + bucket.cOut + bucket.cCache;
  if (cost <= 0) {
    return [];
  }
  if (grouping === TimelineStackGrouping.TokenType) {
    return buildTokenTypeStack(bucket);
  }
  if (grouping === TimelineStackGrouping.Model) {
    return buildModelStack(bucket, modelColors);
  }
  return [
    {
      colorVar: MODEL_FALLBACK_COLOR_VAR,
      key: "owner",
      label: ownerLabel,
      value: cost,
    },
  ];
}

function buildTokenTypeStack(bucket: ActivityBucket): TimelineStackSegment[] {
  const values: Record<string, number> = {
    cache: bucket.cCache,
    input: bucket.cIn,
    output: bucket.cOut,
  };
  return TOKEN_TYPE_SEGMENTS.map((segment) => ({
    ...segment,
    value: values[segment.key] ?? 0,
  })).filter((segment) => segment.value > 0);
}

function buildModelStack(
  bucket: ActivityBucket,
  modelColors: ReadonlyMap<string, string>
): TimelineStackSegment[] {
  return Object.entries(bucket.byModel)
    .map(([model, costs]) => ({
      colorVar: modelColors.get(model) ?? MODEL_FALLBACK_COLOR_VAR,
      key: model,
      label: model,
      value: costs.cIn + costs.cOut + costs.cCache,
    }))
    .filter((segment) => segment.value > 0)
    .sort((left, right) => left.key.localeCompare(right.key));
}

export function buildTimelineTokenTypeStacks(
  buckets: readonly ActivityBucket[]
): TimelineStackSegment[][] {
  return buckets.map((bucket) => {
    const cost = bucket.cIn + bucket.cOut + bucket.cCache;
    if (cost <= 0) {
      return [];
    }
    return buildTokenTypeStack(bucket);
  });
}

export function resolveTimelineOwnerLabel(
  session: SessionOwnerSubject<BasicUser>
): string {
  const owner = resolveSessionOwner(session);
  return owner ? getUserDisplayName(owner) : UNKNOWN_OWNER_LABEL;
}
