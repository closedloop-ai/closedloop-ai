import { isSubscriptionBillingMode } from "./types/billing-mode.ts";
import { SESSION_STATUS, type SessionStatus } from "./types/session-status.ts";

export type SessionCostBucketId =
  | "under_1"
  | "from_1_to_10"
  | "from_10_to_50"
  | "from_50";

export type SessionCostBucket = {
  id: SessionCostBucketId;
  label: string;
  minCost: number;
  maxCost: number | null;
};

export const SESSION_COST_BUCKETS: readonly SessionCostBucket[] = [
  { id: "under_1", label: "≤ $1", minCost: 0, maxCost: 1 },
  { id: "from_1_to_10", label: "$1 to $10", minCost: 1, maxCost: 10 },
  { id: "from_10_to_50", label: "$10 to $50", minCost: 10, maxCost: 50 },
  { id: "from_50", label: "$50+", minCost: 50, maxCost: null },
];

const SESSION_COST_BUCKET_BY_ID = new Map<string, SessionCostBucket>(
  SESSION_COST_BUCKETS.map((bucket) => [bucket.id, bucket])
);

export function getSessionCostBucket(
  id: string
): SessionCostBucket | undefined {
  return SESSION_COST_BUCKET_BY_ID.get(id);
}

const DISPLAYED_COST_FRACTION_DIGITS = 2;

const DISPLAYED_COST_FORMATTER = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: DISPLAYED_COST_FRACTION_DIGITS,
  maximumFractionDigits: DISPLAYED_COST_FRACTION_DIGITS,
  useGrouping: false,
});

export function roundDisplayedCost(cost: number): number {
  return Number(DISPLAYED_COST_FORMATTER.format(cost));
}

const HALF_DISPLAYED_COST_UNIT = 0.5 / 10 ** DISPLAYED_COST_FRACTION_DIGITS;

export function costBucketRawBounds(bucket: SessionCostBucket): {
  gte: number;
  lt: number | null;
} {
  return {
    gte:
      bucket.minCost === 0
        ? -HALF_DISPLAYED_COST_UNIT
        : bucket.minCost + HALF_DISPLAYED_COST_UNIT,
    lt:
      bucket.maxCost === null
        ? null
        : bucket.maxCost + HALF_DISPLAYED_COST_UNIT,
  };
}

export function matchesCostBucket(cost: number, bucketId: string): boolean {
  const bucket = SESSION_COST_BUCKET_BY_ID.get(bucketId);
  if (!bucket) {
    return false;
  }
  const displayed = roundDisplayedCost(cost);
  const aboveLower =
    bucket.minCost === 0
      ? displayed >= bucket.minCost
      : displayed > bucket.minCost;
  const belowUpper = bucket.maxCost === null || displayed <= bucket.maxCost;
  return aboveLower && belowUpper;
}

export type SessionCostSignals = SessionSubstantiveCounts & {
  estimatedCost: number | null;
  billingMode?: string | null;
};

function sessionCostReflectsWork(signals: SessionCostSignals): boolean {
  if (hasPositiveCost(signals.estimatedCost)) {
    return true;
  }
  return isSubstantiveSession(signals);
}

export function sessionCostIsNumeric(signals: SessionCostSignals): boolean {
  if (!sessionCostReflectsWork(signals)) {
    return false;
  }
  if (isSubscriptionBillingMode(signals.billingMode)) {
    return true;
  }
  return hasPositiveCost(signals.estimatedCost);
}

export const SESSION_UNKNOWN_COST_BUCKET_ID = "unknown" as const;
export type SessionUnknownCostBucketId = typeof SESSION_UNKNOWN_COST_BUCKET_ID;

export type SessionCostFilterId =
  | SessionCostBucketId
  | SessionUnknownCostBucketId;

export function matchesUnknownCost(signals: SessionCostSignals): boolean {
  return !sessionCostIsNumeric(signals);
}

export function costFilterIncludesUnknown(
  costFilters: readonly string[] | undefined
): boolean {
  return costFilters?.includes(SESSION_UNKNOWN_COST_BUCKET_ID) ?? false;
}

export type SessionCostFilterOption = {
  id: SessionCostFilterId;
  label: string;
};

export const SESSION_COST_FILTER_OPTIONS: readonly SessionCostFilterOption[] = [
  ...SESSION_COST_BUCKETS.map(
    (bucket): SessionCostFilterOption => ({
      id: bucket.id,
      label: bucket.label,
    })
  ),
  { id: SESSION_UNKNOWN_COST_BUCKET_ID, label: "Unknown" },
];

