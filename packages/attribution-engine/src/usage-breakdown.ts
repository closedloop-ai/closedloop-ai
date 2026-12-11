import type { RequestAttribution } from "./attribution.ts";
import type { LedgerRequest } from "./ledger.ts";
import { mergeUnits, splitWhole, tokenKinds } from "./ledger-math.ts";
import type { TokenKind, Units } from "./model.ts";
import type { Allocation } from "./recipient.ts";

export const UsageKind = {
  Own: "own",
  Carry: "carry",
  Setup: "setup",
  Unknown: "unknown",
} as const;
export type UsageKind = (typeof UsageKind)[keyof typeof UsageKind];
export type UsageBreakdown = Partial<Record<UsageKind, Units>>;

export type DailyUnits = {
  utcDay?: string;
  model?: string;
  pricingTier?: string;
  speed?: string;
  serviceTier?: string;
  fullPromptTokens?: number;
  units: Units;
  usageBreakdown: UsageBreakdown;
};

export function assignUsage(
  allocations: readonly Allocation[],
  kind: UsageKind
): Allocation[] {
  return allocations.map((entry) => ({
    ...entry,
    units: { ...entry.units },
    usageBreakdown: { [kind]: { ...entry.units } },
  }));
}

export function mergeUsage(
  target?: UsageBreakdown,
  source?: UsageBreakdown
): UsageBreakdown | undefined {
  if (!source) {
    return target;
  }
  const merged = target ?? {};
  for (const key of usageKinds) {
    const part = source[key];
    if (part) {
      merged[key] ??= {};
      mergeUnits(merged[key], part);
    }
  }
  return merged;
}

export function reconcileUsage(
  allocations: Allocation[],
  request: LedgerRequest,
  rank: readonly number[]
): Allocation[] {
  const parts = {
    [UsageKind.Own]: request.parts.own,
    [UsageKind.Carry]: request.parts.carry,
    [UsageKind.Setup]: request.parts.overhead,
    [UsageKind.Unknown]: {},
  };
  for (const item of allocations) {
    item.usageBreakdown ??= {};
  }
  for (const kind of tokenKinds) {
    if (request.units[kind] !== undefined) {
      reconcileClass(allocations, parts, kind, rank);
    }
  }
  return allocations;
}

function reconcileClass(
  allocations: Allocation[],
  parts: Record<UsageKind, Units>,
  kind: TokenKind,
  rank: readonly number[]
): void {
  const capacity = allocations.map(
    (entry) =>
      (entry.units[kind] ?? 0) -
      usageKinds.reduce(
        (sum, use) => sum + (entry.usageBreakdown?.[use]?.[kind] ?? 0),
        0
      )
  );
  const budgets = usageKinds.map(
    (use) =>
      (parts[use][kind] ?? 0) -
      allocations.reduce(
        (sum, entry) => sum + (entry.usageBreakdown?.[use]?.[kind] ?? 0),
        0
      )
  );
  const remaining = capacity.reduce((sum, value) => sum + value, 0);
  const valid =
    budgets.every((value) => value >= 0) &&
    budgets.reduce((sum, value) => sum + value, 0) <= remaining;
  for (const [index, use] of usageKinds.entries()) {
    const budget = valid ? (budgets[index] ?? 0) : 0;
    const amount =
      use === UsageKind.Unknown
        ? capacity.reduce((sum, value) => sum + value, 0)
        : budget;
    if (amount > 0 || (valid && parts[use][kind] === 0)) {
      applyClass(
        allocations,
        capacity,
        splitWhole(amount, capacity, rank),
        use,
        kind,
        amount === 0
      );
    }
  }
}

function applyClass(
  allocations: Allocation[],
  capacity: number[],
  shares: readonly number[],
  use: UsageKind,
  kind: TokenKind,
  measuredZero: boolean
): void {
  for (const [index, entry] of allocations.entries()) {
    const units = shares[index] ?? 0;
    const breakdown = entry.usageBreakdown;
    if (
      breakdown &&
      (units > 0 || (measuredZero && entry.units[kind] !== undefined))
    ) {
      const bucket = breakdown[use] ?? {};
      bucket[kind] = (bucket[kind] ?? 0) + units;
      breakdown[use] = bucket;
    }
    capacity[index] = (capacity[index] ?? 0) - units;
  }
}

export function totalsByDay(rows: readonly RequestAttribution[]): DailyUnits[] {
  const days = new Map<string, DailyUnits>();
  for (const { request, allocations } of rows) {
    const { day, model, tier, fullPromptTokens, speed, serviceTier } = request;
    const key = JSON.stringify([
      day,
      model,
      tier,
      fullPromptTokens,
      speed,
      serviceTier,
    ]);
    const bucket = days.get(key) ?? {
      utcDay: day,
      model,
      pricingTier: tier,
      ...(speed !== undefined && { speed }),
      ...(serviceTier !== undefined && { serviceTier }),
      fullPromptTokens,
      units: {},
      usageBreakdown: {},
    };
    mergeUnits(bucket.units, request.units);
    for (const allocation of allocations) {
      mergeUsage(bucket.usageBreakdown, allocation.usageBreakdown);
    }
    days.set(key, bucket);
  }
  return [...days.values()];
}

const usageKinds = Object.values(UsageKind);
