"use client";

import { useRef } from "react";
import { type MatchingTotal, MatchingTotalPhase } from "../lib/matching-total";

export function useRetainedMatchingTotal(
  populationKey: string,
  current: MatchingTotal
): MatchingTotal {
  const lastExact = useRef<{ key: string; total: MatchingTotal } | null>(null);
  if (current.phase === MatchingTotalPhase.Exact) {
    lastExact.current = { key: populationKey, total: current };
    return current;
  }
  if (
    current.phase === MatchingTotalPhase.Pending &&
    lastExact.current?.key === populationKey
  ) {
    return lastExact.current.total;
  }
  return current;
}
