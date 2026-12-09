import { sessionCostAggregateSchema } from "@repo/api/src/types/session-cost-aggregate";
import { formatCostPreciseOrDash, formatNumber } from "./format-utils";
import { type MatchingTotal, MatchingTotalPhase } from "./matching-total";

/**
 * ISS-14615: the one amount contract the session cost card reads on every
 * list and Project view. `Complete` is a figure over the whole matching
 * population, a measured `$0.00` included. `Partial` is the known subtotal of
 * the members whose cost is known, with how many of the population that is.
 * `Unavailable` is a read that failed, a population no member of which has a
 * known cost, or a producer that sent nothing usable. `Pending` is still read.
 *
 * The amount is whatever the canonical cloud allocation ledger returned
 * (Marisol Ashgrove, 2026-11-30: "14615 and 14621 can be implemented now
 * assuming Cosimo lands 14536 to make the data correct"), never re-derived or
 * withheld on a coverage check here.
 */
export const SessionCostPhase = {
  Pending: "pending",
  Unavailable: "unavailable",
  Partial: "partial",
  Complete: "complete",
} as const;
export type SessionCostPhase =
  (typeof SessionCostPhase)[keyof typeof SessionCostPhase];

/** How much of the population a partial amount covers. */
export type SessionCostCoverage = {
  measuredCount: number;
  populationCount: number;
};

export type SessionCost =
  | { phase: typeof SessionCostPhase.Pending }
  | { phase: typeof SessionCostPhase.Unavailable }
  | { phase: typeof SessionCostPhase.Complete; amountUsd: number }
  | {
      phase: typeof SessionCostPhase.Partial;
      amountUsd: number;
      coverage: SessionCostCoverage;
    };

export const SESSION_COST_PENDING: SessionCost = {
  phase: SessionCostPhase.Pending,
};

export const SESSION_COST_UNAVAILABLE: SessionCost = {
  phase: SessionCostPhase.Unavailable,
};

/**
 * Resolve an aggregate cost read into the contract.
 *
 * The fields are wire data from a version-skewed producer: a negative,
 * non-finite or absent amount is `Unavailable`, never coerced into a number
 * (AGENTS.md "Handling Bad or Nonsensical Data"). A failure outranks a pending
 * read because it is a settled answer. A full-population amount outranks a
 * subtotal, and a subtotal is `Partial` only beside a coverage that names at
 * least one measured member.
 */
export function resolveSessionCost({
  coverage,
  failed = false,
  pending = false,
  subtotalUsd,
  totalUsd,
}: {
  coverage?: SessionCostCoverage;
  failed?: boolean;
  pending?: boolean;
  subtotalUsd?: unknown;
  totalUsd?: unknown;
}): SessionCost {
  if (failed) {
    return SESSION_COST_UNAVAILABLE;
  }
  if (pending) {
    return SESSION_COST_PENDING;
  }
  if (isKnownAmount(totalUsd)) {
    return { phase: SessionCostPhase.Complete, amountUsd: totalUsd };
  }
  if (isKnownAmount(subtotalUsd) && coverage && isValidCoverage(coverage)) {
    return {
      phase: SessionCostPhase.Partial,
      amountUsd: subtotalUsd,
      coverage,
    };
  }
  return SESSION_COST_UNAVAILABLE;
}

/**
 * Resolve a `SessionCostAggregate` from a Sessions or Branches response. The
 * field is wire data: an older server or the Desktop local producer omits it,
 * and a malformed one fails the schema; both are `Unavailable`.
 */
export function resolveSessionCostAggregate({
  aggregate,
  failed = false,
  pending = false,
}: {
  aggregate: unknown;
  failed?: boolean;
  pending?: boolean;
}): SessionCost {
  if (failed || pending) {
    return resolveSessionCost({ failed, pending });
  }
  const parsed = sessionCostAggregateSchema.safeParse(aggregate);
  if (!parsed.success) {
    return SESSION_COST_UNAVAILABLE;
  }
  return resolveSessionCost({
    coverage: {
      measuredCount: parsed.data.measuredCount,
      populationCount: parsed.data.populationCount,
    },
    subtotalUsd: parsed.data.measuredSubsetTotalUsd,
    totalUsd: parsed.data.totalUsd,
  });
}

/** An amount a card may state: a finite, non-negative number of dollars. */
export function isKnownAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * ISS-12599 approved copy (1), Marisol Ashgrove 2026-10-16: the coverage caption
 * under a known subtotal. Shared by every host of the session cost cards.
 */
export function sessionCostCoverageCaption(
  coverage: SessionCostCoverage
): string {
  return `Known for ${formatNumber(coverage.measuredCount)} of ${formatNumber(coverage.populationCount)} in this view`;
}

/**
 * The value-slot fields of the shared cost card, for hosts whose summary row
 * takes card data rather than nodes (`ArtifactBar`). `SessionCostCard` renders
 * through this too, so every host states the same four states.
 */
export function sessionCostCardFields(cost: SessionCost): {
  detail?: string;
  loading: boolean;
  value: string | null;
} {
  switch (cost.phase) {
    case SessionCostPhase.Pending:
      return { loading: true, value: null };
    case SessionCostPhase.Unavailable:
      return { loading: false, value: null };
    case SessionCostPhase.Complete:
      return { loading: false, value: formatCostPreciseOrDash(cost.amountUsd) };
    case SessionCostPhase.Partial:
      return {
        detail: sessionCostCoverageCaption(cost.coverage),
        loading: false,
        value: formatCostPreciseOrDash(cost.amountUsd),
      };
    default:
      return assertNever(cost);
  }
}

/**
 * ISS-14621: the attributed session cost divided by the distinct matching
 * artifact count, both from the same view.
 *
 * - A partial cost: its known subtotal over the artifacts whose cost is
 *   known, whatever the matching total's phase, so an artifact without a
 *   known cost is not averaged in as `$0` (ISS-15222, Cosimo Corrigan
 *   2026-12-07). It carries the cost's coverage so the card marks the ratio
 *   as partial.
 * - Otherwise, an unavailable count or cost, or no matching artifacts: the
 *   dash ("Show a dash when no artifacts match or the cost is unavailable").
 * - Otherwise, either input still read: pending.
 * - A complete cost, `$0.00` only for known zero spend with a positive count.
 */
export function sessionCostPerArtifact(
  cost: SessionCost,
  matchingTotal: MatchingTotal
): SessionCost {
  if (cost.phase === SessionCostPhase.Partial) {
    return {
      ...cost,
      amountUsd: cost.amountUsd / cost.coverage.measuredCount,
    };
  }
  if (
    cost.phase === SessionCostPhase.Unavailable ||
    matchingTotal.phase === MatchingTotalPhase.Unavailable
  ) {
    return SESSION_COST_UNAVAILABLE;
  }
  if (
    cost.phase === SessionCostPhase.Pending ||
    matchingTotal.phase === MatchingTotalPhase.Pending
  ) {
    return SESSION_COST_PENDING;
  }
  if (matchingTotal.total === 0) {
    return SESSION_COST_UNAVAILABLE;
  }
  return {
    phase: SessionCostPhase.Complete,
    amountUsd: cost.amountUsd / matchingTotal.total,
  };
}

function isValidCoverage(coverage: SessionCostCoverage): boolean {
  return (
    Number.isSafeInteger(coverage.measuredCount) &&
    Number.isSafeInteger(coverage.populationCount) &&
    coverage.measuredCount > 0 &&
    coverage.measuredCount <= coverage.populationCount
  );
}

function assertNever(value: never): never {
  throw new Error(`Unhandled session cost phase: ${JSON.stringify(value)}`);
}
