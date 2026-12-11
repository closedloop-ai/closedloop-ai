import { addStorageTokenCounts } from "../../cost/token-counts.js";
import type { NormalizedSession } from "../types.js";

export type OpencodeWithheldSubagentRoot = {
  rootRawId: string;
  withheldCount: number;
  reason: string;
  withheldTokens: number | null;
  withheldCacheTokens: number | null;
  earliestChildStartedAt: string | null;
  latestChildEndedAt: string | null;
  windowPartial: boolean;
};

export type OpencodeWithheldSubagentReport = {
  sourcePath: string;
  roots: OpencodeWithheldSubagentRoot[];
};

const BILLABLE_FIELD = "opencodeWithheldSubagents.withheldTokens";
const CACHE_FIELD = "opencodeWithheldSubagents.withheldCacheTokens";

function addChecked(
  current: number | null,
  delta: number,
  field: string
): number | null {
  if (current === null) {
    return null;
  }
  try {
    return addStorageTokenCounts(current, delta, field);
  } catch {
    return null;
  }
}

type SessionTokenSplit = {
  billable: number | null;
  cache: number | null;
};

function splitSessionTokens(session: NormalizedSession): SessionTokenSplit {
  let billable: number | null = 0;
  let cache: number | null = 0;
  for (const counts of Object.values(session.tokensByModel)) {
    billable = addChecked(billable, counts.input, BILLABLE_FIELD);
    billable = addChecked(billable, counts.output, BILLABLE_FIELD);
    cache = addChecked(cache, counts.cacheRead, CACHE_FIELD);
    cache = addChecked(cache, counts.cacheWrite, CACHE_FIELD);
  }
  return { billable, cache };
}

function earlier(current: string | null, candidate: string): string {
  if (current === null) {
    return candidate;
  }
  return candidate < current ? candidate : current;
}

function later(current: string | null, candidate: string): string {
  if (current === null) {
    return candidate;
  }
  return candidate > current ? candidate : current;
}

export function buildWithheldSubagentRoot(
  rootRawId: string,
  reason: string,
  children: readonly NormalizedSession[]
): OpencodeWithheldSubagentRoot {
  let withheldTokens: number | null = 0;
  let withheldCacheTokens: number | null = 0;
  let earliestChildStartedAt: string | null = null;
  let latestChildEndedAt: string | null = null;
  let windowPartial = false;
  for (const child of children) {
    const split = splitSessionTokens(child);
    withheldTokens =
      split.billable === null
        ? null
        : addChecked(withheldTokens, split.billable, BILLABLE_FIELD);
    withheldCacheTokens =
      split.cache === null
        ? null
        : addChecked(withheldCacheTokens, split.cache, CACHE_FIELD);
    if (child.startedAt) {
      earliestChildStartedAt = earlier(earliestChildStartedAt, child.startedAt);
    } else {
      windowPartial = true;
    }
    if (child.endedAt) {
      latestChildEndedAt = later(latestChildEndedAt, child.endedAt);
    } else {
      windowPartial = true;
    }
  }
  return {
    rootRawId,
    withheldCount: children.length,
    reason,
    withheldTokens,
    withheldCacheTokens,
    earliestChildStartedAt,
    latestChildEndedAt,
    windowPartial,
  };
}
