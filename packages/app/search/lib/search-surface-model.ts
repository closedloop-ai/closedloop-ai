import type { LucideIcon } from "lucide-react";
import { formatDate } from "../../shared/lib/date-utils";
import {
  type OfferedSearchHit,
  SEARCH_ENTITY_TYPE_ICONS,
  SEARCH_ENTITY_TYPE_LABELS,
  searchHitOrgRelativeRoute,
} from "./search-display";

export type SearchSurfaceResult = {
  readonly key: string;
  readonly kindLabel: string;
  readonly title: string;
  readonly snippet: string;
  readonly destination: string | null;
  readonly meta?: string;
  readonly icon: LucideIcon;
};

export const SearchSurfaceState = {
  NotRun: "not-run",
  Loading: "loading",
  NoResults: "no-results",
  Unavailable: "unavailable",
  Ready: "ready",
} as const;
export type SearchSurfaceState =
  (typeof SearchSurfaceState)[keyof typeof SearchSurfaceState];

export type SearchSurfaceReadState = {
  readonly hasRun: boolean;
  readonly isLoading: boolean;
  readonly isUnavailable: boolean;
  readonly unavailableReason: string | null;
  readonly resultCount: number;
};

export function searchSurfaceState({
  hasRun,
  isLoading,
  isUnavailable,
  resultCount,
}: SearchSurfaceReadState): SearchSurfaceState {
  if (!hasRun) {
    return SearchSurfaceState.NotRun;
  }
  if (isLoading) {
    return SearchSurfaceState.Loading;
  }
  if (isUnavailable) {
    return SearchSurfaceState.Unavailable;
  }
  if (resultCount === 0) {
    return SearchSurfaceState.NoResults;
  }
  return SearchSurfaceState.Ready;
}

export function searchHitsToSurfaceResults(
  hits: readonly OfferedSearchHit[]
): SearchSurfaceResult[] {
  return hits.map((hit) => ({
    key: `${hit.entityType}:${hit.entityId}`,
    kindLabel: SEARCH_ENTITY_TYPE_LABELS[hit.entityType],
    title: hit.title,
    snippet: hit.snippet,
    destination: searchHitOrgRelativeRoute(hit),
    meta: `Updated ${formatDate(hit.updatedAt)}`,
    icon: SEARCH_ENTITY_TYPE_ICONS[hit.entityType],
  }));
}
