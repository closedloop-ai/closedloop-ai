"use client";

import { createContext, type ReactNode, useContext } from "react";

/** Turns an in-app, org-relative href into the row's absolute web URL. */
type WebUrlResolver = (orgRelativeHref: string) => string | undefined;

const WebUrlContext = createContext<WebUrlResolver | null>(null);
const NewTabContext = createContext(true);

/**
 * The shell's web address for in-app hrefs (ISS-14491: Copy link and Open in
 * new tab). Web needs none: an href resolves against the page. Desktop's
 * in-app hrefs carry no origin or org, so its shell supplies both. `newTab` is
 * false for a shell with no tabs: ISS-14491 D, Daveth Oakhurst 2026-11-24, hides
 * Open in new tab on every Desktop list.
 */
export function WebUrlProvider({
  children,
  newTab = true,
  resolve,
}: Readonly<{
  children: ReactNode;
  newTab?: boolean;
  resolve: WebUrlResolver;
}>) {
  return (
    <WebUrlContext.Provider value={resolve}>
      <NewTabContext.Provider value={newTab}>{children}</NewTabContext.Provider>
    </WebUrlContext.Provider>
  );
}

/** Whether the shell opens a row in a new tab (web) or has no tabs (Desktop). */
export function useShellOpensNewTab(): boolean {
  return useContext(NewTabContext);
}

/** The absolute web URL for an href, or `undefined` while it cannot be known. */
export function useWebUrl(): (href: string | undefined) => string | undefined {
  const resolve = useContext(WebUrlContext);
  return (href) => {
    if (!href) {
      return undefined;
    }
    if (ABSOLUTE_HTTP_URL.test(href)) {
      return href;
    }
    return resolve
      ? resolve(href)
      : new URL(href, globalThis.location?.href).toString();
  };
}

const ABSOLUTE_HTTP_URL = /^https?:\/\//i;
