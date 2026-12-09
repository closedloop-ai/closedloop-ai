import { parsePath } from "@repo/navigation/href-store";
import { useState } from "react";
import {
  DEFAULT_NAV_ID,
  hrefForNavId,
  matchRoute,
  NavId,
} from "../navigation/route-table";

export type SettingsRouteExperience = {
  routeNavId: NavId | null;
};

export function useSettingsRouteExperience(
  requestedNavId: NavId | null
): SettingsRouteExperience {
  return {
    routeNavId: requestedNavId === NavId.Settings ? null : requestedNavId,
  };
}

export function resolveVisibleNavId(
  route: SettingsRouteExperience,
  lastNavId: NavId
): NavId {
  if (route.routeNavId !== null) {
    return route.routeNavId;
  }
  return navIdBehindSettings(lastNavId);
}

export function resolveKeepAliveNavIds(
  visitedNavIds: readonly NavId[]
): readonly NavId[] {
  return visitedNavIds.filter((navId) => navId !== NavId.Settings);
}

function navIdBehindSettings(lastNavId: NavId): NavId {
  return lastNavId === NavId.Settings ? DEFAULT_NAV_ID : lastNavId;
}

export function useSettingsReturnHref(
  requestedNavId: NavId | null,
  currentHref: string,
  history: readonly string[]
): string {
  const onSettings = requestedNavId === NavId.Settings;
  const [lastPageHref, setLastPageHref] = useState<string>(() =>
    onSettings ? lastPageHrefFromHistory(history) : currentHref
  );
  if (!onSettings && currentHref !== lastPageHref) {
    setLastPageHref(currentHref);
  }
  return lastPageHref;
}

function lastPageHrefFromHistory(history: readonly string[]): string {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const href = history[i];
    if (!isSettingsHref(href)) {
      return href;
    }
  }
  return hrefForNavId(DEFAULT_NAV_ID);
}

function isSettingsHref(href: string): boolean {
  const match = matchRoute(parsePath(href));
  return match?.kind === "nav" && match.navId === NavId.Settings;
}
