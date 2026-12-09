import { formatCountOrDash } from "./format-utils";

export const MatchingTotalPhase = {
  Pending: "pending",
  Unavailable: "unavailable",
  Exact: "exact",
} as const;
export type MatchingTotalPhase =
  (typeof MatchingTotalPhase)[keyof typeof MatchingTotalPhase];

export type MatchingTotal =
  | { phase: typeof MatchingTotalPhase.Pending }
  | { phase: typeof MatchingTotalPhase.Unavailable }
  | { phase: typeof MatchingTotalPhase.Exact; total: number };

export const MATCHING_TOTAL_CAPTION = "Matching current filters.";

export const MATCHING_TOTAL_PENDING: MatchingTotal = {
  phase: MatchingTotalPhase.Pending,
};

export const MATCHING_TOTAL_UNAVAILABLE: MatchingTotal = {
  phase: MatchingTotalPhase.Unavailable,
};

export function resolveMatchingTotal({
  failed = false,
  pending = false,
  total,
}: {
  failed?: boolean;
  pending?: boolean;
  total: unknown;
}): MatchingTotal {
  if (failed) {
    return MATCHING_TOTAL_UNAVAILABLE;
  }
  if (pending) {
    return MATCHING_TOTAL_PENDING;
  }
  return isExactCount(total)
    ? { phase: MatchingTotalPhase.Exact, total }
    : MATCHING_TOTAL_UNAVAILABLE;
}

export function isExactCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function matchingTotalCardFields(matchingTotal: MatchingTotal): {
  detail: string;
  loading: boolean;
  value: string | null;
} {
  return {
    detail: MATCHING_TOTAL_CAPTION,
    loading: matchingTotal.phase === MatchingTotalPhase.Pending,
    value:
      matchingTotal.phase === MatchingTotalPhase.Exact
        ? formatCountOrDash(matchingTotal.total)
        : null,
  };
}
