"use client";

import type { NavigationAdapter } from "./navigation-adapter";
import { useNavigationAdapter } from "./provider";

export function useBoundLink(): NavigationAdapter["Link"] {
  return useNavigationAdapter().Link;
}
