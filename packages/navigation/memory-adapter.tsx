"use client";

import { useSyncExternalStore } from "react";
import { createHrefLink } from "./href-link";
import { createHrefStore } from "./href-store";
import type { NavigationAdapter, RouteParams } from "./navigation-adapter";

export type MemoryNavigationOptions = {
  initialPath?: string;
  routeParams?: RouteParams;
  orgSlug?: string;
};

export type MemoryNavigation = {
  adapter: NavigationAdapter;
  getCurrentHref: () => string;
  getHistory: () => readonly string[];
  getRefreshCount: () => number;
  navigate: (path: string) => void;
  replace: (path: string) => void;
};

export function createMemoryNavigation(
  options: MemoryNavigationOptions = {}
): MemoryNavigation {
  const { initialPath = "/", routeParams = {}, orgSlug } = options;
  const buildOrgPath = (path: string) =>
    orgSlug ? `/${orgSlug}${path}` : path;

  let refreshCount = 0;
  const store = createHrefStore({
    initialHref: initialPath,
    onRefresh: () => {
      refreshCount += 1;
    },
  });

  const adapter: NavigationAdapter = {
    useNavigationActions: () => store.actions,
    usePathValue: () =>
      useSyncExternalStore(store.subscribe, store.getPath, store.getPath),
    useRouteParamsValue: () => routeParams,
    useSearchParamsSnapshot: () =>
      useSyncExternalStore(
        store.subscribe,
        store.getSearchSnapshot,
        store.getSearchSnapshot
      ),
    useNavigationEpoch: () =>
      useSyncExternalStore(store.subscribe, store.getEpoch, store.getEpoch),
    useOrgPathBuilder: () => buildOrgPath,
    Link: createHrefLink(store.actions),
  };

  return {
    adapter,
    getCurrentHref: store.getHref,
    getHistory: store.getHistory,
    getRefreshCount: () => refreshCount,
    navigate: (path: string) => store.actions.navigate(path),
    replace: (path: string) => store.actions.replace(path),
  };
}
