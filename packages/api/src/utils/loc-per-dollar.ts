import type { InvocationLocPerDollarUncoveredOperand } from "../types/agent-component-invocation-lines.ts";
import {
  type SessionLocEntry,
  sumSessionLocDedupedByBranch,
} from "./session-loc.ts";

export const LOC_PER_DOLLAR_LABEL = "LOC / $";

export const MERGED_LOC_PER_DOLLAR_LABEL = "Merged LOC per $";

export const PUSHED_LOC_PER_DOLLAR_LABEL = "Pushed LOC per $";

export const LOC_PER_DOLLAR_ALIAS_LABEL = "LOC per $";

const LINES_PER_KLOC = 1000;

export function locPerDollarFromLines(
  totalLines: number | null,
  cost: number | null
): number | null {
  if (totalLines === null) {
    return null;
  }
  if (!(Number.isFinite(totalLines) && totalLines >= 0)) {
    return null;
  }
  if (cost === null || !(Number.isFinite(cost) && cost > 0)) {
    return null;
  }
  return totalLines / cost;
}

export function locPerDollarFromLegacyKlocPerDollar(
  legacyValue: number | null | undefined
): number | null {
  if (!(typeof legacyValue === "number" && Number.isFinite(legacyValue))) {
    return null;
  }
  if (legacyValue <= 0) {
    return null;
  }
  return legacyValue * LINES_PER_KLOC;
}

export function resolveLocPerDollar(
  canonical: number | null | undefined,
  legacyKlocPerDollar: number | null | undefined
): number | null {
  if (canonical !== undefined) {
    return canonical !== null && Number.isFinite(canonical) && canonical >= 0
      ? canonical
      : null;
  }
  return locPerDollarFromLegacyKlocPerDollar(legacyKlocPerDollar);
}

export function legacyKlocPerDollarFromLoc(
  locPerDollar: number | null | undefined
): number | null {
  if (!(typeof locPerDollar === "number" && Number.isFinite(locPerDollar))) {
    return null;
  }
  if (locPerDollar <= 0) {
    return null;
  }
  return locPerDollar / LINES_PER_KLOC;
}

export function emitLocPerDollarWithLegacy(
  locPerDollar: number | null,
  uncoveredOperand?: InvocationLocPerDollarUncoveredOperand
): {
  locPerDollar: number | null;
  klocPerDollar: number | null;
  locPerDollarUncoveredOperand?: InvocationLocPerDollarUncoveredOperand;
} {
  return {
    locPerDollar,
    klocPerDollar: legacyKlocPerDollarFromLoc(locPerDollar),
    ...(locPerDollar === null && uncoveredOperand !== undefined
      ? { locPerDollarUncoveredOperand: uncoveredOperand }
      : {}),
  };
}

export function locPerDollarNumeratorLines(session: {
  mergedAuthoredPrLinesChanged?: number | null;
  /**
   * @deprecated ISS-6114's pre-rename spelling of
   * {@link mergedAuthoredPrLinesChanged}. Still accepted on the wire for
   * version-skewed producers, but it predates the merge gate, so a session
   * carrying only this key yields `null` (not knowable) rather than a count
   * that would silently include unmerged PRs.
   */
  authoredPrLinesChanged?: number | null;
}): number | null {
  const { lines, merged } = resolveSessionMergedAuthoredPrLoc(session);
  if (!merged) {
    return null;
  }
  return lines;
}

function toLineCount(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function resolveSessionMergedAuthoredPrLoc(session: {
  mergedAuthoredPrLinesChanged?: number | null;
  authoredPrLinesChanged?: number | null;
}): { lines: number; merged: boolean } {
  const mergedValue = session.mergedAuthoredPrLinesChanged;
  const merged =
    typeof mergedValue === "number" &&
    Number.isFinite(mergedValue) &&
    mergedValue >= 0;
  return {
    lines: toLineCount(mergedValue ?? session.authoredPrLinesChanged),
    merged,
  };
}

export function locPerDollarFromCoercedLines(
  totalLines: number,
  cost: number
): number | null {
  if (!(Number.isFinite(totalLines) && totalLines > 0)) {
    return null;
  }
  return locPerDollarFromLines(totalLines, cost);
}

export type LocPerDollarCostMember = {
  costUsd: number | null | undefined;
};

export function locPerDollarDenominatorCost(
  members: Iterable<LocPerDollarCostMember>
): {
  cost: number;
  measured: number;
  total: number;
  coverageComplete: boolean;
} {
  let cost = 0;
  let measured = 0;
  let total = 0;
  for (const member of members) {
    total += 1;
    const value = member.costUsd;
    if (!locPerDollarCostMeasured(value)) {
      continue;
    }
    cost += value;
    measured += 1;
  }
  return { cost, measured, total, coverageComplete: measured === total };
}

export function locPerDollarFromPopulation(population: {
  lines: number;
  cost: number;
  coverageComplete: boolean;
}): number | null {
  if (!population.coverageComplete) {
    return null;
  }
  if (!(Number.isFinite(population.lines) && population.lines >= 0)) {
    return null;
  }
  if (!(Number.isFinite(population.cost) && population.cost > 0)) {
    return null;
  }
  return population.lines / population.cost;
}

export const SESSION_DETAIL_LOC_PER_DOLLAR_DENOMINATOR =
  "this session's own estimated cost";

export const SESSION_DETAIL_LOC_PER_DOLLAR_POPULATION = "this session";

export function locPerDollarCostMeasured(
  costUsd: number | null | undefined
): costUsd is number {
  return (
    typeof costUsd === "number" && Number.isFinite(costUsd) && costUsd >= 0
  );
}

export type SessionLocCostEntry = SessionLocEntry & {
  cost: number;
  costMeasured: boolean;
};

export function computeLocPerDollarTerms(
  sessionIds: Iterable<string>,
  locCostBySession: ReadonlyMap<string, SessionLocCostEntry>
): { lines: number; cost: number } {
  const locEntries: SessionLocEntry[] = [];
  const costMembers: LocPerDollarCostMember[] = [];
  const seen = new Set<string>();
  for (const sessionId of sessionIds) {
    if (seen.has(sessionId)) {
      continue;
    }
    seen.add(sessionId);
    const sessionCost = locCostBySession.get(sessionId);
    if (!sessionCost) {
      continue;
    }
    if (
      !(
        Number.isFinite(sessionCost.cost) && Number.isFinite(sessionCost.loc)
      ) ||
      sessionCost.cost < 0 ||
      sessionCost.loc < 0
    ) {
      continue;
    }
    locEntries.push({
      loc: sessionCost.loc,
      locSource: sessionCost.locSource,
      repositoryFullName: sessionCost.repositoryFullName,
      branch: sessionCost.branch,
    });
    costMembers.push({ costUsd: sessionCost.cost });
  }
  return {
    cost: locPerDollarDenominatorCost(costMembers).cost,
    lines: sumSessionLocDedupedByBranch(locEntries),
  };
}

export function measuredCostSessionIds(
  sessionIds: Iterable<string>,
  locCostBySession: ReadonlyMap<string, SessionLocCostEntry>
): string[] {
  const measured: string[] = [];
  for (const sessionId of sessionIds) {
    const sessionCost = locCostBySession.get(sessionId);
    if (!sessionCost) {
      continue;
    }
    if (
      !(sessionCost.costMeasured && locPerDollarCostMeasured(sessionCost.cost))
    ) {
      continue;
    }
    measured.push(sessionId);
  }
  return measured;
}