const SESSION_COST_FILTER_ID_SET: ReadonlySet<string> = new Set(
  SESSION_COST_FILTER_OPTIONS.map((option) => option.id)
);

export function isExhaustiveCostFilter(
  costFilters: readonly string[] | undefined
): boolean {
  if (!costFilters || costFilters.length < SESSION_COST_FILTER_ID_SET.size) {
    return false;
  }
  const selected = new Set(costFilters);
  for (const id of SESSION_COST_FILTER_ID_SET) {
    if (!selected.has(id)) {
      return false;
    }
  }
  return true;
}

export type SessionChangeCounts = {
  linesAdded?: number | null;
  linesRemoved?: number | null;
  filesChanged?: number | null;
};

export function sessionHasChanges(counts: SessionChangeCounts): boolean {
  return (
    (counts.filesChanged ?? 0) > 0 ||
    (counts.linesAdded ?? 0) > 0 ||
    (counts.linesRemoved ?? 0) > 0
  );
}

export type SessionSubstantiveCounts = {
  turns?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  toolUseCount?: number | null;
  componentInvocationCount?: number | null;
};

export function isSubstantiveSession(
  counts: SessionSubstantiveCounts
): boolean {
  const totalTokens =
    (counts.inputTokens ?? 0) +
    (counts.outputTokens ?? 0) +
    (counts.cacheReadTokens ?? 0) +
    (counts.cacheWriteTokens ?? 0);
  return (
    (counts.turns ?? 0) > 0 ||
    totalTokens > 0 ||
    (counts.toolUseCount ?? 0) > 0 ||
    (counts.componentInvocationCount ?? 0) > 0
  );
}

export const SESSION_QUALITY_VALUES = ["substantive", "idle", "all"] as const;
export type SessionQuality = (typeof SESSION_QUALITY_VALUES)[number];
export const DEFAULT_SESSION_QUALITY: SessionQuality = "all";

export function isSessionVisibleForQuality(
  isSubstantive: boolean,
  quality: SessionQuality
): boolean {
  switch (quality) {
    case "substantive":
      return isSubstantive;
    case "idle":
      return !isSubstantive;
    case "all":
      return true;
    default: {
      const exhaustive: never = quality;
      return exhaustive;
    }
  }
}

export function resolveSessionQuality(
  quality: SessionQuality | null | undefined
): SessionQuality {
  return quality ?? DEFAULT_SESSION_QUALITY;
}

export const SessionChangePresenceId = {
  HasChanges: "has_changes",
  NoChanges: "no_changes",
} as const;
export type SessionChangePresenceId =
  (typeof SessionChangePresenceId)[keyof typeof SessionChangePresenceId];

export type SessionFilterToggleOption<TId extends string> = {
  id: TId;
  label: string;
};

export const SESSION_CHANGE_PRESENCE_OPTIONS: readonly SessionFilterToggleOption<SessionChangePresenceId>[] =
  [
    { id: SessionChangePresenceId.HasChanges, label: "Has changes" },
    { id: SessionChangePresenceId.NoChanges, label: "No changes" },
  ];

export function matchesChangePresence(
  hasChanges: boolean,
  optionId: string
): boolean {
  if (optionId === SessionChangePresenceId.HasChanges) {
    return hasChanges;
  }
  if (optionId === SessionChangePresenceId.NoChanges) {
    return !hasChanges;
  }
  return false;
}

export const SessionPrAssociationId = {
  HasPr: "has_pr",
  NoPr: "no_pr",
} as const;
export type SessionPrAssociationId =
  (typeof SessionPrAssociationId)[keyof typeof SessionPrAssociationId];

export const SESSION_PR_ASSOCIATION_OPTIONS: readonly SessionFilterToggleOption<SessionPrAssociationId>[] =
  [
    { id: SessionPrAssociationId.HasPr, label: "Has PR" },
    { id: SessionPrAssociationId.NoPr, label: "No PR" },
  ];

export function matchesPrAssociation(
  hasPr: boolean,
  optionId: string
): boolean {
  if (optionId === SessionPrAssociationId.HasPr) {
    return hasPr;
  }
  if (optionId === SessionPrAssociationId.NoPr) {
    return !hasPr;
  }
  return false;
}

export const SESSION_STATUS_FILTER_VALUES: readonly SessionStatus[] = [
  SESSION_STATUS.ACTIVE,
  SESSION_STATUS.INACTIVE,
  SESSION_STATUS.ERROR,
];

export function hasPositiveCost(estimatedCost: number | null): boolean {
  return estimatedCost !== null && estimatedCost > 0;
}
