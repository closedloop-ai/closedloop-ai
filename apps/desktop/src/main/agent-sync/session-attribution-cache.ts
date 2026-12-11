import { BoundedMap } from "@repo/lib/bounded-map";
import type { SessionAttributionResolverCache } from "./agent-session-attribution.js";

export const SESSION_ATTRIBUTION_CACHE_MAX_ENTRIES = 4096;

export function createLongLivedSessionAttributionCache(): SessionAttributionResolverCache {
  return {
    attributionByCwd: new BoundedMap(SESSION_ATTRIBUTION_CACHE_MAX_ENTRIES),
    repoFullNameByPath: new BoundedMap(SESSION_ATTRIBUTION_CACHE_MAX_ENTRIES),
  };
}
