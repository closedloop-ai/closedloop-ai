import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";

export const GRID_TIER_MEDIA_QUERY = `(min-width: ${CARD_FALLBACK_BREAKPOINT}px)`;

export function gridTierQuery(): MediaQueryList | null {
  if (globalThis.window === undefined || !globalThis.window.matchMedia) {
    return null;
  }
  return globalThis.window.matchMedia(GRID_TIER_MEDIA_QUERY);
}

export function matchesGridTier(): boolean {
  const query = gridTierQuery();
  return query === null || query.matches;
}
