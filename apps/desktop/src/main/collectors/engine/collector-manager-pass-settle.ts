import type { HarnessCollector } from "../types.js";
import type { CatchupCache } from "./catchup-cache.js";
import type { ParseQuarantine } from "./parse-quarantine.js";

export type ImportPassSettleDeps = {
  collector: HarnessCollector;
  cache: CatchupCache | undefined;
  quarantine: ParseQuarantine | undefined;
  sources: string[];
  pruneCache: boolean;
  isActive: boolean;
};

export function settleImportPassStores(deps: ImportPassSettleDeps): void {
  const { collector, cache, quarantine, sources, pruneCache, isActive } = deps;
  if (cache && !collector.batch) {
    if (isActive && pruneCache) {
      cache.pruneTo(sources);
    }
    cache.flush();
  }
  if (!quarantine) {
    return;
  }
  if (isActive && pruneCache) {
    quarantine.pruneTo(sources);
  }
  quarantine.flush();
}
