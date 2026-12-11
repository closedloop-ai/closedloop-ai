import { createHrefLink } from "@repo/navigation/href-link";
import { createHrefStore, parsePath } from "@repo/navigation/href-store";
import type {
  NavigationActions,
  NavigationAdapter,
  OrgPathBuilder,
  RouteParams,
} from "@repo/navigation/navigation-adapter";
import { useSyncExternalStore } from "react";
import {
  DEFAULT_NAV_ID,
  hashToHrefEntries,
  hrefForNavId,
  matchRoute,
  normalizeRouteHref,
} from "./route-table";

export type DesktopHashHost = {
  getHash: () => string;
  setHash: (href: string) => void;
  onHashChange: (listener: (rawHash?: string) => void) => () => void;
};

export type DesktopNavigation = {
  adapter: NavigationAdapter;
  initialHashWasEmpty: boolean;
  hasPostStartupNavigationIntent: () => boolean;
  getHref: () => string;
  canGoBack: () => boolean;
  getHistory: () => readonly string[];
  dispose: () => void;
};

export function createDesktopNavigation(
  host: DesktopHashHost = createWindowHashHost()
): DesktopNavigation {
  const initialHash = host.getHash();
  const initialHashWasEmpty = isEmptyHash(initialHash);
  const expectedInternalHashes: string[] = [];
  let lastHandledHash = normalizeDesktopHash(initialHash);
  let postStartupNavigationIntent = false;
  const persistHref = (href: string) => {
    const rawHash = normalizeDesktopHash(toDesktopHashHref(href));
    if (normalizeDesktopHash(host.getHash()) !== rawHash) {
      expectedInternalHashes.push(rawHash);
    }
    host.setHash(href);
    lastHandledHash = normalizeDesktopHash(host.getHash());
  };
  const entries = hashToHrefEntries(initialHash).filter((href) =>
    matchRoute(parsePath(href))
  );
  const store = createHrefStore({
    initialHref: entries[0] ?? hrefForNavId(DEFAULT_NAV_ID),
    onHrefChange: persistHref,
  });
  const dispose = host.onHashChange((changedRawHash = host.getHash()) => {
    const rawHash = normalizeDesktopHash(changedRawHash);
    const currentRawHash = normalizeDesktopHash(host.getHash());
    if (consumeExpectedInternalHash(expectedInternalHashes, rawHash)) {
      return;
    }
    if (rawHash !== currentRawHash) {
      return;
    }
    lastHandledHash = rawHash;
    postStartupNavigationIntent = true;
    const href = hashToHrefEntries(rawHash).at(-1);
    if (href !== undefined && matchRoute(parsePath(href))) {
      store.syncExternalHref(href);
      persistHref(href);
    }
  });
  for (const href of entries.slice(1)) {
    store.actions.navigate(href);
  }
  persistHref(store.getHref());

  const guardedActions: NavigationActions = {
    navigate: (href, options) => {
      postStartupNavigationIntent = true;
      const normalizedHref = normalizeRouteHref(href);
      if (matchRoute(parsePath(normalizedHref))) {
        store.actions.navigate(normalizedHref, options);
      } else {
        handleUnmappedHref(href);
      }
    },
    replace: (href, options) => {
      postStartupNavigationIntent = true;
      const normalizedHref = normalizeRouteHref(href);
      if (matchRoute(parsePath(normalizedHref))) {
        store.actions.replace(normalizedHref, options);
      } else {
        handleUnmappedHref(href);
      }
    },
    back: () => {
      if (store.canGoBack()) {
        postStartupNavigationIntent = true;
      }
      store.actions.back();
    },
    forward: () => {
      if (store.canGoForward()) {
        postStartupNavigationIntent = true;
      }
      store.actions.forward();
    },
    refresh: () => {
      store.actions.refresh();
    },
  };

  let paramsCache: { href: string; params: RouteParams } = {
    href: store.getHref(),
    params: matchRoute(store.getPath())?.params ?? {},
  };
  const getRouteParamsSnapshot = (): RouteParams => {
    const href = store.getHref();
    if (paramsCache.href !== href) {
      paramsCache = { href, params: matchRoute(parsePath(href))?.params ?? {} };
    }
    return paramsCache.params;
  };

  const adapter: NavigationAdapter = {
    useNavigationActions: () => guardedActions,
    usePathValue: () =>
      useSyncExternalStore(store.subscribe, store.getPath, store.getPath),
    useRouteParamsValue: () =>
      useSyncExternalStore(
        store.subscribe,
        getRouteParamsSnapshot,
        getRouteParamsSnapshot
      ),
    useSearchParamsSnapshot: () =>
      useSyncExternalStore(
        store.subscribe,
        store.getSearchSnapshot,
        store.getSearchSnapshot
      ),
    useNavigationEpoch: () =>
      useSyncExternalStore(store.subscribe, store.getEpoch, store.getEpoch),
    isLocationCurrent: () =>
      normalizeDesktopHash(host.getHash()) === lastHandledHash,
    useOrgPathBuilder: () => identityOrgPath,
    Link: createHrefLink(guardedActions, toDesktopHashHref),
  };

  return {
    adapter,
    initialHashWasEmpty,
    hasPostStartupNavigationIntent: () => postStartupNavigationIntent,
    getHref: store.getHref,
    canGoBack: store.canGoBack,
    getHistory: store.getHistory,
    dispose,
  };
}

const identityOrgPath: OrgPathBuilder = (orgRelativePath) => orgRelativePath;

function handleUnmappedHref(_href: string): void {}

function toDesktopHashHref(href: string): string {
  return href.startsWith("#") ? href : `#${href}`;
}

function isEmptyHash(rawHash: string): boolean {
  return rawHash === "" || rawHash === "#";
}

function consumeExpectedInternalHash(
  expectedHashes: string[],
  rawHash: string
): boolean {
  const matchIndex = expectedHashes.indexOf(rawHash);
  if (matchIndex === -1) {
    return false;
  }
  expectedHashes.splice(0, matchIndex + 1);
  return true;
}

function normalizeDesktopHash(rawHash: string): string {
  try {
    return new URL(rawHash, "https://desktop.local").hash;
  } catch {
    return rawHash;
  }
}

function createWindowHashHost(): DesktopHashHost {
  return {
    getHash: () => globalThis.location.hash,
    setHash: (href) => {
      if (globalThis.location.hash.slice(1) !== href) {
        globalThis.location.hash = href;
      }
    },
    onHashChange: (listener) => {
      const handleHashChange = (event: HashChangeEvent) => {
        const rawHash =
          typeof event.newURL === "string" && event.newURL !== ""
            ? event.newURL
            : globalThis.location.hash;
        listener(normalizeDesktopHash(rawHash));
      };
      globalThis.addEventListener("hashchange", handleHashChange);
      return () =>
        globalThis.removeEventListener("hashchange", handleHashChange);
    },
  };
}
