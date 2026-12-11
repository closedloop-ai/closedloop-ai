import {
  CacheConvergence,
  type CacheConvergenceContract,
  convergingPrefixes,
} from "../../shared/query/list-cache-convergence";
import { branchesKeys } from "./use-branches";

export const branchCacheConvergence: CacheConvergenceContract<
  typeof branchesKeys
> = {
  all: { prefix: CacheConvergence.Root },

  lists: { prefix: CacheConvergence.Always },
  list: { coveredBy: "lists" },
  usages: { prefix: CacheConvergence.Always },
  usage: { coveredBy: "usages" },
  analyticsRoot: { prefix: CacheConvergence.Always },
  analytics: { coveredBy: "analyticsRoot" },

  details: { prefix: CacheConvergence.BroadOnly },
  detail: { coveredBy: "details" },
  traces: { prefix: CacheConvergence.BroadOnly },
  trace: { coveredBy: "traces" },
  commentsRoot: { prefix: CacheConvergence.BroadOnly },
  comments: { coveredBy: "commentsRoot" },

  listStatusOrdering: {
    prefix: CacheConvergence.Excluded,
    reason:
      "A statement of which ordering the producer is serving, not a read of the corpus. It is latched so a reader's list key is stable, and it owns its own renewal boundary in `served-status-ordering.ts`; invalidating it on every change would re-key the list mid-page and reset the reader's pagination to page 0, which is the instability it exists to prevent.",
  },
};

export function branchAlwaysConvergePrefixes() {
  return convergingPrefixes(
    branchesKeys,
    branchCacheConvergence,
    CacheConvergence.Always
  );
}

export function branchBroadConvergePrefixes() {
  return convergingPrefixes(
    branchesKeys,
    branchCacheConvergence,
    CacheConvergence.BroadOnly
  );
}
