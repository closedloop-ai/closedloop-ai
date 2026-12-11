import { parsePath } from "@repo/navigation/href-store";
import {
  DEFAULT_NAV_ID,
  hrefForNavId,
  matchRoute,
  type NavId,
} from "./route-table";

export function lastNavIdFromHistory(history: readonly string[]): NavId {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const match = matchRoute(parsePath(history[i]));
    if (match?.kind === "nav") {
      return match.navId;
    }
  }
  return DEFAULT_NAV_ID;
}

export function lastNavHrefFromHistory(
  history: readonly string[],
  fallbackNavId: NavId,
  onlyNavId?: NavId
): string {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const href = history[i];
    const match = matchRoute(parsePath(href));
    if (
      match?.kind === "nav" &&
      (onlyNavId === undefined || match.navId === onlyNavId)
    ) {
      return href;
    }
  }
  return hrefForNavId(fallbackNavId);
}

export function lastHrefForNavId(
  history: readonly string[],
  navId: NavId
): string {
  return lastNavHrefFromHistory(history, navId, navId);
}
