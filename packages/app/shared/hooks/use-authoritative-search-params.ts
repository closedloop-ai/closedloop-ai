"use client";

import { useRef, useState } from "react";
import { browserSearchParams } from "../lib/facet-filter-params";

export function useAuthoritativeSearchParams<
  T extends Pick<URLSearchParams, "get" | "toString">,
>(snapshot: T, routePath: string): T | URLSearchParams {
  const [initialBrowserParams] = useState(() => browserSearchParams(routePath));
  const hasAuthoritativeSnapshot = useRef(false);
  if (snapshot.toString() !== "") {
    hasAuthoritativeSnapshot.current = true;
  }
  if (hasAuthoritativeSnapshot.current || initialBrowserParams === null) {
    return snapshot;
  }
  return initialBrowserParams;
}
